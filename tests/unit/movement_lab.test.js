import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN, tryPlanner } from '../../lab/movement/corners.js';
import { FLOOR, build } from '../../lab/movement/courses.js';
import { learn, random } from '../../lab/movement/learn.js';
import { GENTLE, LIMITS, PERSON } from '../../lab/movement/limits.js';
import { clearAhead } from '../../lab/movement/hop.js';
import { look, rates, sway } from '../../lab/movement/look.js';
import { planIt } from '../../lab/movement/natural.js';
import { handsOf } from '../../lab/movement/person.js';
import { CalmPlanner, EASY } from '../../src/body/calm/calm_planner.js';
import { downCost } from '../../src/body/calm/ground_way.js';
import { Blocks, FULL, ICE, KEYS, Player, UNKNOWN } from '../../lab/movement/physics.js';
import { Fingers, Unsteady, UnsteadyMouse, Wrist } from '../../lab/movement/tape.js';
import { Terrain, tunnel } from '../../lab/movement/terrain.js';
import { Way } from '../../lab/movement/way.js';

const RUN = KEYS.forward | KEYS.sprint;

/** Runs down a long corridor. */
function run(ceiling, keys, ticks = 200) {
    const blocks = new Blocks(3, 14, 400);
    blocks.fill(0, 0, 0, 2, 0, 399, FULL);
    if (ceiling) blocks.fill(0, 1 + ceiling, 0, 2, 1 + ceiling, 399, FULL);
    const player = new Player(blocks, { x: 1.5, y: 1, z: 1 }), jumps = [];
    let highest = 0, speed = 0;
    for (let t = 0; t < ticks; t++) {
        const { z } = player;
        player.tick(keys(t));
        speed = player.z - z;
        highest = Math.max(highest, player.y - 1);
        if (player.jumped) jumps.push(t);
    }
    return { speed, highest, jumps };
}

test('the simulator sprints and jumps by the known numbers of the game', () => {
    assert.ok(Math.abs(run(0, () => RUN).speed * 20 - 5.612) < 0.001);
    assert.ok(Math.abs(run(0, () => KEYS.forward).speed * 20 - 4.317) < 0.001);
    assert.ok(Math.abs(run(0, t => t === 0 ? KEYS.jump : 0).highest - 1.2522) < 0.0001);
});

test('under a low ceiling a jump key that stays down waits ten ticks, and one that is let go does not', () => {
    assert.equal(run(2, () => RUN | KEYS.jump).jumps[1], 10);
    assert.equal(run(2, t => t % 3 < 2 ? RUN | KEYS.jump : RUN).jumps[1], 3);
});

test('on ice one slides on, and jumping keeps its speed', () => {
    const far = (kind, keys) => {
        const blocks = new Blocks(3, 14, 400);
        blocks.fill(0, 0, 0, 2, 0, 399, kind);
        const player = new Player(blocks, { x: 1.5, y: 1, z: 1 });
        for (let t = 0; t < 100; t++) player.tick(keys(t));
        return player.z;
    };
    const stop = (t) => t < 60 ? RUN : 0;
    assert.ok(far(ICE, stop) - far(ICE, t => t < 60 ? RUN : KEYS.back) > 3);
    assert.ok(far(ICE, () => RUN | KEYS.jump) > 1.15 * far(FULL, () => RUN | KEYS.jump));
});

test('no wish makes the hands do more than hands can', () => {
    const chance = random(5), fingers = new Fingers(), wrist = new Wrist(0);
    let before = 0, speed = 0;
    const since = {}, presses = [];
    for (let t = 0; t < 3000; t++) {
        const now = fingers.tick(Math.floor(chance() * 128));
        for (const bit of Object.values(KEYS)) {
            if ((now & bit) === (before & bit)) continue;
            if (before & bit) assert.ok(t - since[bit] >= LIMITS.min_press_ticks);
            else presses.push([t, bit]);
            since[bit] = t;
        }
        assert.ok(presses.filter(([at, bit]) => at > t - 20 && bit === KEYS.jump).length <= LIMITS.max_presses_per_second);
        assert.ok(presses.filter(([at]) => at > t - 20).length <= LIMITS.max_all_presses_per_second);
        before = now;
        const turned = wrist.tick((chance() - 0.5) * 400) * LIMITS.degrees_per_step;
        assert.ok(Math.abs(turned) <= LIMITS.max_turn_speed / 20 + LIMITS.degrees_per_step);
        assert.ok(Math.abs(turned - speed) <= LIMITS.max_turn_acceleration / 400 + 2 * LIMITS.degrees_per_step);
        speed = turned;
    }
});

