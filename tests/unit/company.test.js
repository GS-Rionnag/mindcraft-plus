import { test } from 'node:test';
import assert from 'node:assert/strict';
import { follow } from '../../src/body/skills/follow.js';
import { givePlayer } from '../../src/body/skills/give.js';
import { Thrown } from '../../src/body/skills/items.js';
import { landing, planToss } from '../../src/body/skills/toss.js';
import { Track } from '../../src/body/skills/track.js';
import { moveAway, stay } from '../../src/body/skills/place.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimCompany, runOn } from './helpers/sim_company.js';

const FRIEND = { player: 'Friend' };
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Walks the friend through points, with these keys, and then lets them stand. A number in between is a wait in ticks. */
function route(points, keys = ['forward']) {
    let i = 0, wait = 0;
    return (friend) => {
        if (wait > 0) {
            wait--;
            return;
        }
        const point = points[i];
        if (point === undefined) {
            friend.keys = [];
            friend.arrived = true;
        } else if (typeof point === 'number') {
            wait = point;
            friend.keys = [];
            i++;
        } else {
            const [x, z, more = []] = point;
            const to = { x: x + 0.5, z: z + 0.5 };
            if (flat(friend.pos, to) < 0.4) {
                i++;
                return;
            }
            friend.yaw = Math.atan2(-(to.x - friend.pos.x), to.z - friend.pos.z) * 180 / Math.PI;
            const care = more.includes('gap') && friend.pos.z > point[1] - 3.4;
            friend.keys = [...keys, ...more.filter(key => key !== 'gap'), ...care ? ['jump'] : []];
        }
    };
}

/** Follows until some ticks after the friend has arrived. */
async function followed(world, friend, { params = {}, after = 100, start = {}, each } = {}) {
    const body = new SimCompany(world, { ...start, friend });
    const gaps = [];
    let done = 0;
    body.on_tick = () => {
        if (!body.friend || !body.ctx) return;
        gaps.push(flat(body.friend.pos, body.player.pos));
        each?.(body);
        if (body.friend.arrived && ++done > after) body.ctx.interrupted = true;
    };
    const result = await runOn(body, follow, { target: FRIEND, ...params });
    return { ...result, gaps, gap: gaps.at(-1) };
}

test('it walks on after a reflex, which leaves it with no key held', async () => {
    let once = 0;
    const each = (body) => {
        if (once || body.friend.pos.z < 12) return;
        once = body.ticks;
        body.ctx.disturbed = 1; // as TaskContext counts it
        body.keys = [];
    };
    // straight ahead, so that the keys it had are the keys that it wants
    const { gap, gaps } = await followed(new SimWorld(), { x: 0.5, z: 4.5, drive: route([[0, 40]]) }, { each });
    assert.ok(once > 0);
    assert.ok(gap < 5, `it ends ${gap} from them`);
    assert.ok(Math.max(...gaps) < 9, `they got ${Math.max(...gaps)} ahead`);
});

test('it walks behind somebody, stops when they stop, and never touches them', async () => {
    const { gap, gaps, body, message } = await followed(new SimWorld(), { x: 0.5, z: 5.5, drive: route([20, [0, 40], [25, 50], 60, [25, 90]]) });
    assert.equal(message, '');
    assert.equal(body.pushed, 0);
    assert.ok(gap > 2.5 && gap < 5.5, `ended ${gap.toFixed(1)} off`);
    assert.ok(Math.max(...gaps) < 9, `fell ${Math.max(...gaps).toFixed(1)} behind`);
    assert.ok(Math.min(...gaps) > 2.5, `came as near as ${Math.min(...gaps).toFixed(1)}`);
});

test('it runs with somebody who runs', async () => {
    const { gap, gaps, body } = await followed(new SimWorld(), { x: 0.5, z: 5.5, drive: route([20, [0, 60], [40, 90]], ['forward', 'sprint']) });
    assert.equal(body.pushed, 0);
    assert.ok(gap < 5.5 && Math.max(...gaps) < 13, `${gap.toFixed(1)} off in the end, ${Math.max(...gaps).toFixed(1)} at most`);
});

test('it keeps up with somebody who runs and jumps all the time', async () => {
    // they are hardly ever seen on the ground, and it stood where they had begun to jump
    for (const begins of [5, 6, 20, 33]) for (const smooth of [false, true]) {
        const { gap, body } = await followed(new SimWorld(), { x: 0.5, z: 4.5, late: 4, smooth, drive: (friend, tick) => {
            friend.yaw = 0;
            friend.keys = tick < begins || tick > 220 ? [] : ['forward', 'sprint', 'jump'];
            friend.arrived = tick > 220;
        } }, { after: 100 });
        assert.ok(body.friend.pos.z > 60);
        assert.ok(gap < 6, `from ${begins}${smooth ? ' smoothed' : ''}: ${gap.toFixed(1)} off in the end`);
    }
});

test('the view keeps still behind somebody who walks a slanting line', async () => {
    for (const to of [[-10, 40], [15, 40], [25, 30]]) {
        const yaw = Math.atan2(-to[0], to[1]) * 180 / Math.PI;
        const { body } = await followed(new SimWorld(), { x: 0.5, z: 4.5, late: 4, drive: (friend, tick) => {
            Object.assign(friend, { yaw, keys: ['forward'], arrived: tick > 180 });
        } }, { after: 1 });
        const off = body.trace.slice(80).map(state => state.yaw - yaw);
        const sway = Math.max(...off) - Math.min(...off);
        assert.ok(sway < 14, `it swayed over ${sway.toFixed(0)} degrees on the way to ${to}`);
    }
});

test('it looks up at somebody who flies up over it, and does not take them for lost', async () => {
    for (const up of [6, 12]) {
        const { failed, message } = await followed(new SimWorld(), { x: 0.5, z: 4.5, late: 4, drive: (friend, tick) => {
            if (tick > 20) friend.player.pos.y = Math.min(64 + up, 64 + (tick - 20) * 0.2);
            friend.player.vel.y = 0;
            friend.arrived = tick > 150;
        } });
        assert.ok(!failed, message);
    }
});

test('it looks up at somebody who climbs the ladder of a house, also with its head down', async () => {
    const wrong = [];
    for (const height of [3, 4, 6]) for (const z of [3.5, 5.5]) {
        const world = new SimWorld();
        world.fill(-3, 64, Math.floor(z) + 1, 3, 63 + height, Math.floor(z) + 6, 'stone');
        const { failed, message } = await followed(world, { x: 0.5, z, late: 4, drive: (friend, tick) => {
            if (tick > 40) friend.player.pos.y = Math.min(64 + height, 64 + (tick - 40) * 0.118);
            friend.player.vel.y = 0;
            if (tick > 40 + height / 0.118) friend.player.pos.z = Math.min(z + 2, friend.player.pos.z + 0.2);
            friend.arrived = tick > 60 + height / 0.118;
        } }, { start: { pitch: 35 }, after: 150 });
        if (failed) wrong.push(`${height} up from ${z}: ${message}`);
    }
    assert.deepEqual(wrong, []);
});

