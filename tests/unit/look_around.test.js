import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readLimits } from '../../src/body/practice/limits.js';
import { TASKS } from '../../src/body/skills/index.js';
import { faceOpenSpace } from '../../src/body/skills/items.js';
import { search } from '../../src/body/skills/container.js';
import { find, glanceAt, settle } from '../../src/body/skills/look.js';
import { lookAround, restingPlace, wayRound } from '../../src/body/skills/look_around.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { gameClock } from './helpers/game_clock.js';
import { SimBody, SimWorld } from './helpers/sim_body.js';

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
/** Seconds of the game, which the simulation runs through in a moment. */
const secondsOf = (trace) => trace.length / 20;

/** Runs a skill in a simulated world, and gives what it returned and how the head went. */
async function look(t, skill, { world = new SimWorld(), start, prepare, stands = 0 } = {}) {
    const body = new SimBody(world, start);
    const setClock = gameClock(body); // ways are planned for some ms of each tick, and on a busy machine it stood waiting for them
    t.after(() => { setClock(); body.stop(); });
    prepare?.(body);
    for (let i = 0; i < stands; i++) await body.nextState();
    let result;
    const runner = new TaskRunner(body, { ...TASKS, look: { run: async ctx => { result = await skill(ctx); } } });
    const from = body.trace.length;
    const end = await runner.run('look');
    setClock();
    const trace = body.trace.slice(from);
    const steps = trace.slice(1).map((state, i) => state.yaw - trace[i].yaw);
    return { result, end, body, trace, steps, turned: steps.reduce((sum, step) => sum + Math.abs(step), 0) };
}

/** Ticks in which the head stood, between its first and its last movement. */
const stood = (steps) => steps.slice(steps.findIndex(step => Math.abs(step) > 1), steps.findLastIndex(step => Math.abs(step) > 1)).filter(step => Math.abs(step) < 0.2).length;

test('a thing behind is found in one movement that ends on it', async t => {
    for (const [x, z] of [[-9, -5], [8, -8], [0, -12], [-12, 1], [13, -2]]) {
        const world = new SimWorld();
        world.set(x, 64, z, 'gold_block');
        const { result, end, trace, steps, turned } = await look(t, ctx => find(ctx, { block_type: 'gold_block' }), { world });
        assert.equal(end.status, 'done');
        assert.deepEqual(result.block, [x, 64, z]);
        const off = wrap(Math.atan2(0.5 - x - 0.5, z + 0.5 - 0.5) * 180 / Math.PI - trace.at(-1).yaw);
        assert.ok(Math.abs(off) < 2, `${off} degrees off`);
        assert.ok(stood(steps) <= 1, `it stood on the way: ${steps.map(step => step.toFixed(1)).join(' ')}`); // the tick in which it turns back to what it ran past
        assert.ok(turned < 400, `turned ${turned}`);
    }
});

test('a search ends with the thing well on the screen and not under the crosshair, without turning back much', async t => {
    const ends = [];
    for (const [x, z] of [[-9, -5], [8, -8], [0, -12], [-12, 1], [13, -2], [6, -3]]) {
        for (const skill of [
            async ctx => { const found = await find(ctx, { block_type: 'chest' }, 64, true); await settle(ctx); return found; },
            async ctx => { const [found] = await search(ctx, ['chest']); await settle(ctx); return found; },
        ]) {
            const world = new SimWorld();
            world.set(x, 64, z, 'chest');
            const { result, trace, steps } = await look(t, skill, { world });
            assert.deepEqual(result.block, [x, 64, z]);
            const off = Math.abs(wrap(Math.atan2(-x, z) * 180 / Math.PI - trace.at(-1).yaw));
            assert.ok(off < 36, `${off} degrees off`);
            ends.push(off);
            assert.ok(stood(steps) <= 1);
            const way = Math.sign(steps.find(step => Math.abs(step) > 1));
            const back = steps.reduce((sum, step) => sum + Math.max(0, -step * way), 0);
            assert.ok(back < 8, `turned back ${back}`);
        }
    }
    // the head brakes early enough to stop near it, but not on it each time
    assert.ok(ends.filter(off => off > 3).length > ends.length / 2, `always in the middle: ${ends.map(off => off.toFixed(0)).join(' ')}`);
    assert.ok(new Set(ends.map(Math.round)).size > 3, 'always the same');
});

