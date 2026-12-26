// The test client for the lab: builds a course in it, plays steps through the mod's keys and mouse, and writes down where
// the player was after every tick.

import path from 'node:path';
import { ClientLink } from '../../../src/body/client_link.js';
import { sleep, until, killAll } from '../../../tests/client/lib/checks.js';
import { driver, endGame, focus, newWorld, removeWorld, server, startGame, status } from '../../../tests/client/lib/game.js';
import { RELAY_PORT, game, token } from '../../../tests/client/lib/places.js';
import { FLOOR } from '../courses.js';
import { AIR, KEYS, SLAB } from '../physics.js';
import { HUMAN } from '../../../src/body/human.js';

export const FLOOR_Y = -56; // the game's height of FLOOR, a little above the grass of a flat world: a fall is a failure and not a death
const LEAD = 4; // ticks of doing nothing before a tape, so that its first mouse steps have the frames they need
const NAMES = Object.keys(KEYS);

export const pictures = path.join(game, 'screenshots');
export const keyNames = (bits) => NAMES.filter(name => bits & KEYS[name]);
/** A step as the mod wants it. */
export const step = (keys, mouse = 0) => ({ keys: keyNames(keys), right: mouse });

/** The blocks of a course as few boxes: [x1, y1, z1, x2, y2, z2, kind]. */
function boxes({ width, height, length, cells }) {
    const left = cells.slice(), list = [];
    const at = (x, y, z) => (y * length + z) * width + x;
    for (let y = 0; y < height; y++) for (let z = 0; z < length; z++) for (let x = 0; x < width; x++) {
        const kind = left[at(x, y, z)];
        if (kind === AIR) continue;
        const same = (x1, x2, y1, y2, z1, z2) => {
            for (let j = y1; j <= y2; j++) for (let k = z1; k <= z2; k++) for (let i = x1; i <= x2; i++) if (left[at(i, j, k)] !== kind) return false;
            return true;
        };
        let x2 = x, y2 = y, z2 = z;
        while (x2 + 1 < width && same(x2 + 1, x2 + 1, y, y, z, z)) x2++;
        while (z2 + 1 < length && same(x, x2, y, y, z2 + 1, z2 + 1)) z2++;
        while (y2 + 1 < height && same(x, x2, y2 + 1, y2 + 1, z, z2)) y2++;
        for (let j = y; j <= y2; j++) for (let k = z; k <= z2; k++) for (let i = x; i <= x2; i++) left[at(i, j, k)] = AIR;
        list.push([x, y, z, x2, y2, z2, kind]);
    }
    return list;
}

export class Client {
    /**
     * @param {number} [seed] - of a world with natural ground. Without it the world is flat
     * @param {Function} [with_link] - gets the link before the client connects
     */
    async open(seed, with_link) {
        this.low = { x: 0, y: FLOOR_Y - FLOOR, z: 0 }; // where the course's own 0, 0, 0 is in the world
        this.with_link = with_link;
        await this.connect();
        await startGame();
        await newWorld(seed ?? undefined);
        await until('the mod', () => this.link.connected, 30);
        await focus();
        for (const line of ['gamerule send_command_feedback false', 'gamerule advance_time false', 'time set noon', 'gamerule spawn_mobs false', 'kill @e[type=!player]', 'forceload add -32 -32 111 143']) await server(line);
        await sleep(1500);
        await this.link.ask('take', { driver: 'movement lab', human: HUMAN });
    }

    async connect() {
        this.link = new ClientLink({ port: RELAY_PORT, token });
        this.link.on('event', event => { if (event.event === 'state') this.on_state?.(event); });
        this.with_link?.(this.link);
        await this.link.listen();
    }

    /** A new connection, after which the mod tells anew what it sees. */
    async again() {
        await this.link.close();
        await this.connect();
        await until('the mod', () => this.link.connected, 30);
        await sleep(300);
        await this.link.ask('take', { driver: 'movement lab', human: HUMAN });
    }