/** Water, then a passage under a roof, then a room with air. */
function flooded(length) {
    const world = new SimWorld();
    world.fill(-3, 62, -4, 3, 63, 8, 'water');
    world.fill(-6, 62, 9, 6, 69, 20 + length, 'stone');
    world.fill(0, 62, 9, 0, 63, 8 + length, 'water');
    world.fill(-3, 62, 9 + length, 3, 66, 17 + length, 'air');
    return world;
}

test('it does not wait under a roof in the water until it drowns', async () => {
    for (const length of [3, 5, 8]) {
        let least = 300;
        const { body } = await followed(flooded(length), { x: 0.5, y: 62, z: 10.5 + length, drive: (friend, tick) => { friend.arrived = tick > 500; } },
            { start: { y: 62, z: 6.5 }, each: ({ air }) => { least = Math.min(least, air); } });
        assert.ok(least > 100, `${least} of its air were left in a passage of ${length}`);
        assert.ok(body.player.pos.z > 9 + length, 'it did not go on to them');
    }
});

test('it does not drown with somebody who stays under water', async () => {
    for (const z of [9.5, 10.5, 12.5]) {
        let least = 300;
        await followed(flooded(8), { x: 0.5, y: 62, z, drive: (friend, tick) => {
            friend.air = friend.health = 20;
            friend.arrived = tick > 900;
        } }, { start: { y: 62, z: 6.5 }, each: ({ air }) => { least = Math.min(least, air); } });
        assert.ok(least > 40, `${least} of its air were left with them at ${z}`);
    }
});

test('stay under a roof in the water gets to the air first', async () => {
    let least = 300;
    const body = new SimCompany(flooded(3), { y: 62, z: 7.5 });
    body.on_tick = () => { least = Math.min(least, body.air); };
    await runOn(body, async (ctx) => {
        await ctx.body.hold(['forward']);
        while ((await ctx.nextState()).z < 10);
        const stops = body.ticks + 500;
        body.on_tick = () => {
            least = Math.min(least, body.air);
            if (body.ticks > stops) ctx.interrupted = true;
        };
        await stay(ctx, {});
    });
    assert.ok(least > 100, `${least} of its air were left`);
});

test('the head rests while they stand, and turns once when they go round it', async () => {
    const still = await followed(new SimWorld(), { x: 0.5, z: 4.5, drive: route([10]) }, { after: 200 });
    const yaws = still.body.trace.map(({ yaw }) => yaw);
    assert.ok(Math.max(...yaws) - Math.min(...yaws) < 1, 'it moved the head for nothing');
    // a walk around it, within the distance it keeps
    const round = Array.from({ length: 9 }, (_, i) => [Math.round(3 * Math.sin(i / 4 * Math.PI)), Math.round(3 * Math.cos(i / 4 * Math.PI))]);
    const { body, message } = await followed(new SimWorld(), { x: 0.5, z: 3.5, drive: route(round) });
    assert.equal(message, '');
    const to = Math.atan2(body.player.pos.x - body.friend.pos.x, body.friend.pos.z - body.player.pos.z) * 180 / Math.PI;
    assert.ok(Math.abs(((to - body.yaw + 540) % 360) - 180) < 50, 'they are out of view');
    const turning = body.trace.map(({ yaw }, i, all) => i > 0 && Math.abs(yaw - all[i - 1].yaw) > 0.2);
    assert.ok(turning.filter(on => !on).length > turning.length * 0.35, 'it stares');
});

test('it steps aside for somebody who walks at it', async () => {
    const { body, message } = await followed(new SimWorld(), { x: 0.5, z: 8.5, drive: route([30, [0, -12]]) });
    assert.equal(message, '');
    assert.equal(body.pushed, 0);
});

// their name tag is no reason to keep the head up when they come
for (const tag of [null, () => 'Friend']) test(`it is out of the way in time, also when both walk at each other${tag ? ', with a name tag' : ''}`, async () => {
    // From further away than it keeps, so that it sets out towards them, and at once, when it has not seen the ground beside its feet.
    // What they do is seen late, as in the game. Who runs at it from less than 8 blocks as it begins, or from 4 later, still touches
    // it: that is over in a second.
    const wrong = [];
    const ways = [6.5, 7.5, 9.5].flatMap(z => [1, 4, 8, 12, 16].map(begins => [['forward'], z, begins]));
    for (const [keys, z, begins] of [...ways, [['forward', 'sprint'], 9.5, 1], [['forward', 'sprint'], 9.5, 4]]) {
        const { body, gaps } = await followed(new SimWorld(), { x: 0.5, z, late: 4, tag, drive: route([begins, [0, -8]], keys) }, { after: 20 });
        if (body.pushed) wrong.push(`${keys.at(-1)} from ${z} after ${begins}: ${Math.min(...gaps).toFixed(2)}`);
    }
    assert.deepEqual(wrong, []);
});

for (const tag of [null, () => 'Friend']) test(`in a passage one wide it backs off for them${tag ? ', with a name tag' : ''}`, async () => {
    const world = new SimWorld();
    for (const x of [-1, 1]) world.fill(x, 64, -14, x, 66, 14, 'stone');
    const { body } = await followed(world, { x: 0.5, z: 9.5, tag, drive: route([40, [0, 0]]) }, { after: 40 });
    assert.ok(body.pushed <= 2, `${body.pushed} ticks in each other`);
});

for (const tag of [null, () => 'Friend']) test(`it does not get into the way of somebody who comes through a passage${tag ? ', with a name tag' : ''}`, async () => {
    // It may not have seen the ground behind it. Or it has, steps round the end of the wall, and does not see them from there.
    const wrong = [];
    for (const knows of ['little', 'some', 'all']) for (const begins of [1, 6, 12, 20]) for (const end of [0, 1]) for (const smooth of [false, true]) {
        const world = new SimWorld();
        for (const x of [-1, 1]) world.fill(x, 64, end, x, 66, 12, 'stone');
        let from = Infinity;
        const walks = route([begins, [0, -6]]);
        const body = new SimCompany(world, { friend: { x: 0.5, z: 9.5, late: 4, smooth, tag, drive: (friend, tick) => { if (tick > from) walks(friend); } } });
        body.on_tick = () => { if (body.friend.arrived) body.ctx.interrupted = true; };
        await runOn(body, async (ctx, params) => {
            if (knows === 'all') {
                const types = [], cells = [];
                for (let x = -5; x <= 5; x++) for (let y = 62; y <= 67; y++) for (let z = -9; z <= 14; z++) cells.push(types.push(world.kind(x, y, z).seen) - 1, x, y, z);
                body.memory.learn({ world: 'sim', dimension: 'overworld', types, cells });
            }
            if (knows === 'some') for (const yaw of [120, 240, 0]) {
                await ctx.body.aimAlong(yaw, 30);
                for (let i = 0; i < 20; i++) await ctx.nextState();
            }
            from = body.ticks;
            await follow(ctx, params);
        }, { target: FRIEND });
        if (body.pushed > 2) wrong.push(`knows ${knows}, after ${begins}, wall from ${end}${smooth ? ', smoothed' : ''}: ${body.pushed} ticks in each other`);
    }
    assert.deepEqual(wrong, []);
});