test('what is on the screen already is not turned to, and what is not only until it is', async t => {
    const seen = async (x, z, skill) => {
        const world = new SimWorld();
        world.set(x, 64, z, 'chest');
        return await look(t, skill, { world });
    };
    assert.equal((await seen(2, 9, ctx => search(ctx, ['chest']))).turned, 0);
    assert.equal((await seen(2, 9, ctx => glanceAt(ctx, { x: 2.5, y: 64.5, z: 9.5 }))).turned, 0);
    const { turned } = await seen(9, 0, ctx => glanceAt(ctx, { x: 9.5, y: 64.5, z: 0.5 }));
    assert.ok(turned > 54 && turned < 70, `turned ${turned}`); // it is 90 degrees off
    // asked to look at it, the crosshair goes onto it
    const exact = await seen(2, 9, ctx => find(ctx, { block_type: 'chest' }));
    assert.ok(Math.abs(exact.body.yaw - Math.atan2(-2, 9) * 180 / Math.PI) < 1);
});

test('looking down or up at a point works out where it is on the screen', () => {
    const from = { x: 0, eye: 0, z: 0, yaw: 0, pitch: 80, half_view: 51 };
    // almost under the feet, where the yaw means little
    assert.equal(restingPlace(from, { x: 0.3, y: -5, z: -0.2 }, () => 0.5), from);
    const up = restingPlace({ ...from, pitch: 0 }, { x: 0, y: 5, z: 2 }, () => 0.5);
    assert.ok(up.pitch < -45 && up.pitch > -60, `${up.pitch}`); // it is 68 up
    const behind = restingPlace({ ...from, pitch: 0 }, { x: 0.1, y: 0, z: -9 }, () => 0.5);
    assert.ok(Math.abs(behind.yaw) > 145 && Math.abs(behind.yaw) < 156, `${behind.yaw}`);
});

test('with nothing to find it goes round once, does not stop, and rests where it is', async t => {
    const { end, trace, steps, turned } = await look(t, ctx => find(ctx, { block_type: 'gold_block' }, 24));
    assert.equal(end.status, 'failed');
    assert.match(end.message, /looked all around/);
    assert.equal(stood(steps), 0);
    assert.ok(Math.abs(turned - 300) < 5, `turned ${turned}`);
    assert.ok(steps.every(step => step * Math.sign(steps[5]) >= -0.01), 'it turned back');
    assert.ok(secondsOf(trace) < 2.2, `${secondsOf(trace)} s`);
});

test('it says there is nothing far off only after a second look, which is slower and goes on the same way', async t => {
    const { end, steps, turned } = await look(t, ctx => find(ctx, { block_type: 'gold_block' }));
    assert.equal(end.status, 'failed');
    assert.ok(Math.abs(turned - 600) < 10, `turned ${turned}`);
    assert.ok(steps.every(step => step * Math.sign(steps[5]) >= -0.01), 'it turned back');
    const fastest = (list) => Math.max(...list.map(Math.abs));
    const between = steps.findIndex((step, i) => i > 20 && Math.abs(step) < 0.1);
    assert.ok(fastest(steps.slice(between)) < fastest(steps.slice(0, between)) * 0.6);
});

test('what is remembered is gone to at once, without looking around', async t => {
    const world = new SimWorld();
    world.set(-9, 64, -5, 'gold_block');
    const { result, body, turned } = await look(t, ctx => find(ctx, { block_type: 'gold_block' }), { world,
        prepare: body => {
            body.memory.learn({ world: 'sim', dimension: 'overworld', types: [{ name: 'gold_block', bottom: 0, top: 1 }], cells: [0, -9, 64, -5] });
            body.lookRound = () => assert.fail('it looked around');
        } });
    assert.deepEqual(result.block, [-9, 64, -5]);
    assert.ok(turned < 125, `turned ${turned}`);
    assert.ok(body.aimed);
});

test('for another chest than those known it turns only until it sees one', async t => {
    const world = new SimWorld();
    for (const [x, z] of [[-10, -4], [7, -6], [2, -5], [0, 4]]) world.set(x, 64, z, 'chest');
    const known = [{ block: [0, 64, 4] }];
    for (let i = 0; i < 3; i++) {
        const { result, trace, steps, turned } = await look(t, ctx => search(ctx, ['chest'], 32, known), { world });
        assert.ok(result.length && !result.some(({ block }) => known.some(other => other.block.join() === block.join())));
        assert.ok(stood(steps) <= 1);
        // which way round is by chance, and the long way to the one at (-10, -4) is 248 degrees
        const way = Math.sign(trace.at(-1).yaw);
        const least = Math.min(...result.map(({ point: { x, z } }) => (way * Math.atan2(0.5 - x, z - 0.5) * 180 / Math.PI + 360) % 360));
        assert.ok(turned < least + 20, `turned ${turned} to what was ${least} away`);
        known.push(...result);
        if (known.length === 4) break;
    }
});

