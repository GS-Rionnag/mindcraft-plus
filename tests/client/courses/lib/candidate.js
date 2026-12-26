// A candidate is a version of the code that plays the courses: its src/, and the mod from its client-mod/. It is copied
// when a run begins, so that work going on in its folder does not get into the run half way.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { kill, sleep, start, until } from '../../lib/checks.js';
import { driver } from '../../lib/game.js';
import { root, tempFile, token } from '../../lib/places.js';
import { relay, relayOpen, relayTo } from '../../lib/relay.js';
import { said, task } from '../../lib/wall.js';
import { headMotion, jitter } from './motion.js';
import { PLAYER, world_console } from './play.js';

// below the ports of the client test, and the same in every slot. 8790 is the owner's own
const SLOT = Number(process.env.CLIENT_TEST_SLOT ?? 0);
const AGENT_PORTS = 8791 + 10 * SLOT;
const MINDSERVER_PORTS = 8091 + 10 * SLOT;
export const MAX_CANDIDATES = 5;
const copies = path.join(path.dirname(fileURLToPath(import.meta.url)), '../candidates', String(SLOT));

const PARTS = ['main.js', 'settings.js', 'package.json', 'src', 'profiles', 'bots/execTemplate.js', 'bots/lintTemplate.js',
    'client-mod/src/main', 'client-mod/input-only-allowed.txt', 'human_limits.json'];
const NAME = 'runner'; // of the agent in every candidate

const git = (args, options = {}) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();

function hashOf(dir) {
    const hash = createHash('sha256');
    const add = (at) => {
        for (const entry of readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
            const file = path.join(at, entry.name);
            if (entry.isDirectory()) add(file);
            else hash.update(path.relative(dir, file).replaceAll('\\', '/') + '\0').update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
        }
    };
    add(dir);
    return hash.digest('hex').slice(0, 10);
}

/** Reads "base", "name=where" or "where", where being a folder with the code in it, or a commit or branch. */
export function readSpec(text) {
    const named = text.match(/^([\w.-]+)=(.+)$/);
    const where = named ? named[2] : text;
    const name = named ? named[1] : path.basename(where);
    return { name: name.replace(/[^\w.-]/g, '_'), where };
}

/** What the player holds, how worn it is, and the harm it did to others, as the world tells it. */
async function gained() {
    try {
        return [await world_console.run(`data get entity ${PLAYER} Inventory`), await world_console.run(`scoreboard players get ${PLAYER} pf_dealt`)].join('\n');
    } catch {
        return ''; // the game is gone, which the run finds out itself
    }
}

export class Candidate {
    /** @param {number} index - its place in the run, from 0, which gives it its ports. */
    constructor({ name, where }, index, { patience = 0 } = {}) {
        this.name = name;
        this.where = where;
        this.patience = patience;
        this.port = AGENT_PORTS + index;
        this.mindserver_port = MINDSERVER_PORTS + index;
        this.dir = path.join(copies, name);
        this.child = null;
        this.log = '';
        this.in_game = false;
        this.failed_starts = 0;
        this.games_lost = 0; // how often the game went down while it played
        this.begin();
    }

    // ---- its code ----

    /** Copies the code, and says where it came from. */
    copy() {
        rmSync(this.dir, { recursive: true, force: true });
        mkdirSync(this.dir, { recursive: true });
        const folder = this.where === 'base' ? root : path.resolve(this.where);
        this.origin = { from: this.where };
        if (existsSync(path.join(folder, 'main.js'))) {
            for (const part of PARTS) {
                // a folder with only a changed src has the rest from here
                const own = path.join(folder, part);
                cpSync(existsSync(own) ? own : path.join(root, part), path.join(this.dir, part), { recursive: true,
                    filter: file => !file.includes(path.join('models', 'logs')) });
            }
            try {
                this.origin.commit = git(['rev-parse', '--short', 'HEAD'], { cwd: folder });
                this.origin.changed = git(['status', '--porcelain', '--', 'src', 'client-mod/src/main'], { cwd: folder }).split('\n').filter(line => line).map(line => line.trim());
            } catch { /* not a git folder */ }
        } else {
            try {
                this.origin.commit = git(['rev-parse', '--short', '--verify', `${this.where}^{commit}`]);
            } catch {
                throw new Error(`${this.where} is neither a folder with a main.js in it nor a commit or branch.`);
            }
            // unpacked where it lies: one tar on Windows wants C:\ paths, and another takes them for another computer's
            // an older commit has not all of them
            const there = PARTS.filter(part => git(['ls-tree', '--name-only', this.origin.commit, part]));
            git(['archive', '-o', path.join(this.dir, 'code.tar'), this.origin.commit, ...there]);
            execFileSync('tar', ['-xf', 'code.tar'], { cwd: this.dir });
            rmSync(path.join(this.dir, 'code.tar'));
        }
        this.origin.src = hashOf(path.join(this.dir, 'src'));
        this.origin.mod = hashOf(path.join(this.dir, 'client-mod'));
        return this;
    }