test('it does not wait long for somebody who came nearer and is gone', async () => {
    for (const keys of [['forward'], ['forward', 'sneak']]) {
        const gone = 12;
        const body = new SimCompany(new SimWorld(), { friend: { x: 0.5, z: 9.8, late: 3, smooth: true, drive: (friend, tick) => {
            Object.assign(friend, { yaw: 180, keys });
            if (tick > gone) Object.assign(friend.player.pos, { y: 400 });
        } } });
        let went = null; // when it began to look for them
        body.on_tick = () => { if (body.ticks > gone + 25 && (body.keys.includes('forward') || Math.abs(body.state.yaw) > 60)) went ??= body.ticks; };
        await runOn(body, follow, { target: FRIEND });
        assert.ok(went && went - gone < 80, `${keys.at(-1)}: it went to look ${went - gone} states after`);
    }
});

for (const tag of [null, () => 'Friend']) test(`behind somebody who walks it goes at their pace, without standing still in between${tag ? ', with a name tag' : ''}`, async () => {
    for (const to of [[0.5, 200], [-60, 150]]) {
        let stops = 0, moved = true;
        const { gap } = await followed(new SimWorld(), { x: 0.5, z: 4.5, late: 3, smooth: true, tag, drive: (friend, tick) => {
            Object.assign(friend, { yaw: Math.atan2(0.5 - to[0], to[1] - 4.5) * 180 / Math.PI, keys: ['forward'], arrived: tick > 400 });
        } }, { after: 1, each: ({ ticks, player }) => {
            const moves = Math.hypot(player.vel.x, player.vel.z) > 0.02;
            if (ticks > 60 && moved && !moves) stops++;
            moved = moves;
        } });
        assert.equal(stops, 0);
        assert.ok(gap < 7, `${gap.toFixed(1)} off`);
    }
});

test('it turns after somebody who went by while it did not see them', async () => {
    for (const from of [3, 4, 5.5]) {
        const states = 14;
        let hidden = null, most = 0;
        const body = new SimCompany(new SimWorld(), { friend: { x: 0.5, z: 4.5, late: 3, smooth: true, drive: route([10, [0, 18], [0, -20]]) } });
        const seen = body._entities.bind(body);
        body._entities = () => {
            const comes = Math.cos(body.friend.yaw * Math.PI / 180) < 0 && flat(body.friend.pos, body.player.pos) < from;
            if (comes) hidden ??= body.ticks;
            return hidden !== null && body.ticks - hidden < states ? [] : seen();
        };
        let after = 0;
        body.on_tick = () => {
            if (!body.friend || !body.ctx) return;
            most = Math.max(most, flat(body.friend.pos, body.player.pos));
            if (body.friend.arrived && ++after > 40) body.ctx.interrupted = true;
        };
        const { message } = await runOn(body, follow, { target: FRIEND });
        assert.equal(message, '');
        assert.ok(hidden !== null && most < 14, `unseen for ${states} states from ${from} blocks: ${most.toFixed(1)} behind`);
    }
});

test('it goes on behind somebody who walks in bends', async () => {
    let stops = 0, states = 0;
    for (const radius of [4, 6, 9, 12]) {
        let still = 0;
        await followed(new SimWorld(), { x: 0.5, z: 4.5, late: 3, smooth: true, drive: (friend, tick) => {
            Object.assign(friend, { yaw: -tick * 0.216 / radius * 180 / Math.PI, keys: ['forward'], arrived: tick > 500 });
        } }, { after: 1, each: ({ ticks, player }) => {
            if (ticks <= 60) return;
            states++;
            still = Math.hypot(player.vel.x, player.vel.z) > 0.02 ? 0 : still + 1;
            if (still === 5) stops++;
        } });
    }
    const a_minute = stops / states * 1200;
    assert.ok(a_minute < 6, `${a_minute.toFixed(1)} stops a minute`);
});

test('behind somebody who sneaks it sneaks too, and does not tap the key', async () => {
    let presses = 0, stands = 0, states = 0, down = true;
    await followed(new SimWorld(), { x: 0.5, z: 4.5, late: 3, smooth: true, drive: (friend, tick) => {
        Object.assign(friend, { yaw: 0, keys: ['forward', 'sneak'], arrived: tick > 500 });
    } }, { after: 1, each: ({ ticks, keys, player }) => {
        if (ticks <= 100) return;
        states++;
        if (keys.length && !down) presses++;
        down = keys.length > 0;
        if (Math.hypot(player.vel.x, player.vel.z) < 0.02) stands++;
    } });
    assert.ok(presses / states * 1200 < 20 && stands < states / 4, `${presses} presses in ${states} states, and it stands in ${stands}`);
});

/** Counts how far it turned to one side within three seconds, and gives how often that was a full circle, or nearly. */
function circles() {
    const seen = { count: 0, last: null, turns: [], pause: 0 };
    seen.each = ({ state: { yaw } }) => {
        seen.turns.push(seen.last === null ? 0 : yaw - seen.last);
        seen.last = yaw;
        if (seen.turns.length > 60) seen.turns.shift();
        if (seen.pause-- > 0 || Math.abs(seen.turns.reduce((sum, turn) => sum + turn, 0)) < 250) return;
        seen.count++;
        seen.pause = 60;
    };
    return seen;
}

test('it goes to the corner behind which they went, and does not turn all round first', async () => {
    let turned = 0, runs = 0;
    for (const corner of [1, 3, 5]) for (const z of [7, 9]) for (const [behind, along] of [[2, 3], [3, 5], [2.5, 6.5]]) {
        const world = new SimWorld();
        world.fill(-20, 64, z, corner, 67, z, 'stone');
        const seen = circles();
        const { message } = await followed(world, { x: 0.5, z: 4.5, late: 3, smooth: true,
            drive: route([15, [corner + 1.2, z - 1.5], [corner + 1.2, z + behind], [corner + 1.2 - along, z + behind]]) }, { after: 120, each: seen.each });
        assert.equal(message, '');
        turned += seen.count;
        runs++;
    }
    assert.ok(turned <= runs / 3, `${turned} full circles in ${runs} runs`);
});

test('who is gone in the open is looked for with one turn', async () => {
    for (const stands of [0, 40]) {
        const seen = circles();
        const { message } = await followed(new SimWorld(), { x: 0.5, z: 4.5, late: 3, smooth: true, drive: (friend, tick) => {
            Object.assign(friend, { yaw: 0, keys: tick < 60 ? ['forward'] : [] });
            if (tick > 60 + stands) Object.assign(friend.player.pos, { y: 400 });
        } }, { each: seen.each });
        assert.match(message, /You lost Friend/);
        assert.equal(seen.count, 1);
    }
});