/** How long the player has been standing there, in ticks. The mod does not tell again what it told in the last 160. */
const STANDS = [20, 100, 400];
const SLOW = { view_ticks: 20 };

test('all chests on the screen are seen at once, however long they have been there', async t => {
    const world = new SimWorld();
    for (const [x, z] of [[2, 6], [-1, 4], [7, 9]]) world.set(x, 64, z, 'chest');
    for (const stands of STANDS) {
        const all = await look(t, ctx => search(ctx, ['chest']), { world, stands, start: SLOW });
        assert.deepEqual(all.result.map(({ block }) => block.join()), ['-1,64,4', '2,64,6', '7,64,9'], `after ${stands} ticks`);
        assert.equal(all.turned, 0);
        // the first was not enough
        const others = await look(t, ctx => search(ctx, ['chest'], 32, [{ block: [-1, 64, 4] }]), { world, stands, start: SLOW });
        assert.deepEqual(others.result.map(({ block }) => block.join()), ['2,64,6', '7,64,9'], `after ${stands} ticks`);
        assert.equal(others.turned, 0);
    }
});

test('the nearest tree on the screen is taken, however long it has been there', async t => {
    for (const stands of STANDS) {
        for (let seed = 1; seed <= 2; seed++) {
            const world = new SimWorld();
            for (let i = 1; i <= 30; i++) {
                const at = (n) => Math.floor((Math.sin(seed * 97 + i * n) * 43758.5453 % 1) * 22);
                const [x, z] = [at(12.9898), at(78.233)];
                if (z > 3) world.fill(x, 64, z, x, 67, z, 'oak_log');
            }
            const { result, body, turned } = await look(t, ctx => find(ctx, { block_type: 'oak_log' }, 64, true), { world, stands, start: SLOW });
            const away = ([x, y, z]) => Math.hypot(x, y + 0.5 - 65.62, z);
            const nearest = Math.min(...[...world.blocks.keys()].map(at => at.split(',').map(Number)).filter(at => body._seesBlock(at)).map(away));
            assert.equal(turned, 0);
            assert.ok(away(result.block) < nearest + 0.01, `after ${stands} ticks it took one ${away(result.block)} away, and there is one at ${nearest}`);
        }
    }
});

test('it looks a second time only for what stays in its place, and where one can see far', async t => {
    const room = new SimWorld();
    room.fill(-6, 63, -6, 6, 68, 6, 'stone');
    room.fill(-5, 64, -5, 5, 67, 5, 'air');
    const closed = await look(t, ctx => find(ctx, { block_type: 'gold_block' }), { world: room });
    assert.equal(closed.end.status, 'failed');
    assert.ok(Math.abs(closed.turned - 300) < 10, `turned ${closed.turned}`);
    const creature = await look(t, ctx => find(ctx, { entity_type: 'cow' }));
    assert.equal(creature.end.status, 'failed');
    assert.ok(Math.abs(creature.turned - 300) < 10, `turned ${creature.turned}`);
});

test('to throw something away it turns to an opening in the walls around it', async t => {
    const world = new SimWorld();
    for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) if (Math.max(Math.abs(x), Math.abs(z)) === 2) world.fill(x, 64, z, x, 66, z, 'stone');
    for (let x = -1; x <= 1; x++) world.fill(x, 64, -2, x, 66, -2, 'air'); // behind it, 60 degrees wide
    for (let i = 0; i < 6; i++) {
        const { end, body, steps } = await look(t, faceOpenSpace, { world });
        assert.equal(end.status, 'done');
        assert.equal(body.state.target, null);
        assert.ok(stood(steps) <= 1);
    }
});

/** How far the head came back, after it went the other way. */
const cameBack = (steps) => {
    const way = Math.sign(steps.find(step => Math.abs(step) > 1) ?? 0);
    return steps.reduce((sum, step) => sum + Math.max(0, -step * way), 0);
};