test('the way through a zigzag goes round its corners', () => {
    const course = build('zigzag'), way = new Way(course), { x, z } = course.start;
    const straight = Math.hypot(course.goal.x1 - x, course.goal.z1 - z);
    assert.ok(way.left(course.start) > straight);
    assert.ok(way.left(course.start) < 5 * 6 + 2);
    assert.equal(course.blocks.get(Math.floor(x), FLOOR, Math.floor(z)), 0);
});

test('the learner is the same for the same seed and gets better with more tries', () => {
    const course = build('open_b');
    const [a, b, more] = [500, 500, 4000].map(tries => learn(course, { seed: 3, tries }).best.result.score);
    assert.equal(a, b);
    assert.ok(more < a);
});

test('the learner that plans on the way finds a low ceiling useful by itself', () => {
    const course = build('low_short'), way = new Way(course);
    let hits = 0;
    const settings = { ...PLAN, tries: 60 };
    const free = tryPlanner(course, way, { seed: 1, settings }, player => { hits += player.hit_ceiling; });
    const no_jump = tryPlanner(course, way, { seed: 1, settings, allowed: 127 & ~KEYS.jump });
    assert.ok(free.arrived && no_jump.arrived);
    assert.ok(hits >= 5, `${hits} bumps`);
    assert.ok(free.ticks < 0.8 * no_jump.ticks);
});

test('unsteady fingers miss their tick now and then, by one, and with other luck by others', () => {
    const wish = t => t % 6 < 2 ? KEYS.jump : 0;
    const downs = (seed) => {
        const hands = new Unsteady(random(seed)), at = [];
        for (let t = 0, before = 0; t < 6000; t++) {
            const now = hands.tick(wish(t));
            if (now && !before) at.push(t % 6 > 3 ? t % 6 - 6 : t % 6);
            before = now;
        }
        return at;
    };
    const off = downs(1), late = off.map(at => at - PERSON.later);
    const right = late.filter(ticks => ticks === 0).length / late.length;
    assert.ok(right > 0.55 && right < 0.75, `${right} on time`); // 25 ms is half a tick
    assert.ok(late.filter(ticks => Math.abs(ticks) > 1).length < 0.05 * late.length);
    assert.notDeepEqual(off, downs(2));
});

test('with the goal behind it the planner turns round and runs', () => {
    const course = build('behind_a'), way = new Way(course), { yaw } = course.start;
    let last;
    const run = tryPlanner(course, way, { seed: 1, settings: { ...PLAN, tries: 100 } }, player => { last = player; });
    const { start: { x, z }, goal } = course, to = Math.atan2(-((goal.x1 + goal.x2) / 2 - x), (goal.z1 + goal.z2) / 2 - z) * 180 / Math.PI;
    const wrap = (angle) => Math.abs(((angle + 180) % 360 + 360) % 360 - 180);
    assert.ok(run.arrived && wrap(yaw - to) > 120);
    assert.ok(wrap(last.yaw - to) < 60, `it looks ${wrap(last.yaw - to)} degrees past the goal`);
    assert.ok(run.ticks < way.left(course.start) / (4.317 / 20), `${run.ticks} ticks`); // no one that walks backwards is that fast
});

test('what the planner did not see stays unknown to it, neither air nor a ceiling', () => {
    const { terrain, walks: [one] } = tunnel({ seed: 4 });
    const { known, arrived } = planIt(terrain, one, { settings: { ...EASY, tries: 60 } });
    assert.ok(arrived);
    let unknown = 0;
    known.cells.forEach((kind, i) => {
        if (kind === UNKNOWN) unknown++;
        else assert.equal(kind, terrain.blocks.cells[i]);
    });
    assert.ok(unknown > known.cells.length / 2);
});

