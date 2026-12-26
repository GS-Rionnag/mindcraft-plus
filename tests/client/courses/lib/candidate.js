// The bot of a candidate: its mindcraft, which plays when the relay puts the mod through to it.

import process from 'node:process';
import { io } from 'socket.io-client';
import { kill, sleep, start, until } from '../../lib/checks.js';
import { driver } from '../../lib/game.js';
import { tempFile, token } from '../../lib/places.js';
import { relay, relayOpen, relayTo } from '../../lib/relay.js';
import { said, task } from '../../lib/wall.js';
import { headMotion, jitter } from './motion.js';
import { PLAYER, world_console } from './play.js';

// below the ports of the client test, and the same in every slot. 8790 is the owner's own
const SLOT = Number(process.env.CLIENT_TEST_SLOT ?? 0);
const AGENT_PORTS = 8791 + 10 * SLOT;
const MINDSERVER_PORTS = 8091 + 10 * SLOT;
export const MAX_BOTS = 5; // that there are ports for in a slot

// of the agent. Several games can play the same candidate from one folder, where each bot keeps files under its name
const NAME = `runner${SLOT || ''}`;
const MIN_HEALTH = 6; // at which it backs off from a fight, where a course does not say

/** What the player holds, how worn it is, and the harm it did to others, as the world tells it. */
async function gained() {
    try {
        return [await world_console.run(`data get entity ${PLAYER} Inventory`), await world_console.run(`scoreboard players get ${PLAYER} pf_dealt`)].join('\n');
    } catch {
        return ''; // the game is gone, which the run finds out itself
    }
}

export class Candidate {
    /**
     * @param {{name, dir, limits}} code - dir is where its copy is. limits is the human_limits.json all play with, if there is one.
     * @param {number} place - from 0 to MAX_BOTS - 1, which gives it its ports. No two that are up have the same.
     */
    constructor({ name, dir, limits }, place, { patience = 0 } = {}) {
        this.name = name;
        this.dir = dir;
        this.limits = limits;
        this.patience = patience;
        this.sitAt(place);
        this.child = null;
        this.log = '';
        this.in_game = false;
        this.failed_starts = 0;
        this.begin();
    }

    // ---- its process ----

    /** Gives it other ports, while it is not up. */
    sitAt(place) {
        this.place = place;
        this.port = AGENT_PORTS + place;
        this.mindserver_port = MINDSERVER_PORTS + place;
    }

    get exited() {
        return !this.child || this.child.exitCode !== null || this.child.signalCode !== null || this.child.text.includes('will not be restarted');
    }

    launch() {
        const profile = tempFile(`candidate-${this.name}.json`, { name: NAME, model: { api: 'mock', params: { rules: [] } }, embedding: 'mock' });
        this.child = start(process.execPath, ['main.js'], { cwd: this.dir, env: { ...process.env,
            MINDCRAFT_CLIENT_FILE: tempFile(`candidate-${this.name}.client.json`, { port: this.port, token }), MINDSERVER_PORT: this.mindserver_port,
            ...this.limits ? { MINDCRAFT_LIMITS: this.limits } : {},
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
            const send = (given) => this.socket.emit('run-command', NAME, { name, params: given, from: 'runner' }, async res => {
                // the courses are older than this parameter, which a model has to choose
                if (name === 'attack' && !('min_health' in given) && /missing param 'min_health'/.test(String(res?.error ?? res?.result))) {
                    send({ ...given, min_health: MIN_HEALTH });
                    return;
                }
                if (name !== 'stop') {
                    task(null);
                    said('report', res?.error ?? res?.result);
                    this._ended(String(res?.error ?? res?.result ?? ''), this.patience ? await gained() : '');
                    this.running--;
                }
                resolve(res ?? {});
            });
            send(params);
        });
    }

    // ---- giving up ----

    /** A new run begins. @param {string} [item] - what the course wants it to collect. */
    begin(item) {
        this.item = item;
        this.same = 0;
        this.last = null;
        this.gave_up = false;
        this.started = false;
        this.motion = null; // how the head and body moved, once the run is over
        this.pace = null; // and how evenly the game ran meanwhile
    }

    /** The first command of a run: from here on it is watched how the head moves. */
    commanded() {
        if (this.started) return;
        this.started = true;
        // forgets what came before
        driver('motion', this.item ? { item: this.item } : {}).catch(() => {});
        driver('pace').catch(() => {});
    }

    /** The run is over, and so is what the bot did after it got there. */
    stopped() {
        if (!this.started) return;
        this.pace ??= driver('pace').catch(() => null);
        this.motion ??= driver('motion').then(({ samples, frames, body, happenings }) => ({ ...headMotion(samples), jitter: jitter(frames), samples, body, happenings }), () => null);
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
