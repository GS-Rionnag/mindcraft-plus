// Tunnels in the real client, and what the game, the mod and the book each say about a run through one.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AGENT, ask } from './agent.js';
import { sleep, until } from './checks.js';
import { driver, server, status } from './game.js';
import { root } from './places.js';
import { relay } from './relay.js';
import { TUNNELS, rockOf } from './tunnels.js';

export const G = -60; // where the feet are on the flat world
export const NOTES = path.join(root, 'bots', AGENT, 'practice');
const APART = 48; // blocks from one place to the next
const KEYS = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'];

let places = 0;
let came = 0; // how much the mod had sent when the player came to the place

/** Digs a tunnel where nobody has been. @returns [x, z] of its beginning */
export async function dig(name) {
    const { rooms } = TUNNELS[name];
    const [ox, oz] = [1000 + APART * places++, 0];
    const [x1, y1, z1, x2, y2, z2] = rockOf(rooms);
    const fill = (a, b, c, d, e, f, block) => server(`fill ${ox + a} ${G + b} ${oz + c} ${ox + d} ${G + e} ${oz + f} ${block}`);
    await server('gamerule max_block_modifications 200000');
    await server(`forceload add ${ox + x1} ${oz + z1} ${ox + x2} ${oz + z2}`);
    await sleep(500);
    await fill(x1, y1, z1, x2, y2, z2, 'stone_bricks');
    await fill(x1, -1, z1, x2, -1, z2, 'smooth_stone');
    for (const [rx1, rx2, rz1, rz2, high] of rooms) {
        await fill(rx1, 0, rz1, rx2, high - 1, rz2, 'air');
        // light, a block of the roof here and there
        for (let z = rz1 + 1; z <= rz2; z += 5) for (let x = rx1 + (rx2 - rx1 > 1 ? 1 : 0); x <= rx2; x += 6) await fill(x, high, z, x, high, z, 'sea_lantern');
    }
    return [ox, oz];
}

/** Puts the player on a spot of a place, standing still. */
export async function putAt([ox, oz], x, z, yaw = 0) {
    came = relay.from_mod.length;
    await until('the player to stand there', async () => {
        await server(`tp @a ${(ox + x).toFixed(3)} ${G} ${(oz + z).toFixed(3)} ${yaw} 12`);
        await sleep(350);
        const now = await status();
        return Math.abs(now.x - ox - x) + Math.abs(now.z - oz - z) + Math.abs(now.y - G) < 0.01;
    });
}

/** Switches the tricks as the owner does. */
export async function tricks(mode) {
    ask(`!tricks("${mode}")`);
    await sleep(250);
}

/** The hands for a race, or those of a person. */
export async function race(on) {
    ask(`!race(${on})`);
    await sleep(250);
}

/** What happens in the game while something is done, a row for each tick. */
export async function record(during) {
    await driver('record', { on: true });
    const from = came, asked_from = relay.asked.length;
    let result;
    try {
        result = await during();
    } finally {
        const { ticks } = await driver('record', { on: false });
        const rows = ticks.map(([x, y, z, yaw, on_ground, sprinting, health, hit_roof, keys, pitch, bot]) =>
            ({ x, y, z, yaw, pitch, on_ground, sprinting, health, hit_roof, bot, keys: KEYS.filter((_, i) => keys & 1 << i) }));
        result = { result, rows, messages: relay.from_mod.slice(from), asked: relay.asked.slice(asked_from).map(one => ({ ...one, after: one.after - from })) };
    }
    return result;
}

export const lastWalk = () => JSON.parse(readFileSync(path.join(NOTES, 'last_walk.json'), 'utf8'));

/** The taps the book meant to make, against the ticks in which the game saw the key. */
export function late(walk, rows, key = 'jump') {
    const result = { taps: walk.taps.length, late: 0, long: 0, lost: 0 };
    for (const tap of walk.taps) {
        const t = rows.findIndex(row => Math.abs(row.x - tap.x) < 0.0006 && Math.abs(row.z - tap.z) < 0.0006 && Math.abs(row.y - tap.y) < 0.0006);
        const down = (i) => rows[i]?.keys.includes(key);
        if (t < 0 || !down(t + 1) && !down(t + 2)) result.lost++;
        else if (!down(t + 1)) result.late++;
        else if (down(t + 1 + tap.down)) result.long++;
    }
    return result;
}

/** How many times jump was asked for under a roof that had not left the mod yet as a low one. */
export function unseenTaps({ messages, asked }) {
    const low = new Set();
    let next = 0, place = null, bad = 0, was_down = false;
    for (const { after, message } of asked) {
        if (message.op !== 'hold') continue;
        for (; next < after; next++) {
            const { message: news } = messages[next];
            if (news.event === 'state') place = news;
            if (news.event !== 'seen') continue;
            for (let i = 0; i < news.cells.length; i += 4) {
                const at = news.cells.slice(i + 1, i + 4).join();
                if (news.types[news.cells[i]].top !== undefined) low.add(at);
                else low.delete(at);
            }
        }
        const down = message.keys.includes('jump');
        if (down && !was_down && !low.has([Math.floor(place.x), G + 2, Math.floor(place.z)].join())) bad++;
        was_down = down;
    }
    return bad;
}

/** When a run went through a plane across z, in ticks and parts of one. */
export function crossed(rows, z, from = 1) {
    for (let t = Math.max(1, Math.ceil(from)); t < rows.length; t++) if (rows[t - 1].z < z && rows[t].z >= z) return t - 1 + (z - rows[t - 1].z) / (rows[t].z - rows[t - 1].z);
    return NaN;
}

export function presses(rows, key = 'jump') {
    return rows.flatMap((row, t) => row.keys.includes(key) && !rows[t - 1]?.keys.includes(key) ? [t] : []);
}