test('the planner does not jump against a ceiling that nobody has seen', () => {
    // the same tunnel twice: once the roof was seen, once nobody has looked up yet
    const types = [{ name: 'air' }, { name: 'stone', bottom: 0, top: 1 }], cells = new Uint16Array(3 * 8 * 60);
    for (let y = 0; y < 8; y++) if (y === 0 || y === 3) cells.fill(1, y * 180, (y + 1) * 180);
    const terrain = new Terrain({ x: 0, y: 0, z: 0, width: 3, height: 8, length: 60, types, cells });
    const known = terrain.blocks, unknown = terrain.unknown();
    for (let i = 0; i < 540; i++) unknown.cells[i] = known.cells[i];
    const bumps = (blocks) => {
        const mind = new CalmPlanner(blocks, { start: { x: 1.5, y: 1, z: 1.5, yaw: 0 }, goal: { x: 1.5, y: 1, z: 55.5 } }, { settings: { ...EASY, tries: 60 } });
        const me = new Player(blocks, { x: 1.5, y: 1, z: 1.5 });
        let hits = 0;
        for (let t = 0; t < 60; t++) {
            const { keys, mouse } = mind.act(t, { x: me.x, y: me.y, z: me.z, yaw: me.yaw });
            me.tick(keys, mouse * LIMITS.degrees_per_step);
            hits += me.hit_ceiling;
        }
        return hits;
    };
    assert.ok(bumps(known) >= 5);
    const blind = bumps(unknown);
    assert.ok(blind <= 1, `${blind} bumps`);
});

test('the look of a run counts shaking, bursts, presses and falls', () => {
    const at = (yaw, keys, y = 5, on_ground = true) => ({ yaw, keys, x: 0, z: 0, y, on_ground, pitch: 10 });
    const sum = look([at(359, 0), at(2, 1), at(0, 1 | 4), at(12, 1 | 4), at(12, 16, 9, false), at(12, 0)]);
    assert.equal(sum.degrees, 3 + 2 + 12);
    assert.equal(sum.reversals, 2);
    assert.equal(sum.bursts, 1); // 12 degrees in a tick are 240 a second
    assert.equal(sum.presses, 3);
    assert.equal(sum.diagonal, 2);
    assert.equal(sum.falls, 1);
    assert.equal(sum.nods, 0);
});

test('a view that sways on a straight line is seen, and one that turns once is not', () => {
    const of = (...yaws) => sway(yaws.map(yaw => ({ yaw })));
    assert.deepEqual(of(0, 3, 0, -3, 1), { back: 0, wide: 6 });
    assert.deepEqual(of(0, 10, 20, 20), { back: 0, wide: 20 });
    assert.deepEqual(of(0, 10, 0, 1, 12), { back: 2, wide: 12 });
});

test('the calm planner gets there too, and shakes far less', () => {
    const { terrain, walks: [one] } = tunnel({ seed: 4 });
    const free = Object.fromEntries(Object.keys(EASY.effort).map(name => [name, 0]));
    const [before, after] = [[{ ...EASY, effort: free, keep: 0, quiet: 0 }, LIMITS], [EASY, GENTLE]].map(([settings, view]) => planIt(terrain, one, { view, settings: { ...settings, tries: 100 } }));
    assert.ok(after.arrived);
    assert.ok(rates(after.look).reversals < rates(before.look).reversals / 3, `${rates(after.look).reversals} against ${rates(before.look).reversals}`);
    // it corrects with the feet, so the keys go down no less often, but the view moves far less
    assert.ok(after.look.degrees / after.look.blocks < before.look.degrees / before.look.blocks / 2);
    // it looks before it goes
    assert.ok(after.tape.keys.slice(0, LIMITS.reaction_ticks + EASY.first).every(keys => keys === 0));
});

test('an uneven mouse goes nearly as far as it was told, seldom exactly, and rests when it is told to', () => {
    const ways = [];
    for (let seed = 1; seed <= 200; seed++) {
        const mouse = new UnsteadyMouse(random(seed));
        let sum = 0;
        for (let t = 0; t < 20; t++) {
            const steps = mouse.tick(t < 8 ? 30 : 0);
            if (t > 9) assert.equal(steps, 0);
            sum += steps;
        }
        ways.push(sum);
    }
    const middle = ways.reduce((a, b) => a + b) / ways.length, spread = Math.sqrt(ways.reduce((sum, way) => sum + (way - middle) ** 2, 0) / ways.length);
    assert.ok(Math.abs(middle - 240) < 3, `${middle}`);
    assert.ok(spread > 5 && spread < 15, `${spread}`); // 10% of each of eight parts
});