test('it holds no key while it rests, also when its own way ended round a corner', async () => {
    const wrong = [];
    for (const behind of [11, 11.5, 12]) for (const along of [4, 4.5, 5]) for (const x of [3, 3.1]) {
        const world = new SimWorld();
        world.fill(-20, 64, 9, 2, 67, 9, 'stone');
        let since = 0, held = 0, most = 0;
        const { body } = await followed(world, { x: 0.5, z: 4.5, late: 3, smooth: true,
            drive: route([20, [x, 7], [x, behind], [x - along, behind]]) }, { after: 120, each: ({ friend, keys, player }) => {
            const { x: fx, y, z } = friend.player.pos;
            since = Math.hypot(player.pos.x - fx, player.pos.y - y, player.pos.z - z) < 3.4 ? since + 1 : 0;
            held = since && keys.length ? held + 1 : 0;
            most = Math.max(most, held);
        } });
        if (body.pushed || most > 20) wrong.push(`${behind} behind, ${along} along, ${x}: keys held for ${most} states, touched ${body.pushed}`);
    }
    assert.deepEqual(wrong, []);
});

/** A creature that the body sees where it is: call it in every tick. */
const shows = (body, creature) => {
    if (body.ticks % 4 === 0 && (body.ticks < 8 || body._seen(creature.x, creature.y, creature.z, creature.height)))
        body.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: [{ ...creature }] });
};

for (const tag of [null, () => 'Friend']) test(`it goes round a creature that they went round${tag ? ', with a name tag' : ''}`, async () => {
    const wrong = [];
    for (const z of [10, 12, 14]) for (const side of [-2, 2]) for (const keys of [['forward'], ['forward', 'sprint']]) {
        const cow = { id: 500, type: 'cow', x: 0.5, y: 64, z: z + 0.5, height: 1.4 };
        let inside = 0;
        await followed(new SimWorld(), { x: 0.5, z: 4.5, late: 3, smooth: true, tag, drive: route([[0, z - 4], [side, z], [0, z + 4], [0, z + 16]], keys) }, { after: 20, each: (body) => {
            shows(body, cow);
            if (Math.abs(body.player.pos.x - cow.x) < 0.7 && Math.abs(body.player.pos.z - cow.z) < 0.7) inside++;
        } });
        if (inside) wrong.push(`${keys.at(-1)}, at ${z}, by ${side}: ${inside} states`);
    }
    assert.deepEqual(wrong, []);
});

for (const tag of [null, () => 'Friend']) test(`it is not in the way of somebody who turns round${tag ? ', with a name tag' : ''}`, async () => {
    const wrong = [];
    for (const [x, z] of [[0, 22], [0, 27], [10, 20]]) for (const wait of [0, 30]) for (const keys of [['forward'], ['forward', 'sprint']]) {
        const { body } = await followed(new SimWorld(), { x: 0.5, z: 4.5, late: 3, smooth: true, tag, drive: route([[x, z], wait, [-x, -12]], keys) }, { after: 10 });
        if (body.pushed) wrong.push(`${keys.at(-1)} to ${x}, ${z}, stands ${wait}: ${body.pushed} states`);
    }
    assert.deepEqual(wrong, []);
});

test('it follows round corners and over a gap by its own way', async () => {
    const world = new SimWorld();
    world.fill(-20, 64, 10, 3, 67, 10, 'stone');
    const corner = await followed(world, { x: 0.5, z: 4.5, drive: route([20, [6, 8], [6, 14], [-10, 16]]) });
    assert.equal(corner.message, '');
    assert.ok(corner.gap < 5.5, `${corner.gap.toFixed(1)} off`);

    const gap = new SimWorld(() => 55);
    gap.fill(-1, 63, -3, 1, 63, 9, 'stone');
    gap.fill(-1, 63, 12, 1, 63, 30, 'stone');
    let lowest = 64;
    const over = await followed(gap, { x: 0.5, z: 4.5, drive: route([20, [0, 8], [0, 13, ['sprint', 'gap']], [0, 26]]) },
        { each: body => { lowest = Math.min(lowest, body.player.pos.y); } });
    assert.ok(over.body.friend.pos.y > 63.9, 'the friend fell in, so this shows nothing');
    assert.equal(over.message, '');
    assert.ok(lowest > 63.9 && over.gap < 5.5, `fell to ${lowest}, ${over.gap.toFixed(1)} off`);
});

test('it looks round the corner behind which they went', async () => {
    // seen last beside the end of a wall, and off along the back of it
    for (const route_behind of [[[4, 7], [4, 10], [-5, 11]], [[4, 7], [4, 9], [-7, 9]], [[5, 6], [5, 12], [-6, 13]]]) {
        const world = new SimWorld();
        for (let x = -8; x <= 3; x++) for (let y = 64; y < 68; y++) world.set(x, y, 8, 'stone');
        const { gap, message } = await followed(world, { x: 0.5, z: 4.5, drive: route([20, ...route_behind]) }, { after: 160 });
        assert.equal(message, '', JSON.stringify(route_behind));
        assert.ok(gap < 6, `${gap.toFixed(1)} off`);
    }
});

test('it goes on round the corner also when it sees the ground there only late, or caught but a glimpse of them', async () => {
    const world = new SimWorld();
    for (let x = -8; x <= 3; x++) for (let y = 64; y < 68; y++) world.set(x, y, 8, 'stone');
    const body = new SimCompany(world, { friend: { x: 0.5, z: 4.5, drive: route([20, [4, 7], [4, 10], [-5, 11]]) } });
    const get = body.memory.get.bind(body.memory);
    let there = 0, done = 0;
    body.memory.get = (x, y, z) => z > 8 && there < 30 ? undefined : get(x, y, z);
    body.on_tick = () => {
        if (!body.ctx) return;
        if (flat(body.player.pos, { x: 4.5, z: 7.5 }) < 1.5) there++;
        if (body.friend.arrived && ++done > 200) body.ctx.interrupted = true;
    };
    const { message } = await runOn(body, follow, { target: FRIEND });
    assert.equal(message, '');
    assert.ok(flat(body.friend.pos, body.player.pos) < 6);

    const seen = (z) => ({ id: 7, player: 'Friend', x: 0.5, y: 64, z, height: 1.8 });
    let now = seen(4);
    const track = new Track({ memory: { get: () => undefined, entity: () => now, entities: [] } }, { entity: now, seen: true, name: 'Friend' });
    for (let i = 0; i < 40; i++) {
        if (i < 20 && i % 4 === 0 || i === 32) now = seen(4 + i * 0.2);
        track.update();
    }
    assert.ok(track.moving && track.velocity.z > 0.1, JSON.stringify(track.velocity));
});

