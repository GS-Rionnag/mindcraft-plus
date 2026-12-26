// How good it is to be here, moving like this and looking there. The table was learned on empty flat ground, from five
// directions and four speeds (lab/movement/judge.js makes it).

import { readFileSync } from 'node:fs';

export const ANGLES = [0, 45, 90, 135, 180]; // degrees between the view and the way
export const SPEEDS = [-0.2, 0, 0.2, 0.35]; // blocks a tick along the way

let table = null;
export const readJudge = () => table ??= JSON.parse(readFileSync(new URL('learned_judge.json', import.meta.url), 'utf8')).ticks;

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** Ticks to the goal from the state a player is in: the way that is left, and what the state costs or saves. */
export function judged(ticks, way, player, pace) {
    let to = way.next(player), dx = to.x - player.x, dz = to.z - player.z;
    const { left } = to;
    if (dx * dx + dz * dz < 0.25) {
        to = way.following(to) ?? to;
        dx = to.x - player.x;
        dz = to.z - player.z;
    }
    const far = Math.hypot(dx, dz) || 1;
    const angle = Math.abs(wrap(Math.atan2(-dx, dz) * 180 / Math.PI - player.yaw)) / 45;
    const speed = Math.min(0.35, Math.max(-0.2, (player.vx * dx + player.vz * dz) / far));
    const a = Math.min(ANGLES.length - 2, Math.floor(angle)), s = speed < 0 ? 0 : speed < 0.2 ? 1 : 2;
    const u = angle - a, v = (speed - SPEEDS[s]) / (SPEEDS[s + 1] - SPEEDS[s]);
    const cost = (ticks[a][s] * (1 - u) + ticks[a + 1][s] * u) * (1 - v) + (ticks[a][s + 1] * (1 - u) + ticks[a + 1][s + 1] * u) * v;
    return left / pace + cost;
}