test('a small turn is a slow one', () => {
    const fastest = (size) => {
        const wrist = new Wrist(0, GENTLE);
        let most = 0;
        for (let t = 0; t < 40; t++) most = Math.max(most, wrist.tick(size) * LIMITS.degrees_per_step * 20);
        assert.ok(Math.abs(wrist.yaw - size) < 0.2);
        return most;
    };
    // what recorded players reach: 82, 162 and 270 degrees a second for turns of 10, 22 and 45
    assert.ok(fastest(10) <= 95 && fastest(22) <= 170 && fastest(45) <= 285, `${fastest(10)} ${fastest(22)} ${fastest(45)}`);
});

/** A step down of two blocks in a corridor: beyond it the way is seen for so many blocks. */
function ledge(seen, deep = 2) {
    const blocks = new Blocks(5, 16, 60);
    blocks.cells.fill(UNKNOWN);
    for (let z = 0; z < 20 + seen; z++) for (let x = 0; x < 5; x++) for (let y = 0; y < 16; y++) blocks.set(x, y, z, x % 4 === 0 || y < (z < 20 ? 8 : 8 - deep) ? FULL : 0);
    const { way } = new CalmPlanner(blocks, { start: { x: 2.5, y: 8, z: 2.5, yaw: 0 }, goal: { x: 2.5, y: 8 - deep, z: 57.5 } });
    return way.left({ x: 2.5, y: 8, z: 18.5 }) - way.left({ x: 2.5, y: 8 - deep, z: 20.5 });
}

test('it goes down where it cannot come up again only for a good reason', () => {
    const [blind, seen, deep] = [ledge(2), ledge(30), ledge(30, 5)];
    assert.ok(blind > seen + 10, `${blind} against ${seen}`);
    assert.ok(deep > seen + 10, `${deep} against ${seen}`); // that is no way for it, and it has to look for another
    assert.equal(downCost(EASY, 1, 0), 0);
});

test('it goes straight at the goal over what it has not seen yet, but not at what is in the way', () => {
    const blocks = (change) => {
        const all = new Blocks(20, 12, 60);
        all.fill(0, 0, 0, 19, 3, 59, FULL);
        for (let z = 24; z < 50; z++) for (let x = 0; x < 20; x++) for (let y = 0; y < 12; y++) all.set(x, y, z, UNKNOWN);
        change?.(all);
        return all;
    };
    const straight = (all, z) => {
        const { way } = new CalmPlanner(all, { start: { x: 10.5, y: 4, z, yaw: 0 }, goal: { x: 6.5, y: 4, z: 55.5 } }), at = { x: 10.5, y: 4, z };
        return way.straight(at, way.floorUnder(at)) >= 0;
    };
    assert.ok(straight(blocks(), 4.5));
    assert.ok(!straight(blocks(), 20.5)); // it has to look first
    assert.ok(!straight(blocks(all => all.fill(0, 4, 12, 19, 6, 12, FULL)), 4.5)); // a wall
    assert.ok(!straight(blocks(all => all.fill(0, 0, 12, 19, 3, 15, 0)), 4.5)); // a hole
});

test('it reckons with slips in the ticks that it has not seen yet', () => {
    const blocks = new Blocks(5, 8, 60);
    blocks.fill(0, 0, 0, 4, 3, 59, FULL);
    const start = { x: 2.5, y: 4, z: 4.5, yaw: 0 }, mind = new CalmPlanner(blocks, { start, goal: { x: 2.5, y: 4, z: 55.5 } }, { ...handsOf('person', 'fast', 3) });
    const me = new Player(blocks, start);
    let state = { ...start, pitch: 0 }, inside = 0, all = 0;
    for (let t = 0; t < 60; t++) {
        const { keys, mouse } = mind.act(t, state);
        if (t > 20) {
            const where = Array.from({ length: 24 }, (_, luck) => mind._start(luck).player.z);
            const [low, high] = [Math.min(...where), Math.max(...where)];
            assert.ok(high - low < 1, `${high - low}`);
            all++;
            if (me.z > low - 0.02 && me.z < high + 0.02) inside++;
        }
        me.tick(keys, mouse * LIMITS.degrees_per_step);
        state = { x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: 0 };
    }
    assert.ok(inside > all * 0.8, `${inside} of ${all}`);
});