test('who is gone is lost, with where they were last', async () => {
    const world = new SimWorld();
    world.fill(-30, 64, 12, 30, 68, 12, 'stone');
    world.set(4, 64, 12, 'air');
    world.set(4, 65, 12, 'air');
    const go = route([10, [4, 10], [4, 14]]);
    const drive = (friend, tick, body) => {
        go(friend, tick);
        if (friend.pos.z > 13.5) friend.player.pos.y = 300; // to another world
        friend.arrived = false;
        void body;
    };
    const { failed, message, body } = await followed(world, { x: 0.5, z: 4.5, drive });
    assert.ok(failed);
    const [, x, , z] = message.match(/^You lost Friend\. You saw them last at \((-?\d+), (-?\d+), (-?\d+)\)/) ?? [];
    assert.ok(Math.abs(x - 4) <= 1 && Math.abs(z - 12) <= 2, message);
    assert.match(message, /going south/);
    assert.ok(flat(body.player.pos, { x: 4.5, z: 12.5 }) < 6);
});

test('it waits below somebody it cannot get to', async () => {
    const world = new SimWorld();
    world.fill(-1, 64, 12, 1, 70, 14, 'stone');
    const { message, body } = await followed(world, { x: 0.5, y: 71, z: 12.5, drive: route([400]) }, { after: 10 });
    assert.match(message, /^You cannot get nearer to Friend than \d+ blocks/);
    assert.equal(message.split('\n').length, 1);
    assert.ok(body.trace.slice(-60).every(({ moved }) => moved < 0.01) || body.trace.length > 300);
});

test('it goes on for the time it was asked for', async () => {
    const body = new SimCompany(new SimWorld(), { friend: { x: 0.5, z: 5.5 } });
    const { failed, message } = await runOn(body, follow, { target: FRIEND, seconds: 1 });
    assert.ok(!failed);
    assert.match(message, /You followed Friend for 1 seconds/);
});

test('stay does not move, and moveAway gets away', async () => {
    const quiet = await runOn(new SimCompany(new SimWorld()), stay, { seconds: 1 });
    assert.match(quiet.message, /You stayed for 1 seconds/);
    for (const distance of [3, 12, 40]) {
        const { failed, message, body } = await runOn(new SimCompany(new SimWorld()), moveAway, { distance });
        assert.ok(!failed, message);
        assert.ok(flat(body.player.pos, { x: 0.5, z: 0.5 }) >= distance - 0.1 && flat(body.player.pos, { x: 0.5, z: 0.5 }) < distance + 2.5, message);
    }
});

test('moveAway finds the way out, does not go over an edge, and tells when there is none', async () => {
    const dead_end = new SimWorld();
    dead_end.fill(-3, 64, 3, 3, 67, 3, 'stone');
    for (const x of [-3, 3]) dead_end.fill(x, 64, -4, x, 67, 3, 'stone');
    const out = await runOn(new SimCompany(dead_end), moveAway, { distance: 10 });
    assert.ok(!out.failed, out.message);

    const island = new SimWorld(() => 40);
    island.fill(-3, 63, -3, 3, 63, 3, 'stone');
    const stuck = await runOn(new SimCompany(island), moveAway, { distance: 20 });
    assert.ok(stuck.failed && /could not get 20 blocks away/.test(stuck.message), stuck.message);
    assert.ok(stuck.body.player.pos.y > 63.9, 'it fell off');
});

test('moveAway does not walk into who stands there, and finds the gap between them', async () => {
    const seen = async (ctx, params) => {
        for (let i = 0; i < 6; i++) await ctx.nextState();
        await moveAway(ctx, params);
    };
    for (const z of [2.5, 3.5, 5.5, 7.5]) for (const distance of [5, 8, 20]) {
        const body = new SimCompany(new SimWorld(), { friend: { x: 0.5, z } });
        let least = Infinity;
        body.on_tick = () => { least = Math.min(least, flat(body.player.pos, body.friend.pos)); };
        const { failed, message } = await runOn(body, seen, { distance });
        assert.ok(!failed, message);
        assert.ok(least > Math.min(z - 0.5, 3) - 0.6, `${least.toFixed(1)} from somebody at ${z}, going ${distance}`);
    }
    const ring = Array.from({ length: 6 }, (_, i) => ({ id: 200 + i, type: 'zombie', enemy: true, x: 0.5 + 5 * Math.sin(i / 3 * Math.PI), y: 64, z: 0.5 + 5 * Math.cos(i / 3 * Math.PI), height: 1.95 }));
    const body = new SimCompany(new SimWorld());
    body.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: ring });
    let least = Infinity;
    body.on_tick = () => { least = Math.min(least, ...ring.map(one => flat(body.player.pos, one))); };
    await runOn(body, seen, { distance: 12 });
    assert.ok(least > 1.8, `${least.toFixed(1)} from one of the ring`);
});

test('moveAway turns its back on a creeper before that goes off', async () => {
    const wrong = [];
    for (const from of [3, 5, 7]) for (const distance of [5, 10, 20]) {
        const body = new SimCompany(new SimWorld());
        const creeper = { id: 300, type: 'creeper', enemy: true, x: 0.5, y: 64, z: 0.5 + from, height: 1.7 };
        let fuse = 0, blast = Infinity; // how far off it goes off. That reaches 6 blocks
        body.on_tick = () => {
            const off = flat(creeper, body.player.pos);
            fuse = Math.max(0, off < 3 || fuse && off < 7 ? fuse + 1 : fuse - 1);
            if (fuse === 30) blast = Math.min(blast, off);
            if (off > 1 && !fuse) for (const axis of ['x', 'z']) creeper[axis] += (body.player.pos[axis] - creeper[axis]) / off * 0.13;
            if (body.ticks % 4 === 0) body.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: [{ ...creeper }] });
        };
        const { failed, message } = await runOn(body, async (ctx, params) => {
            for (let i = 0; i < 5; i++) await ctx.nextState();
            await moveAway(ctx, params);
        }, { distance });
        if (failed || blast < 6.2) wrong.push(`${from} off, going ${distance}: it went off ${blast.toFixed(1)} blocks away. ${message}`);
    }
    assert.deepEqual(wrong, []);
});

/** moveAway with something hostile that comes, and then some states of standing there. */
/** Gets away from a creature that comes after it. First it looks at what is behind it, if told to. */
function flees(world, creature, distance, each, { looks_back = false } = {}) {
    const body = new SimCompany(world);
    body.on_tick = () => {
        const off = flat(creature, body.player.pos);
        if (each(body, off) !== 'stands' && off > 1) for (const axis of ['x', 'z']) creature[axis] += (body.player.pos[axis] - creature[axis]) / off * 0.12;
        shows(body, creature);
    };
    return runOn(body, async (ctx) => {
        for (const yaw of looks_back ? [180, 0] : []) {
            await body.aimAlong(yaw, 15);
            for (let i = 0; i < 25; i++) await ctx.nextState();
        }
        for (let i = 0; i < 5; i++) await ctx.nextState();
        await moveAway(ctx, { distance });
        body.went = true;
        for (let i = 0; i < 80; i++) await ctx.nextState();
    }, {});
}

