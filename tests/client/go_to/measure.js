// What a walk was like, from the ticks the game wrote down: whether it came there, what it cost, and how it looked to somebody watching.

import { KEY } from '../courses/lib/ticks.js';

const TICKS = 20; // a second
const STOOD = 0.03; // blocks a tick, below which it stands
const HALT = 10; // ticks of standing that somebody watching sees as a stop
const TURNING = 0.5; // degrees a tick from which the view counts as turning
const APART = 3; // ticks of rest within one turn
const SMALL = 15; // degrees. A turn of less that the next one takes back within a second is a small correction
const SMALLEST = 1;
const NEAR = 3.2; // blocks from the goal
const SWAY = 8; // degrees that the view goes to one side and then to the other, for one turn of a weave

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const WALKS = KEY.W | KEY.S | KEY.A | KEY.D;

/** The movements of the view one by one: degrees, to the right above 0, and from which tick to which. */
export function turnsOf(ticks) {
    const list = [];
    for (let t = 1; t < ticks.length; t++) {
        const by = wrap(ticks[t].yaw - ticks[t - 1].yaw), last = list.at(-1);
        if (Math.abs(by) < TURNING) continue;
        if (last && Math.sign(by) === Math.sign(last.size) && t - last.end <= APART) Object.assign(last, { size: last.size + by, end: t });
        else list.push({ size: by, start: t, end: t });
    }
    return list;
}

/** How often the view swings from one side to the other by more than SWAY degrees. */
function swings(ticks) {
    let yaw = 0, low = 0, high = 0, way = 0, count = 0;
    for (let t = 1; t < ticks.length; t++) {
        yaw += wrap(ticks[t].yaw - ticks[t - 1].yaw);
        low = Math.min(low, yaw);
        high = Math.max(high, yaw);
        const now = yaw - low >= SWAY && way !== 1 ? 1 : high - yaw >= SWAY && way !== -1 ? -1 : 0;
        if (now) {
            if (way) count++;
            way = now;
        }
        if (now || way === 1 && yaw === high || way === -1 && yaw === low) low = high = yaw;
    }
    return count;
}

/**
 * @param {Object[]} all - from readTicks, from the moment it was told to go
 * @param {number[]} to - where it had to go
 */
export function measure(all, to) {
    const at = all.findIndex(({ at: [x, y, z] }) => Math.hypot(x - to[0] - 0.5, y - to[1], z - to[2] - 0.5) <= NEAR);
    const ticks = at < 0 ? all : all.slice(0, at + 1), first = Math.max(0, ticks.findIndex(({ keys }) => keys & WALKS));
    let blocks = 0, degrees = 0, still = 0, halts = 0, stood = 0, hurt = 0, down = 0, back = 0, presses = 0, jumps = 0, air = 0;
    for (let t = 1; t < ticks.length; t++) {
        const now = ticks[t], before = ticks[t - 1], moved = Math.hypot(now.at[0] - before.at[0], now.at[2] - before.at[2]);
        hurt += Math.max(0, before.health - now.health);
        if (t < first) continue;
        blocks += moved;
        degrees += Math.abs(wrap(now.yaw - before.yaw));
        down += now.pitch;
        for (let bits = now.keys & ~before.keys; bits; bits &= bits - 1) presses++;
        if (now.keys & ~before.keys & KEY.jump) jumps++;
        if (!now.ground) air++;
        if (now.keys & KEY.S) back++;
        still = moved < STOOD ? still + 1 : 0;
        if (still) stood++;
        if (still === HALT) halts++;
    }
    const n = Math.max(1, ticks.length - first), turns = turnsOf(ticks.slice(first));
    const small = turns.filter((one, i) => i && Math.sign(one.size) !== Math.sign(turns[i - 1].size) && one.start - turns[i - 1].end <= TICKS && Math.abs(one.size) >= SMALLEST && Math.abs(one.size) < SMALL).length;
    return {
        arrived: at >= 0, seconds: ticks.length / TICKS, first: first / TICKS, hurt: Math.round(hurt * 10) / 10, blocks, turning: degrees / Math.max(1, blocks) * 100, small: small / n * TICKS * 60,
        eyes: down / n, halts, stood: stood / TICKS, back: back / TICKS, presses: presses / Math.max(1, blocks) * 100, jumps: jumps / Math.max(1, blocks) * 100, air: air / n, swings: swings(ticks.slice(first)) / Math.max(1, blocks) * 100,
    };
}

const middle = (list) => { const sorted = list.filter(value => value !== null).sort((a, b) => a - b), n = sorted.length; return n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : null; };
const mean = (list) => list.reduce((sum, value) => sum + value, 0) / Math.max(1, list.length);
export { mean, middle };

/** One line for each way over all its walks. The time is compared route by route with the first way, on routes both arrived at. */
export function table(rows, ways) {
    const routes = [...new Set(rows.map(row => row.route))], time = (way, route) => middle(rows.filter(row => row.way === way && row.route === route && row.arrived).map(row => row.seconds));
    const lines = [['way', 'arrived', 'hurt', 'half hearts lost', 'time', 'turning in 100 blocks', 'small corrections a minute', 'eyes below straight ahead', 'standstills a walk', 'swings in 100 blocks', 'jumps in 100 blocks', 'before it goes']];
    for (const way of ways) {
        const own = rows.filter(row => row.way === way && !row.error), of = (name) => mean(own.map(row => row[name]));
        const against = middle(routes.map(route => time(way, route) && time(ways[0], route) ? time(way, route) / time(ways[0], route) - 1 : null));
        const all = routes.filter(route => ways.every(other => time(other, route)));
        lines.push([way, `${own.filter(row => row.arrived).length} of ${own.length}`, `${own.filter(row => row.hurt > 0).length}`, `${own.reduce((sum, row) => sum + row.hurt, 0)}`,
            `${all.reduce((sum, route) => sum + time(way, route), 0).toFixed(1)} s${way === ways[0] || against === null ? '' : ` (${against > 0 ? '+' : ''}${(against * 100).toFixed(0)} % on the middle route)`}`,
            `${of('turning').toFixed(0)}°`, of('small').toFixed(1), `${of('eyes').toFixed(1)}°`, of('halts').toFixed(2), of('swings').toFixed(1), of('jumps').toFixed(1), `${of('first').toFixed(2)} s`]);
    }
    return lines;
}

/** Route by route: the middle time of each way, how often it arrived, and how often it was hurt. */
export function byRoute(rows, ways) {
    return [['route', ...ways], ...[...new Set(rows.map(row => row.route))].map(route => [route, ...ways.map(way => {
        const own = rows.filter(row => row.way === way && row.route === route), there = own.filter(row => row.arrived);
        return `${middle(there.map(row => row.seconds))?.toFixed(1) ?? '-'} s, ${there.length}/${own.length}${own.some(row => row.hurt) ? `, hurt ${own.filter(row => row.hurt).length}` : ''}`;
    })])];
}

export const markdown = ([head, ...rows]) => [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