test('at an edge it lets go when nothing else it thought of is safe', () => {
    const blocks = new Blocks(5, 40, 40);
    for (let z = 0; z < 20; z++) for (let x = 0; x < 5; x++) for (let y = 0; y < 30; y++) blocks.set(x, y, z, FULL);
    const keeps = EASY.keeps, mind = new CalmPlanner(blocks, { start: { x: 2.5, y: 30, z: 19.3, yaw: 0 }, goal: { x: 2.5, y: 30, z: 37.5 } }, { settings: { ...EASY, tries: keeps, tries_near_holes: keeps } });
    for (const plan of mind.group) [plan.keys, plan.yaw] = [plan.keys.fill(RUN), plan.yaw.fill(0)];
    mind.act(0, { x: 2.5, y: 30, z: 19.3, yaw: 0, pitch: 0 });
    assert.ok(mind.next.keys.every(keys => keys === 0), String(mind.next.keys));
});

/** A floor with a ridge across it, of which its front, a niche and the back of the niche were seen, but not a corner in there. */
function ridge(change) {
    const all = new Blocks(40, 14, 40);
    all.cells.fill(UNKNOWN);
    all.fill(0, 0, 0, 39, 3, 19, FULL);
    all.fill(0, 4, 0, 39, 13, 19, 0);
    all.fill(0, 4, 20, 39, 7, 20, FULL); // its top was not seen
    all.fill(18, 4, 20, 20, 7, 21, 0);
    all.fill(18, 3, 20, 20, 3, 21, FULL);
    all.fill(16, 4, 22, 22, 7, 22, FULL);
    all.fill(20, 3, 21, 20, 7, 21, UNKNOWN);
    change?.(all);
    const start = { x: 20.5, y: 4, z: 5.5, yaw: 0 }, { way } = new CalmPlanner(all, { start, goal: { x: 20.5, y: 4, z: 37.5 } });
    return { way, straight: way.straight(start, way.floorUnder(start)) };
}

test('what is unseen in front of a wall is no way through', () => {
    const { way, straight } = ridge();
    assert.equal(straight, -1);
    assert.ok(way._shut({ x: 20.5, y: 4.5, z: 21.5 })); // the corner in the niche
    // what lies unseen behind its back, 17 blocks of seen floor before the ridge. Where the ridge was seen to end there may be a way
    const back = { x: 20.5, y: 4.5, z: 2.5 }, behind = (all) => all.fill(0, 3, 0, 39, 13, 2, UNKNOWN);
    assert.ok(ridge(behind).way._shut(back));
    assert.ok(!ridge(all => { behind(all); all.fill(17, 3, 20, 24, 3, 39, FULL); all.fill(17, 4, 20, 24, 13, 39, 0); }).way._shut(back));
    // the wall itself, of which nobody saw the top
    assert.equal(ridge(all => all.fill(0, 4, 20, 39, 7, 20, FULL)).straight, -1);
    // a trunk, which one goes round, and nothing at all
    const open = (all) => all.fill(0, 3, 20, 39, 13, 39, UNKNOWN), trunk = ridge(all => { open(all); all.fill(20, 4, 24, 20, 9, 24, FULL); });
    assert.ok(ridge(open).straight > 0);
    assert.ok(!trunk.way._shut({ x: 20.5, y: 4.5, z: 20.5 }));
    // one step up is no wall
    assert.ok(ridge(all => { open(all); all.fill(0, 4, 20, 39, 4, 20, FULL); }).straight > 0);
});