test('moveAway does not go towards a creeper that is still some way off', async () => {
    const wrong = [];
    for (const from of [9, 11, 13, 15]) for (const x of [0.5, 2.5]) for (const distance of [10, 15, 20]) {
        let fuse = 0, blast = Infinity;
        await flees(new SimWorld(), { id: 300, type: 'creeper', enemy: true, x, y: 64, z: 0.5 + from, height: 1.7 }, distance, (_, off) => {
            fuse = Math.max(0, off < 3 || fuse && off < 7 ? fuse + 1 : fuse - 1);
            if (fuse === 30) blast = Math.min(blast, off);
            return fuse ? 'stands' : null;
        });
        if (blast < 4) wrong.push(`${from} off, going ${distance}: it went off ${blast.toFixed(1)} blocks away`);
    }
    assert.deepEqual(wrong, []);
});

test('moveAway does not stay at an edge with a zombie at its back', async () => {
    const wrong = [];
    for (const behind of [2, 3, 6]) for (const deep of [5, 23]) for (const distance of [6, 10, 20]) {
        let at_edge = 0;
        const { failed, message, body } = await flees(new SimWorld((x, z) => z < -behind ? 63 - deep : 63), { id: 300, type: 'zombie', enemy: true, x: 0.5, y: 64, z: 5.5, height: 1.9 }, distance, ({ player }, off) => {
            if (player.pos.z < 0.8 - behind && off < 1.6 && flat(player.pos, { x: 0.5, z: 0.5 }) < distance) at_edge++;
        });
        if (failed || at_edge > 5 || body.player.pos.y < 63.9) wrong.push(`${behind} behind, ${deep} deep, going ${distance}: ${at_edge} states. ${message}`);
    }
    assert.deepEqual(wrong, []);
});

test('moveAway does not take to the water with a zombie at its back', async () => {
    const wrong = [];
    for (const behind of [3, 5, 8]) for (const off of [4, 8]) for (const distance of [6, 10, 15]) for (const seen of [false, true]) {
        const world = new SimWorld();
        world.fill(-45, 60, -45, 45, 63, -behind - 1, 'water');
        let blows = 0, wet = 0, last = -20, took = 0;
        const { failed, message } = await flees(world, { id: 300, type: 'zombie', enemy: true, x: 0.5, y: 64, z: 0.5 + off, height: 1.9 }, distance, (now, away) => {
            if (now.went) return null;
            took++;
            if (away < 1.6 && now.ticks - last >= 20) [blows, last] = [blows + 1, now.ticks];
            if (now.state.in_water) wet++;
            return took < 5 || seen && took < 60 ? 'stands' : null;
        }, { looks_back: seen });
        if (failed || blows > 2 || wet || took > 300) wrong.push(`${behind} behind, ${off} off, going ${distance}, ${seen ? '' : 'not '}seen: ${blows} blows, ${wet} states in it, ${took} in all. ${message}`);
    }
    assert.deepEqual(wrong, []);
});

test('moveAway goes over water only when it gets out on the other side', async () => {
    const wrong = [];
    // {far: how much higher the other bank is, low: how much lower the water}
    const river = (wide, { far = 0, low = 0, lava = false } = {}) => (world, near) => {
        world.fill(-45, 60, near - wide + 1, 45, 63 - low, near, 'water');
        if (low) world.fill(-45, 64 - low, near - wide + 1, 45, 63, near, 'air');
        if (far) world.fill(-45, 64, -45, 45, 63 + far, near - wide, 'stone');
        if (lava) world.fill(-45, 62, -45, 45, 63, near - wide - 1, 'lava');
    };
    const rivers = { 'a level one': [river(3), 60], 'a higher bank': [river(3, { far: 1 }), 20], 'both banks high': [river(3, { low: 1 }), 20], 'lava behind': [river(3, { lava: true }), 20] };
    for (const [name, [build, most_wet]] of Object.entries(rivers)) for (const near of [-3, -5]) for (const off of [6, 8]) for (const distance of [6, 10]) {
        const world = new SimWorld();
        build(world, near);
        let wet = 0, took = 0, burns = false;
        const { failed, message } = await flees(world, { id: 300, type: 'zombie', enemy: true, x: 0.5, y: 64, z: 0.5 + off, height: 1.9 }, distance, ({ went, state, player }) => {
            if (went) return;
            took++;
            if (state.in_water) wet++;
            burns ||= player.isInLava;
        });
        if (failed || burns || wet > most_wet || took > 200) wrong.push(`${name}, ${-near} behind, ${off} off, going ${distance}: ${wet} states in water, ${took} in all${burns ? ', in lava' : ''}. ${message}`);
    }
    assert.deepEqual(wrong, []);
});

test('moveAway goes over ditches and through a brook', async () => {
    const wrong = [];
    const channels = (every, shift) => (world) => { for (let z = -40 + shift; z < 40; z += every) if (z) world.fill(-45, 63, z, 45, 63, z, 'water'); };
    const grounds = { 'every 4': channels(4, 1), 'every 5': channels(5, 2), 'every 9': channels(9, 3), brook: (world) => world.fill(-45, 63, -1, 45, 63, 1, 'water'),
        farmland: (world) => { world.fill(-45, 63, -45, 45, 63, 45, 'farmland'); channels(9, 3)(world); } };
    for (const [name, build] of Object.entries(grounds)) for (const off of [4, 7]) for (const distance of [6, 10, 15]) for (const from of [0, 130]) {
        const world = new SimWorld();
        build(world);
        let blows = 0, last = -20, took = 0;
        const [x, z] = [Math.sin(from * Math.PI / 180), Math.cos(from * Math.PI / 180)].map(way => 0.5 + way * off);
        const { failed, message } = await flees(world, { id: 300, type: 'zombie', enemy: true, x, y: 64, z, height: 1.9 }, distance, (now, away) => {
            if (now.went) return;
            took++;
            if (away < 1.6 && now.ticks - last >= 20) [blows, last] = [blows + 1, now.ticks];
        });
        // this zombie is as fast in the water as on land, and one so near gets some blows in
        if (failed || took > 200 || off > 4 && blows > 2) wrong.push(`${name}, ${off} off at ${from}, going ${distance}: ${blows} blows, ${took} states. ${message}`);
    }
    assert.deepEqual(wrong, []);
});

test('a throw is worked out as the game does it', () => {
    const world = new SimWorld();
    const get = (x, y, z) => world.kind(x, y, z).seen;
    const state = { x: 0.5, y: 64, z: 0.5, eye: 65.62 };
    const level = landing({ get }, state, 0, 0);
    assert.ok(level.z > 2.7 && level.z < 4.3 && Math.abs(level.y - 64) < 0.05, JSON.stringify(level));
    world.set(0, 65, 2, 'glass');
    assert.ok(landing({ get }, state, 0, 0).z < 2, 'it went through glass');
    assert.equal(landing({ get: () => undefined }, state, 0, 0), null);
    assert.equal(planToss({ get }, state, { x: 0.5, y: 64, z: 9.5, height: 1.8 }), null);
});

