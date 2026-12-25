import { SimWorld } from './sim_body.js';
import { SimCompany, runOn } from './sim_company.js';
import { follow } from '../../../src/body/skills/follow.js';

// A friend goes out of sight and the bot follows, in the scenes in which their name tag shows through what is in between, or does not.
// With tags: false the game shows no tag in any of them, which is how it was before.

const NEAR = 6; // blocks. With them, for somebody who keeps 4
const AFTER = 300; // states after the friend stands, at most
const STILL = 0.02; // blocks per state
const STOP = 6; // states without a step make a stop
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** Walks through points [x, z, more keys], and waits where a number of states stands in between. */
export function route(points) {
    let i = 0, wait = 0;
    return (friend) => {
        if (wait > 0) {
            wait--;
            return;
        }
        const point = points[i];
        friend.keys = [];
        if (point === undefined) {
            friend.arrived = true;
        } else if (typeof point === 'number') {
            wait = point;
            i++;
        } else {
            const [x, z, more = []] = point;
            if (flat(friend.pos, { x, z }) < 0.4) {
                i++;
                return;
            }
            friend.yaw = Math.atan2(-(x - friend.pos.x), z - friend.pos.z) * 180 / Math.PI;
            friend.keys = ['forward', ...more];
        }
    };
}

function wall(world, x1, z1, x2, z2, y = 64) {
    world.fill(x1, y, z1, x2, y + 3, z2, 'stone');
}

/** Each: what stands on flat ground whose top blocks are at y 63, the friend's points, and what the game draws of the tag, if not always. d is a
 * chance of -0.5 to 0.5. build needs no more of a world than fill, so that the same is built in the real game: tests/client/topics/tags.js. */
export const SCENES = {
    'behind a wall and on': {
        build: (world) => wall(world, -24, 8, 3, 8),
        points: (d) => [20, [5 + d, 7], [5 + d, 11], [-14, 12 + d]],
    },
    'into a house': {
        build: (world) => {
            for (const z of [9, 17]) wall(world, -5, z, 5, z);
            for (const x of [-5, 5]) wall(world, x, 9, x, 17);
            wall(world, 0, 10, 0, 14); // a wall inside
            world.fill(3, 64, 9, 3, 65, 9, 'air'); // the door
        },
        points: (d) => [20, [3.5, 7], [3.5, 11], [2.5, 15.6], [-3 + d, 15.5], [-3 + d, 11.5]],
    },
    'round two corners': {
        build: (world) => {
            wall(world, -12, 8, 3, 8);
            wall(world, -12, 9, -12, 24);
            wall(world, 7, -2, 7, 14);
            wall(world, -7, 14, 7, 14);
        },
        points: (d) => [20, [5 + d / 2, 6], [5, 11 + d], [-9.5 + d, 11], [-9.5 + d, 18], [4, 19 + d]],
    },
    'down a hill': {
        build: (world) => {
            for (let z = 10; z <= 60; z++) world.fill(-40, 64 - Math.min(12, Math.floor((z - 8) / 2)), z, 40, 63, z, 'air');
        },
        points: (d) => [20, [0.5 + d, 9], [0.5 + d * 4, 38], [-8 + d, 46]],
    },
    'sneaks behind the wall': {
        build: (world) => wall(world, -24, 8, 3, 8),
        points: (d) => [20, [5 + d, 7], [5 + d, 9.6], [4.9, 10.5, ['sneak']], [-5, 11 + d, ['sneak']]],
    },
    'goes further than 64': {
        build: (world) => wall(world, -90, 8, 3, 8),
        // the bot is late, as somebody held up by a door
        points: (d) => [20, [5 + d, 7], [5 + d, 11], [-80, 12 + d, ['sprint']]],
    },
    'in a cave below': {
        build: (world) => {
            world.fill(3, 60, 12, 6, 62, 30, 'air');
            for (let i = 0; i < 4; i++) world.fill(3, 63 - i, 8 + i, 6, 63, 8 + i, 'air'); // steps down
            world.fill(3, 63, 12, 6, 63, 30, 'grass_block');
            world.fill(-8, 60, 27, 2, 62, 30, 'air');
        },
        points: (d) => [20, [5 + d, 6], [5 + d, 14], [5 + d, 28.5], [-5, 28.5]],
        // a part of the world that the game has not drawn. It has once the bot can look into it
        drawn: ({ y }, body) => y > 62 || body.player.pos.y < 63,
    },
};

/** Plays a scene once. {behind: seconds from when they stood until it was with them, or null, stops, turned: degrees, lost, trace} */
export async function play(name, { tags = true, chance = 0 } = {}) {
    const { build, points, drawn = () => true } = SCENES[name];
    const world = new SimWorld();
    build(world);
    const drive = route(points(chance));
    let stood = 0, still = 0, stops = 0, turned = 0, yaw = 0, behind = null, was = null;
    const trace = [];
    const body = new SimCompany(world, { friend: { x: 0.5, z: 4.5, late: 4, drive, tag: (friend, me) => tags && drawn(friend.pos, me) ? 'Friend' : null } });
    body.most = 3000;
    body.on_tick = () => {
        if (!body.friend || !body.ctx) return;
        const gap = Math.hypot(flat(body.friend.pos, body.player.pos), body.friend.pos.y - body.player.pos.y);
        trace.push([body.player.pos, body.friend.pos].flatMap(({ x, y, z }) => [x, y, z]).concat(body.yaw).map(n => Math.round(n * 10) / 10));
        turned += Math.abs(wrap(body.yaw - yaw));
        yaw = body.yaw;
        still = was && Math.hypot(body.player.pos.x - was.x, body.player.pos.z - was.z) < STILL && gap > NEAR ? still + 1 : 0;
        if (still === STOP) stops++;
        was = { x: body.player.pos.x, z: body.player.pos.z };
        if (!body.friend.arrived) return;
        stood++;
        if (behind === null && gap < NEAR && body._seen(body.friend.pos.x, body.friend.pos.y, body.friend.pos.z, 1.8)) behind = stood / 20;
        if (stood > AFTER || behind !== null && stood > behind * 20 + 40) body.ctx.interrupted = true;
    };
    const { failed, message } = await runOn(body, follow, { target: { player: 'Friend' } });
    return { behind, stops, turned: Math.round(turned), lost: failed, message, trace };
}