test('at a run it cannot stop on the last block before an edge, and knows it', () => {
    const blocks = new Blocks(5, 40, 40);
    blocks.cells.fill(UNKNOWN);
    for (let z = 0; z < 40; z++) for (let x = 0; x < 5; x++) for (let y = 0; y < 40; y++) if (z < 20 || y >= 30) blocks.set(x, y, z, y < 30 && z < 20 ? FULL : 0);
    const mind = new CalmPlanner(blocks, { start: { x: 2.5, y: 30, z: 2.5, yaw: 0 }, goal: { x: 2.5, y: 30, z: 37.5 } }), me = new Player(blocks, { x: 2.5, y: 30, z: 2.5 });
    while (me.z < 16) me.tick(RUN);
    assert.equal(mind._stop({ ...me }), 0);
    while (me.z < 19.9) me.tick(RUN);
    assert.ok(mind._stop({ ...me }) > 20);
    assert.equal(mind._stop({ ...me, vz: 0 }), 0);
});

test('what it says that the hands will do next is what they do when it has no time to think', () => {
    const { terrain, walks: [one] } = tunnel({ seed: 4 }), unsteady = new Unsteady(random(5)), mouse = new UnsteadyMouse(random(6));
    const mind = new CalmPlanner(terrain.blocks, one, { settings: { ...EASY, tries: 40 }, view: GENTLE, later: 1, unsteady, mouse }), me = new Player(terrain.blocks, one.start);
    const state = () => ({ x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: 0 }), go = ({ keys, mouse: steps }) => me.tick(keys, steps * LIMITS.degrees_per_step);
    for (let t = 0; t < 40;) {
        go(mind.act(t, state()));
        t++;
        const said = mind.ahead(5), did = [];
        for (let i = 0; i < 5; i++, t++) {
            const { keys, mouse: steps } = mind.skip(t, state());
            did.push({ keys, mouse: steps, down: 0 });
            go(did.at(-1));
        }
        assert.deepEqual(did, said);
    }
});

test('the walker jumps at a sprint only where it has seen that nothing is in the way', () => {
    const memory = (change) => ({ get(x, y, z) {
        const other = change(x, y, z);
        return other !== undefined ? other : { x, y, z, name: y < 64 ? 'stone' : 'air', ...y < 64 && { bottom: 0, top: 1 } };
    } });
    const from = { x: 0.5, y: 64, z: 0.5, yaw: 0 }, wall = { name: 'stone', bottom: 0, top: 1 };
    assert.ok(clearAhead(memory(() => undefined), from));
    assert.ok(!clearAhead(memory((x, y, z) => z === 3 && y === 64 ? wall : undefined), from));
    assert.ok(!clearAhead(memory((x, y, z) => z === 2 && y === 66 ? wall : undefined), from)); // a roof
    assert.ok(!clearAhead(memory((x, y, z) => z === 4 && y === 63 ? null : undefined), from)); // not seen
});

test('it goes at once where the way is plain, looks first where it has not seen it, and longer before a ledge it cannot get up again', () => {
    const stands = (change) => {
        const all = new Blocks(20, 14, 60);
        all.fill(0, 0, 0, 19, 5, 59, FULL);
        for (let x = 0; x < 20; x++) for (let y = 0; y < 14; y++) for (let z = 52; z < 60; z++) all.set(x, y, z, UNKNOWN);
        change?.(all);
        const planner = new CalmPlanner(all, { start: { x: 10.5, y: 6, z: 8.5, yaw: 0 }, goal: { x: 10.5, y: all.get(10, 5, 40) ? 6 : 3, z: 48.5 } });
        planner.first = 0; // as thinker.js says when something was seen before
        for (let t = 0; ; t++) if (planner.act(t, { x: 10.5, y: 6, z: 8.5, yaw: 0, pitch: 0 }).keys || t > 60) return t;
    };
    const unseen = stands(all => { for (let x = 0; x < 20; x++) for (let y = 0; y < 14; y++) for (let z = 13; z < 60; z++) all.set(x, y, z, UNKNOWN); });
    const plain = stands(), wall = stands(all => all.fill(3, 6, 20, 19, 9, 20, FULL)), ledge = stands(all => all.fill(0, 3, 11, 19, 5, 51, 0));
    assert.ok(plain <= 2 && wall <= 2, `${plain} ticks on open ground, ${wall} with a wall further on`);
    assert.ok(unseen >= 8 && unseen <= 11, `${unseen} ticks before what it has not seen`);
    assert.ok(ledge >= 13 && ledge <= 17, `${ledge} ticks before a ledge`);
});