const BREAD = [{ slot: 3, name: 'bread', count: 10 }, { slot: 12, name: 'stick', count: 20 }];

test('givePlayer throws exactly what was asked to their feet, and does not take it back', async () => {
    let seed = 7;
    const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
    for (const friend of [{ x: 0.5, z: 9.5 }, { x: 0.5, z: 1.6 }, { x: -7.5, z: -6.5 }, { x: 0.5, z: 12.5, drive: route([30, [8, 16]]) }]) {
        const body = new SimCompany(new SimWorld(), { friend, items: BREAD, random });
        const { failed, message } = await runOn(body, givePlayer, { player_name: 'Friend', items: { bread: 7, stick: 20 } });
        assert.ok(!failed, message);
        assert.deepEqual(body.friend.got, { bread: 7, stick: 20 }, message);
        assert.deepEqual([body.has('bread'), body.has('stick'), body.took_back], [3, 0, undefined]);
        assert.match(message, /You threw 7 bread, 20 stick to Friend\. They are gone from the ground/);
        assert.equal(body.pushed, 0);
    }
});

test('givePlayer throws up onto a step so that chance does not drop it in front of that', async () => {
    const short = [];
    for (const [low, high] of [[0.15, 0.85], [0.85, 0.15]]) for (const x of [-6, -2, 0.5, 2.5, 5]) {
        let i = 0;
        const random = () => [0.5, 0, low, high][i++ % 4]; // every throw comes out 0.07 lower, or higher
        const world = new SimWorld();
        world.fill(1, 64, 5, 5, 64, 9, 'stone');
        world.fill(1, 65, 6, 5, 65, 9, 'stone');
        const body = new SimCompany(world, { x, friend: { x: 2.5, y: 66, z: 6.5 }, items: BREAD, random });
        const { message } = await runOn(body, givePlayer, { player_name: 'Friend', items: { bread: 3 } });
        if (body.friend.got.bread !== 3) short.push(`from ${x}: ${message}`);
    }
    assert.deepEqual(short, []);
});

test('givePlayer tells what still lies there, and what it does not have', async () => {
    const friend = { x: 0.5, z: 6.5, drive: (who) => { who.takes_nothing = true; } };
    const body = new SimCompany(new SimWorld(), { friend, items: BREAD });
    const { failed, message } = await runOn(body, givePlayer, { player_name: 'friend', items: { bread: 50, diamond: 1 } });
    assert.ok(failed);
    assert.match(message, /You have no diamond to give/);
    assert.match(message, /You threw 10 bread to Friend\. They lie at .* are not picked up yet/);
    assert.match(message, /all the bread you had, of the 50/);
});

test('givePlayer throws nothing at a pane of glass', async () => {
    const world = new SimWorld();
    world.fill(-12, 64, 4, 12, 67, 4, 'glass');
    world.fill(-12, 64, 5, -12, 67, 12, 'glass');
    world.fill(12, 64, 5, 12, 67, 12, 'glass');
    world.fill(-12, 64, 12, 12, 67, 12, 'glass');
    const body = new SimCompany(world, { friend: { x: 0.5, z: 6.5 }, items: BREAD });
    const { failed, message } = await runOn(body, givePlayer, { player_name: 'Friend', items: { bread: 5 } });
    assert.ok(failed, message);
    assert.equal(body.has('bread'), 10);
    assert.match(message, /You gave Friend nothing, and still have it all/);
});

test('givePlayer gives what was asked, also when it picks up the same on the way', async () => {
    for (const more of [1, 4, 10]) {
        const body = new SimCompany(new SimWorld(), { friend: { x: 0.5, z: 12.5 }, items: BREAD });
        body.lying.push({ id: 5, item: 'bread', count: more, x: 0.5, y: 64, z: 4.5, age: 100, speed: [0, 0, 0] });
        const { failed, message } = await runOn(body, givePlayer, { player_name: 'Friend', items: { bread: 5 } });
        assert.ok(!failed, message);
        assert.deepEqual([body.friend.got.bread, body.has('bread')], [5, 5 + more], message);
        assert.match(message, new RegExp(`You threw 5 bread to Friend.* You have ${5 + more} bread left`));
    }
});

test('givePlayer gives what was asked, also when the same comes in while it throws', async () => {
    for (const [asked, more, after] of [[5, 3, 0], [5, 3, 3], [5, 3, 8], [5, 3, 13], [2, 3, 8], [10, 3, 8]]) {
        const body = new SimCompany(new SimWorld(), { friend: { x: 0.5, z: 3.5 }, items: BREAD });
        let open = 0;
        body.on_tick = () => { if (body.open && open++ === after) body._gain('bread', more); };
        const { failed, message } = await runOn(body, givePlayer, { player_name: 'Friend', items: { bread: asked } });
        assert.ok(!failed, message);
        assert.deepEqual([body.friend.got.bread, body.has('bread')], [asked, 10 - asked + more], `${asked} asked, ${after} ticks after: ${message}`);
        assert.match(message, new RegExp(`You threw ${asked} bread to Friend.* 3 bread came into your inventory. You have ${10 - asked + more} bread left`));
    }
});

test('a throw counts also when as many are picked up in the same moment', async () => {
    const thrown = new Thrown();
    const work = { carried: { name: 'bread', count: 5 }, has: 5, count() { return this.has; }, press() {
        Object.assign(this, { carried: null, has: 10 });
        return Promise.resolve();
    } };
    await thrown.press(work);
    assert.equal(thrown.of('bread'), 5);
});

test('a throw that the owner cut short in the middle of the press is counted', async () => {
    const thrown = new Thrown();
    const work = { carried: { name: 'bread', count: 5 }, count: () => 5, press: () => Promise.reject(new Error('The owner has control.')) };
    await assert.rejects(thrown.press(work));
    thrown.settle({ bread: 5 });
    assert.equal(thrown.of('bread'), 5, 'it went out');
    await assert.rejects(thrown.press(work));
    thrown.settle({ bread: 10 });
    assert.equal(thrown.of('bread'), 5, 'it came back from the cursor');
});

test('givePlayer tells what it gave when the owner takes over, and does not give it again after that', async () => {
    const given = (body) => (body.friend.got.bread ?? 0) + body.lying.reduce((sum, { count }) => sum + count, 0);
    for (const states of [1, 5, 20, 45, 70]) {
        const body = new SimCompany(new SimWorld(), { friend: { x: 0.5, z: 5.5 }, items: BREAD });
        const seen = new Proxy(body, { get: (of, name) => name === 'player' ? 'Me' : typeof of[name] === 'function' ? of[name].bind(of) : of[name] });
        const runner = new TaskRunner(seen, { givePlayer: { run: givePlayer } });
        let since = 0, stopped = 0;
        body.on_tick = () => {
            if (runner.stopped && ++stopped === 3) body.closeScreen(); // the server puts back what was on the cursor a little later
            if (body.has_control && !runner.stopped && given(body) && ++since === states) {
                body.has_control = false;
                body.emit('control', { bot: false, reason: 'input' });
            }
        };
        const cut = await runner.run('givePlayer', { player_name: 'Friend', items: { bread: 5 } });
        assert.equal(cut.status, 'interrupted');
        assert.match(cut.message, /You threw 5 bread to Friend before it ended\. That was all of it/, `${states} states after`);
        body.on_tick = null;
        const again = await runner.resume();
        assert.equal(again.status, 'done');
        assert.match(again.message, /already/);
        assert.deepEqual([given(body), body.has('bread')], [5, 5]);
        body.stop();
    }
});