    /** Puts the course where the last one was, with its corner at 0, 0. */
    async build(course) {
        const high = FLOOR_Y - FLOOR;
        for (let x = -8; x < 100; x += 36) for (let z = -8; z < 120; z += 32) await server(`fill ${x} ${high} ${z} ${x + 35} ${high + 14} ${z + 31} air`);
        for (const [x1, y1, z1, x2, y2, z2, kind] of boxes(course.blocks)) {
            const name = kind === SLAB ? 'smooth_stone_slab' : y1 < FLOOR ? 'light_gray_concrete' : z2 - z1 > 1 && x2 - x1 > 1 && y1 === y2 ? 'sea_lantern' : 'cyan_concrete';
            // the game fills at most 32768 blocks at once
            for (let z = z1; z <= z2; z += 32) await server(`fill ${x1} ${y1 + high} ${z} ${x2} ${y2 + high} ${Math.min(z2, z + 31)} ${name}`);
        }
        this.course = course;
        await sleep(1200);
    }

    async toStart() {
        const { start } = this.course, x = start.x + this.low.x, y = (start.y ?? FLOOR) + this.low.y, z = start.z + this.low.z, { yaw } = start;
        // the game ignores the first mouse move after the controls changed hands. The teleport puts the view right again
        await this.link.ask('play', { instead: true, steps: [step(0, 1), step(0, 1), step(0)] });
        await sleep(200);
        await this.link.ask('hold', { keys: [] });
        await server('effect give @a instant_health 1 5');
        const near = async () => { const now = await status(); return Math.abs(now.x - x) + Math.abs(now.z - z) + Math.abs(now.y - y) < 0.001; };
        // more than once: after a long way the ground may not be there yet in the client, and the player falls through
        await until('the player to stand still at the start', async () => {
            await server(`tp @a ${x.toFixed(4)} ${y.toFixed(4)} ${z.toFixed(4)} ${yaw} 0`); // a whole number would mean the middle of the block
            await sleep(400);
            if (!await near()) return false;
            await sleep(350);
            return near();
        });
        if (!(await status()).bot) throw new Error('Someone took the controls.');
    }

    /** What was written down, in the course's own heights. */
    async stopRecord() {
        const { ticks } = await driver('record', { on: false });
        return ticks.map(([x, y, z, yaw, on_ground, sprinting, health, hit_ceiling, keys, pitch]) => ({ x: x - this.low.x, y: y - this.low.y, z: z - this.low.z, yaw, on_ground, sprinting, health, hit_ceiling, keys, pitch }));
    }

    /** Plays a tape tick for tick. Gives the ticks from its first one on. */
    async tape({ keys, mouse }) {
        await this.toStart();
        await driver('record', { on: true });
        const steps = [...Array(LEAD).fill(step(0)), ...Array.from(keys, (bits, t) => step(bits, mouse[t])), step(0)];
        await this.link.ask('play', { steps });
        await sleep(steps.length * 50 + 200);
        const ticks = await this.stopRecord();
        // its first tick is the one in which its first key went down
        const first = Array.from(keys).findIndex(bits => bits);
        const from = ticks.findIndex(tick => tick.keys) - first;
        const played = ticks.slice(from, from + keys.length);
        const same = played.length === keys.length && played.every((tick, t) => tick.keys === keys[t]);
        return { played, before: ticks[from - 1], same_keys: same };
    }

    /**
     * Lets a rule play: act(state) is called after every tick and gives {keys, mouse} for the next.
     * @returns the ticks from the first in which a key was down
     */
    async rule(act, limit) {
        await this.toStart();
        await driver('record', { on: true });
        await new Promise((resolve, reject) => {
            let t = 0;
            this.on_state = state => {
                const now = t < limit ? act({ ...state, x: state.x - this.low.x, y: state.y - this.low.y, z: state.z - this.low.z }, t++) : null;
                if (!now) this.on_state = null;
                this.link.ask('play', { instead: true, steps: [now ? step(now.keys, now.mouse) : step(0)] }).then(() => { if (!now) resolve(); }, reject);
            };
        });
        await sleep(100);
        return this.stopRecord();
    }

    async film(name) {
        await driver('film', name ? { name } : {});
    }

    async close() {
        await this.link.ask('release').catch(() => {});
        endGame();
        killAll();
        await sleep(500);
        removeWorld();
        await this.link.close();
    }
}