const PLACES = {
    'a long wall': world => world.fill(-9, 64, 2, 9, 67, 2, 'stone'),
    'a chest-sized block': world => world.fill(0, 64, 2, 0, 65, 2, 'stone'),
    'a trunk': world => world.fill(0, 64, 2, 0, 69, 2, 'oak_log'),
    'the corner of a room': world => { world.fill(-9, 64, 2, 2, 67, 2, 'stone'); world.fill(2, 64, -9, 2, 67, 2, 'stone'); },
    'the end of a tunnel': world => { world.fill(-6, 64, -20, 6, 68, 6, 'stone'); world.fill(0, 64, -20, 0, 65, 1, 'air'); },
    'the end of a tunnel 3 wide': world => { world.fill(-6, 64, -20, 6, 68, 6, 'stone'); world.fill(-1, 64, -20, 1, 66, 1, 'air'); },
};
for (const [name, build] of Object.entries(PLACES)) {
    test(`to throw something away it finds the free way at ${name}, and does not run past it and back`, async t => {
        for (const yaw of [0, 0, 5, -5, 20, -20]) {
            const world = new SimWorld();
            build(world);
            const { end, body, steps } = await look(t, faceOpenSpace, { world, start: { yaw } });
            assert.equal(end.status, 'done');
            assert.equal(body.state.target, null, `it looks at something, along ${wrap(body.yaw)}`);
            // out of a tunnel there is one way only, and the head has gone by when a person reacts
            const most = name === 'the end of a tunnel' ? 45 : name.includes('tunnel') ? 30 : 12;
            assert.ok(cameBack(steps) < most, `it came back ${cameBack(steps).toFixed(0)}: ${steps.map(step => step.toFixed(0)).join(' ')}`);
        }
    });
}

test('it does not throw at a cow that stands in front', async t => {
    const cow = { id: 7, type: 'cow', x: 0.5, y: 64, z: 2.5, height: 1.4 };
    const { body } = await look(t, async ctx => {
        for (let i = 0; i < 20; i++) await ctx.nextState();
        const { nextState } = ctx;
        const aside = (yaw) => Math.abs(wrap(yaw)) > 25;
        ctx.nextState = async () => { const state = await nextState.call(ctx); return aside(state.yaw) ? state : { ...state, target: { entity: 7 } }; };
        await faceOpenSpace(ctx);
    }, { prepare: body => body.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: [cow] }) });
    assert.ok(Math.abs(wrap(body.yaw)) > 25 && Math.abs(wrap(body.yaw)) < 90, `${body.yaw}`);
});

test('the head brakes before the eyes know what it is, and what is found is told while it still comes to rest', async t => {
    const world = new SimWorld();
    world.set(-3, 64, -9, 'chest');
    let braked = null, knew = null;
    const { result, trace } = await look(t, async ctx => {
        const [found] = await search(ctx, ['chest']);
        knew = ctx.body.trace.length;
        await settle(ctx);
        return found;
    }, { world, prepare: body => {
        const { aimAlong } = body;
        body.aimAlong = (...how) => { braked ??= body.trace.length; assert.ok(how[2].ahead > 0 && how[2].most > how[2].ahead - 1); return aimAlong.apply(body, how); };
    } });
    assert.deepEqual(result.block, [-3, 64, -9]);
    assert.ok(knew - braked >= 2 && knew - braked <= 6, `${knew - braked} states`);
    assert.ok(trace.length > 0);
});

test('a creature that is gone before it is clear what it is does not end the turn', async t => {
    const cow = { id: 7, type: 'cow', x: -9.5, y: 64, z: 0.5, height: 1.4 };
    let gone = false;
    const { result, steps, turned } = await look(t, async ctx => {
        return await find(ctx, { entity_type: 'cow' }, 24, true);
    }, { prepare: body => {
        body.creatures = [cow];
        const { aimAlong } = body;
        // it is hit just as the head brakes for it
        body.aimAlong = (...how) => { gone = true; body.creatures = []; return aimAlong.apply(body, how); };
    } });
    if (!gone) return assert.fail('it never braked');
    assert.equal(result, null);
    assert.ok(turned > 285 && turned < 345, `turned ${turned}`);
    assert.ok(stood(steps) <= 1);
});

test('where the eyes are is told only when the owner wants to see it', async t => {
    for (const shows of [false, true]) {
        const world = new SimWorld();
        world.set(-9, 64, -5, 'chest');
        const shown = [];
        await look(t, ctx => search(ctx, ['chest']), { world, prepare: body => { body.shows_gaze = shows; body.showGaze = gaze => shown.push(gaze.doing); } });
        assert.equal(shown.length > 0, shows);
        if (shows) assert.deepEqual([...new Set(shown)], [0, 1, 2]);
    }
});