for (const tag of [null, () => 'Friend']) test(`givePlayer soon gives up on somebody it cannot get to, and says why${tag ? ', with a name tag' : ''}`, async () => {
    const pen = (world) => { for (const [x1, z1, x2, z2] of [[-4, 8, 4, 8], [-4, 16, 4, 16], [-4, 8, -4, 16], [4, 8, 4, 16]]) world.fill(x1, 64, z1, x2, 64, z2, 'oak_fence'); };
    for (const [build, y] of [[pen, 64], [world => world.fill(0, 64, 12, 0, 68, 12, 'stone'), 69]]) {
        const world = new SimWorld();
        build(world);
        const body = new SimCompany(world, { friend: { tag, x: 0.5, y, z: 12.5 }, items: BREAD });
        let far = 0;
        body.on_tick = () => { if (body.ctx) far = Math.max(far, flat(body.player.pos, body.friend.pos)); };
        const { failed, message } = await runOn(body, givePlayer, { player_name: 'Friend', items: { bread: 5 } });
        assert.ok(failed);
        assert.match(message, /You gave Friend nothing, and still have it all: there is no place from which you can throw/);
        // travel() looks for a way for 20 blocks from up to 12 off, and by its processor time, so not the same way each time
        assert.ok(body.ticks < 700 && far < 33, `${body.ticks} states, ${far.toFixed(0)} blocks away`);
    }
});

for (const tag of [null, () => 'Friend']) test(`givePlayer throws over a fence or up a ledge from where it can, and does not look for a way in${tag ? ', with a name tag' : ''}`, async () => {
    const pen = (world) => { for (const [x1, z1, x2, z2] of [[-3, 8, 3, 8], [-3, 14, 3, 14], [-3, 8, -3, 14], [3, 8, 3, 14]]) world.fill(x1, 64, z1, x2, 64, z2, 'oak_fence'); };
    const ledge = (world) => world.fill(-9, 64, 8, 9, 65, 16, 'stone');
    const fars = []; // in front of the ledge a step decides whether it can throw or goes round once more, so there the mean counts
    for (const [build, y, z] of [[pen, 64, 9.5], [pen, 64, 10.5], [ledge, 66, 9.2]]) for (const x of build === ledge ? [-6, -4, -2, 0.5, 2.5, 5] : [0.5, -4]) {
        const world = new SimWorld();
        build(world);
        const body = new SimCompany(world, { x, friend: { tag, x: 0.5, y, z, late: 3 }, items: BREAD });
        let far = 0;
        body.on_tick = () => { far = Math.max(far, flat(body.player.pos, body.friend.pos)); };
        const { message } = await runOn(body, givePlayer, { player_name: 'Friend', items: { bread: 5 } });
        if (build === ledge) fars.push(far);
        // two up it does not get there from everywhere, and falls down in front of the ledge or finds no place. Then it says so
        if (build === ledge && body.friend.got.bread !== 5) {
            assert.match(message, /They lie at|cannot see them|You gave Friend nothing/);
            continue;
        }
        assert.equal(body.friend.got.bread, 5, message);
        assert.ok(build === ledge || far < 18, `it went ${far.toFixed(0)} blocks away`);
    }
    const mean = fars.reduce((sum, far) => sum + far, 0) / fars.length;
    assert.ok(mean < 18, `it went ${mean.toFixed(0)} blocks away from the ledge on average`);
});

test('givePlayer sees where the items lie when they walk on without them', async () => {
    for (const after of [1, 20]) for (const x of [0, 6]) {
        let thrown = 0;
        const go = route([[x, 24]]);
        const drive = (friend, tick, body) => { if (body.lying.length && ++thrown > after || thrown > after) go(friend); };
        const body = new SimCompany(new SimWorld(), { friend: { x: 0.5, z: 5.5, drive }, items: BREAD });
        const { message } = await runOn(body, givePlayer, { player_name: 'Friend', items: { bread: 5 } });
        assert.match(message, body.friend.got.bread ? /most likely picked up/ : /You threw 5 bread to Friend\. They lie at .* not picked up yet/, `${after} ${x}`);
    }
});

test('givePlayer says that what it wears cannot be given', async () => {
    const asked = (items) => {
        const body = new SimCompany(new SimWorld(), { friend: { x: 0.5, z: 5.5 }, items: BREAD });
        const own = body.inventory.bind(body);
        const worn = [{ slot: 39, name: 'diamond_helmet', count: 1 }, { slot: 40, name: 'bread', count: 20 }];
        body.inventory = async () => { const { items: has, selected } = await own(); return { items: [...has, ...worn], selected }; };
        return runOn(body, givePlayer, { player_name: 'Friend', items });
    };
    const helmet = await asked({ diamond_helmet: 1 });
    assert.ok(helmet.failed);
    assert.match(helmet.message, /You wear the diamond_helmet or have it in your off hand/);
    const more = await asked({ bread: 15 });
    assert.ok(more.failed);
    assert.equal(more.body.friend.got.bread, 10);
    assert.match(more.message, /That was all the bread you had in your inventory, of the 15 asked for/);
});

test('a throw goes over a fence and not against it, and none where it could fall into lava', async () => {
    const plan = (world, to) => planToss({ get: (x, y, z) => world.kind(x, y, z).seen }, { x: 0.5, y: 64, z: 0.5, eye: 65.62 }, { x: 0.5, y: 64, height: 1.8, ...to });
    const world = new SimWorld();
    world.fill(-9, 64, 1, 9, 64, 1, 'oak_fence');
    for (const z of [2.9, 3.5, 4.5]) assert.ok(plan(world, { z }).pitch < -25, `${z}: ${plan(world, { z }).pitch}`);
    const body = new SimCompany(world, { friend: { x: 0.5, z: 3.5 }, items: BREAD });
    await runOn(body, givePlayer, { player_name: 'Friend', items: { bread: 5 } });
    assert.equal(body.friend.got.bread, 5);

    const rim = new SimWorld();
    rim.fill(-9, 63, 1, 9, 63, 2, 'lava');
    rim.fill(-9, 64, 3, 9, 64, 9, 'stone');
    const { pitch } = plan(rim, { y: 65, z: 3.4 }) ?? {};
    for (const chance of [-0.1, 0, 0.1]) {
        if (pitch !== undefined) assert.ok(!landing({ get: (x, y, z) => rim.kind(x, y, z).seen }, { x: 0.5, y: 64, z: 0.5, eye: 65.62 }, 0, pitch, chance).burns);
    }
});