    // ---- its process ----

    get exited() {
        return !this.child || this.child.exitCode !== null || this.child.signalCode !== null || this.child.text.includes('will not be restarted');
    }

    launch() {
        const profile = tempFile(`candidate-${this.name}.json`, { name: NAME, model: { api: 'mock', params: { rules: [] } }, embedding: 'mock' });
        this.child = start(process.execPath, ['main.js'], { cwd: this.dir, env: { ...process.env,
            MINDCRAFT_CLIENT_FILE: tempFile(`candidate-${this.name}.client.json`, { port: this.port, token }), MINDSERVER_PORT: this.mindserver_port,
            PROFILES: JSON.stringify([profile]),
            SETTINGS_JSON: JSON.stringify({ body: 'client', init_message: '', load_memory: false, listen_cooldown: 0, chat_ingame: false, narrate_behavior: false }) } });
        this.in_game = false;
        this.running = 0; // commands that have not ended
        this.socket = io(`http://localhost:${this.mindserver_port}`, { reconnectionDelay: 300, reconnectionDelayMax: 1000 });
        this.socket.on('agents-status', agents => { this.in_game = agents.some(agent => agent.name === NAME && agent.in_game); });
    }

    /** Makes it the one that plays, started again if it is gone. Throws with the reason when it cannot. */
    async ready() {
        if (this.failed_starts >= 2) throw new Error('it did not start');
        for (let tries = 0; tries < 2; tries++) {
            if (this.exited) {
                await this.stop();
                this.launch();
            }
            relayTo(this.port);
            try {
                await until('it to be in the game', () => { if (this.exited) throw new Error('it ended'); return this.inGame(); }, 60);
                this.failed_starts = 0;
                return;
            } catch (error) {
                this.failed_starts++;
                const last = this.child.text.trim().split('\n').findLast(line => /Error/.test(line)) ?? '';
                if (this.failed_starts >= 2) throw new Error(`it did not start: ${error.message}. ${last.slice(0, 200)}`);
                await this.stop();
            }
        }
    }

    /**
     * Waits until it does nothing any more, after it was told to stop. A walk that went on would go on in the next course.
     * One that does not end is ended with its process.
     */
    async rest() {
        await until('its last command to end', () => !this.running || !this.inGame(), 15).catch(() => this.stop());
    }

    async stop() {
        this.socket?.close();
        if (!this.child) return;
        this.log += this.child.text;
        kill(this.child);
        this.child = null;
        await sleep(500);
    }

    remove() {
        rmSync(this.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }

    // ---- what job.js asks of a solution ----

    inGame() {
        return !this.exited && this.in_game && relay.port === this.port && relayOpen();
    }

    /** Resolves with {result, error} when the command has ended. */
    command(agent, name, params = {}) {
        if (name === 'setMode') return Promise.resolve({}); // there are none yet with this body
        if (name !== 'stop') this.commanded();
        else this.stopped();
        return new Promise(resolve => {
            if (!this.inGame()) return resolve({ error: 'agent is not in game' });
            if (name !== 'stop') {
                this.running++;
                task(name, params);
            }
            this.socket.emit('run-command', NAME, { name, params, from: 'runner' }, async res => {
                if (name !== 'stop') {
                    task(null);
                    said('report', res?.error ?? res?.result);
                    this._ended(String(res?.error ?? res?.result ?? ''), this.patience ? await gained() : '');
                    this.running--;
                }
                resolve(res ?? {});
            });
        });
    }

    // ---- giving up ----

    /** A new run begins. */
    begin() {
        this.same = 0;
        this.last = null;
        this.gave_up = false;
        this.started = false;
        this.motion = null; // how the head moved, once the run is over
    }

    /** The first command of a run: from here on it is watched how the head moves. */
    commanded() {
        if (this.started) return;
        this.started = true;
        driver('motion').catch(() => {}); // forgets what came before
    }

    /** The run is over, and so is what the bot did after it got there. */
    stopped() {
        if (this.started) this.motion ??= driver('motion').then(({ samples, frames }) => ({ ...headMotion(samples), jitter: jitter(frames) }), () => null);
    }

    /**
     * Counts the commands in a row that ended in the same words at the same place with nothing gained, which more of them
     * will not change.
     * @param {string} has - what the player has gained so far. Whoever mines a vein from one spot says the same each time.
     */
    _ended(text, has) {
        const state = relay.from_mod.findLast(({ message }) => message.event === 'state')?.message;
        const now = { words: text.replace(/-?\d+\.\d+/g, ''), at: state && [state.x, state.y, state.z], has };
        const { last } = this;
        const alike = last && last.words === now.words && last.has === now.has && last.at && now.at && Math.hypot(...last.at.map((v, i) => v - now.at[i])) < 0.6;
        this.same = alike ? this.same + 1 : 1;
        this.last = now;
        if (this.patience && this.same >= this.patience) this.gave_up = true;
    }
}

export function removeCopies() {
    rmSync(copies, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