test('in a boat, where the head turns only so far, it looks to one side and then to the other', async t => {
    const boat = body => {
        const turn = body._turn.bind(body);
        body._turn = () => { turn(); body.yaw = Math.min(Math.max(body.yaw, -105), 105); };
    };
    const nothing = await look(t, ctx => find(ctx, { block_type: 'gold_block' }, 24), { prepare: boat });
    assert.match(nothing.end.message, /looked all around/);
    assert.ok(secondsOf(nothing.trace) < 5, `${secondsOf(nothing.trace)} s`);
    for (const x of [-9, 9]) {
        const world = new SimWorld();
        world.set(x, 64, -3, 'gold_block');
        const { result } = await look(t, ctx => find(ctx, { block_type: 'gold_block' }, 24, true), { world, prepare: boat });
        assert.deepEqual(result?.block, [x, 64, -3]);
    }
});

test('when the game hung and makes up for its ticks at once, the head goes on the same way', async t => {
    const { end, turned, steps } = await look(t, ctx => find(ctx, { block_type: 'gold_block' }, 24), { prepare: body => {
        const [turn, clock] = [body._turn.bind(body), Date.now]; // look() sets the real clock again
        let lost = 0, ticks = 0;
        Date.now = () => clock() - lost;
        body._turn = () => {
            if (++ticks > 10 && ticks <= 22) lost += 50; // twelve ticks in no time, and no picture
            else turn();
        };
    } });
    assert.match(end.message, /looked all around/);
    assert.ok(turned > 290, `turned only ${turned}`);
    assert.ok(steps.every(step => step >= -0.5) || steps.every(step => step <= 0.5), 'it turned back');
});

test('the owner stops it in the middle, at any moment', async t => {
    for (let ticks = 1; ticks < 30; ticks += 3) {
        const body = new SimBody(new SimWorld());
        t.after(() => body.stop());
        const runner = new TaskRunner(body, TASKS);
        let sent = 0;
        const round = body.lookRound.bind(body);
        body.lookRound = how => { sent = body.trace.length; return round(how); };
        const run = runner.run('lookAt', { target: { block_type: 'gold_block' } });
        body.on_tick = () => {
            if (!sent || body.trace.length < sent + ticks || !body.has_control) return;
            body.releaseControl();
            body.emit('control', { bot: false, reason: 'input' });
        };
        const { status } = await run;
        assert.equal(status, 'interrupted');
        const { yaw } = body;
        const act = (name) => { body[name] = () => assert.fail(`${name} after the stop`); };
        ['aimAt', 'aimAlong', 'lookRound'].forEach(act);
        await new Promise(resolve => { setTimeout(resolve, 300); });
        assert.equal(body.yaw, yaw);
    }
});

test('it begins with the side where such a thing was, then with the side not seen, else with either', () => {
    const state = { x: 0.5, y: 64, z: 0.5, eye: 65.62, yaw: 0 };
    const nothing = { get: () => undefined };
    assert.equal(wayRound(nothing, state, { x: -20, z: -3 }, () => 0.9), 1);
    assert.equal(wayRound(nothing, state, { x: 20, z: -3 }, () => 0.1), -1);
    assert.equal(wayRound(nothing, state, undefined, () => 0.1), 1);
    assert.equal(wayRound(nothing, state, undefined, () => 0.9), -1);
    // facing south, west is to the right
    assert.equal(wayRound({ get: x => x < 0 ? { name: 'air' } : undefined }, state, undefined, () => 0.1), -1);
    assert.equal(wayRound({ get: x => x > 0 ? { name: 'air' } : undefined }, state, undefined, () => 0.9), 1);
});

test('looking ends with an error, and no more views, when the skill that looks fails', async t => {
    let views = 0;
    const { end } = await look(t, ctx => {
        const { view } = ctx.body;
        ctx.body.view = (range) => { views++; return view.call(ctx.body, range); };
        return lookAround(ctx, { height: [0, 0], notice: () => { throw new Error('no good'); } });
    });
    assert.equal(end.message, 'no good');
    const now = views;
    await new Promise(resolve => { setTimeout(resolve, 50); });
    assert.ok(views <= now + 1);
});

test('the numbers of the person are read anew, and what is wrong with them is said', t => {
    const folder = mkdtempSync(path.join(tmpdir(), 'limits-'));
    t.after(() => rmSync(folder, { recursive: true }));
    const file = path.join(folder, 'limits.json');
    const { person } = readLimits();
    const write = (change) => writeFileSync(file, JSON.stringify({ person: { ...person, ...change } }));
    write({ look_speed: 100 });
    assert.equal(readLimits(file).person.look_speed, 100);
    write({ look_speed: 'fast' });
    assert.throws(() => readLimits(file), /"look_speed" of "person" has to be a number from 30 to 1000/);
    write({ look_sped: 100 });
    assert.throws(() => readLimits(file), /"look_sped", which means nothing/);
});
