import { Book } from '../../../src/body/practice/book.js';
import { GROUND, HANDS, chance, go, presses } from './tunnel.js';

// Low tunnels with corners, some to train on and some kept apart, and how well the walker does in them.

const LOOKS = 500; // cells a state. Fewer than usual, for speed: it learns nothing else about a tunnel
const WAYS = { S: [0, 1], N: [0, -1], E: [1, 0], W: [-1, 0] };

/** 'S9 E7' as a tunnel two blocks high: the rooms, and where it ends. */
export function bent(legs, width) {
    let [x, z] = [0, 0];
    const rooms = [];
    const wide = width - 1;
    let end;
    for (const [, way, length] of legs.matchAll(/([SNEW])(\d+)/g)) {
        const [dx, dz] = WAYS[way];
        const [tx, tz] = [x + dx * length, z + dz * length];
        rooms.push([Math.min(x, tx), Math.max(x, tx) + wide, Math.min(z, tz), Math.max(z, tz) + wide, 2]);
        [x, z] = [tx, tz];
        end = [dx, dz];
    }
    return { rooms, to: [x, 0, z], end, first: WAYS[legs[0]], corners: legs.trim().split(' ').length - 1 };
}

const both = (list) => list.flatMap(legs => [[legs, 1], [legs, 2]]);
// one corner left and right, two soon after each other, a U, and one so near the start that it is seen late
export const TRAIN = both(['S12 E12', 'S11 W13', 'S10 E4 S11', 'S9 W5 S10', 'S9 E6 N9', 'S3 E13', 'E12 S11']);
export const APART = both(['S14 W11', 'S13 E10', 'W10 S12', 'S9 W4 S12', 'S11 E5 S9', 'S8 W7 N10', 'S4 W12', 'S10 E8 S10 W9']);

/** One run. corner: how it takes corners, null for steering as without a trick. seed: another start and other luck. */
export async function corner([legs, width], corner, seed, mode = 'on', watch = null) {
    const tunnel = bent(legs, width);
    const random = chance(seed * 7919 + legs.length * 131 + width);
    for (let i = 0; i < 5; i++) random();
    const book = new Book({ mode, corner, limits: () => HANDS, random });
    const aside = 0.5 * width + (random() - 0.5) * (width - 0.7);
    const yaw = Math.atan2(-tunnel.first[0], tunnel.first[1]) * 180 / Math.PI;
    const sprints = [];
    const run = await go(tunnel, { book, states: 600, on_tick: body => { sprints.push(body.sprinting); }, start: { x: tunnel.first[0] ? 0.5 : aside, z: tunnel.first[0] ? aside : 0.5, yaw: yaw + (random() - 0.5) * 10, pitch: 10 }, before: body => {
        body.looks = LOOKS;
        // the hand on the mouse is not exact either: up to a tick late, and a little off
        const aim = body.aimAlong.bind(body);
        body.aimAlong = (to, pitch) => {
            const off = (random() - 0.5) * 1.5;
            if (random() < 0.5) return aim(to + off, pitch);
            const now = body.trace.length;
            const late = () => (body.trace.length > now ? aim(to + off, pitch) : body.nextState().then(late));
            late().catch(() => {});
            return Promise.resolve();
        };
    } });
    const { trace } = run;
    watch?.(run);
    const [dx, dz] = tunnel.end;
    // up to two blocks before the end, where it slows down
    const near = (s) => Math.max(0, ((tunnel.to[0] + 0.5 - s.x) * dx + (tunnel.to[2] + 0.5 - s.z) * dz)) + Math.abs((tunnel.to[0] + 0.5 * width - s.x) * dz) + Math.abs((tunnel.to[2] + 0.5 * width - s.z) * dx);
    const end = trace.findIndex(s => near(s) < 2.6);
    const path = trace.slice(0, end < 0 ? undefined : end);
    // it looks round before it sets out
    const out = path.findIndex(s => Math.hypot(s.x - path[0].x, s.z - path[0].z) > 0.7);
    let bumps = 0, turned = 0;
    path.forEach((s, t) => {
        if (t <= out) return;
        turned += Math.abs((s.yaw - path[t - 1].yaw + 540) % 360 - 180);
        if (sprints[t - 1] && !sprints[t]) bumps++;
    });
    const back = Math.max(0, turned - 90 * tunnel.corners);
    const taps = presses(path).map(({ from }) => from);
    const ticks = run.reason || end < 0 ? 600 : end;
    return { arrived: !run.reason, ticks, bumps, back, longest: Math.max(0, ...taps.slice(1).map((t, i) => t - taps[i])), score: ticks + bumps * 2 + back / 15, high: Math.max(...trace.map(s => s.y)) - GROUND };
}
