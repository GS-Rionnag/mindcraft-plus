import { test } from 'node:test';
import assert from 'node:assert/strict';
import { random } from '../../src/body/calm/luck.js';
import { check } from '../../src/body/works/check.js';
import { footFirst } from '../../src/body/works/gate.js';
import { STUFF, mayBreak, nameOf, objection } from '../../src/body/works/may_dig.js';
import { PRICES, diggingTicks } from '../../src/body/works/prices.js';
import { HAND, IRON, bestOf, made, plan } from './helpers/works_world.js';

// ---- small worlds, against a search that tries everything ----

const SMALL = [9, 14, 11];

function smallWorld(seed) {
    const chance = random(seed), heights = [], bumps = Array.from({ length: 3 }, () => [chance() * 9, chance() * 11, 1 + chance() * 3]);
    const from = 3 + Math.floor(chance() * 4), thick = 1 + Math.floor(chance() * 3), ridge = chance() < 0.6, of = chance() < 0.5 ? 'dirt' : 'stone';
    for (let x = 0; x < 9; x++) for (let z = 0; z < 11; z++) {
        let high = 4 + Math.round(bumps.reduce((sum, [bx, bz, up]) => sum + up * Math.max(0, 1 - Math.hypot(x - bx, z - bz) / 4), 0));
        if (ridge && z >= from && z < from + thick) high = 7 + Math.floor(chance() * 3);
        heights.push(high);
    }
    const odd = new Map();
    for (let i = 0; i < 4; i++) if (chance() < 0.3) {
        const x = Math.floor(chance() * 9), z = Math.floor(chance() * 11);
        odd.set(`${x},${heights[x * 11 + z] - (chance() < 0.5 ? 1 : 0)},${z}`, ['gravel', 'oak_log', 'poppy', 'lava', 'water', 'sand', 'oak_leaves'][Math.floor(chance() * 7)]);
    }
    return (x, y, z) => {
        const high = heights[x * 11 + z];
        return odd.get(`${x},${y},${z}`) ?? (y < high - 1 ? of : y === high - 1 ? 'grass_block' : 'air');
    };
}

/** Every job there is, by trying each pair of floors, with the blocks really taken out. */
function allJobs(blocks, floors, table) {
    const jobs = [], { stuffAt } = blocks;
    const free = (stuff) => stuff === STUFF.AIR || stuff === STUFF.PLANT;
    for (const a of floors) for (const b of floors) {
        const [ax, ay, az, bx, by, bz] = [a.x, a.y, a.z, b.x, b.y, b.z].map(Math.floor), far = Math.abs(ax - bx) + Math.abs(az - bz), up = by - ay;
        if (ax !== bx && az !== bz || far < 2 || a.y % 1 || b.y % 1 || !(up === 0 && far <= 4 || up === far && up <= 4)) continue;
        const cells = [], each = [];
        let wear = 0;
        for (let i = 1; i < far; i++) {
            const x = ax + Math.sign(bx - ax) * i, z = az + Math.sign(bz - az) * i, feet = ay + (up ? i : 0);
            const mine = Array.from({ length: up ? 3 : 2 }, (_, j) => [x, feet + j, z]).filter(cell => !free(stuffAt(...cell)));
            if (!mine.length && (i === 1 || i === far - 1)) cells.push(null);
            for (const cell of mine) {
                cells.push(cell);
                const price = table[nameOf(stuffAt(...cell))];
                each.push(price?.ticks ?? Infinity);
                wear += price?.wear ?? 0;
            }
            for (let y = feet + (up ? 3 : 2); mine.length && /gravel|sand$/.test(nameOf(stuffAt(x, y, z)) ?? ''); y++) each.push(table.gravel.ticks && table[nameOf(stuffAt(x, y, z))].ticks);
        }
        if (cells.includes(null) || !cells.every(cell => mayBreak(stuffAt(...cell))) || up && cells.length > 4) continue;
        const job = { kind: up ? 'cut' : 'open', stand: [ax, ay, az], exit: [bx, by, bz], cells };
        if (check(stuffAt, [job]) || objection(stuffAt, job)) continue;
        jobs.push({ a, b, price: far + (up * PRICES.climb + diggingTicks(each) + PRICES.standing + PRICES.habit + wear) * PRICES.pace });
    }
    return jobs;
}

test('on 200 small worlds no way with up to two jobs is quicker than the one it takes', () => {
    let dug = 0;
    for (let seed = 1; seed <= 200; seed++) {
        const blocks = made(SMALL, smallWorld(seed)), table = seed % 2 ? HAND : IRON, chance = random(seed + 999);
        const some = plan(blocks, null, { x: 4.5, y: 5, z: 9.5 }, table, { jobs: false }), floors = some.columns.flatMap(column => column.floors);
        const pick = (near) => floors.filter(({ z }) => near ? z < 3 : z > 8)[Math.floor(chance() * 9)];
        const start = pick(true), goal = pick(false);
        if (!start || !goal) continue;
        const toGoal = (to) => plan(blocks, null, { x: to.x, y: to.y, z: to.z }, table, { jobs: false });
        const cost = (way, from) => way.columns[Math.floor(from.z) * SMALL[0] + Math.floor(from.x)].floors.find(({ y }) => y === from.y)?.left ?? Infinity;
        const jobs = allJobs(blocks, floors, table), last = toGoal(goal), ways = new Map();
        const to = (floor) => ways.get(floor) ?? ways.set(floor, toGoal(floor)).get(floor);
        let exact = cost(last, start);
        for (const one of jobs) {
            const first = cost(to(one.a), start) + one.price;
            exact = Math.min(exact, first + cost(last, one.b));
            for (const two of jobs) exact = Math.min(exact, first + cost(to(two.a), one.b) + two.price + cost(last, two.b));
        }
        const way = plan(blocks, null, goal, table), found = cost(way, start);
        if (way.best(start)?.jobs.length) {
            dug++;
            assert.ok(footFirst(plan(blocks, start, goal, table, { idle: true }), start, goal).open, `world ${seed}: the gate would lose a job`);
        }
        if (exact === Infinity && found === Infinity) continue;
        // the search looks for straight lines only from floor to floor, so it can be a little over or under what is put together here
        assert.ok(Math.abs(found - exact) < 1.2, `world ${seed}: ${found} against ${exact}, ${jobs.length} jobs`);
    }
    assert.ok(dug > 20, `${dug} worlds with a job`);
});

test('on 300 worlds with houses, lava, water and gravel nothing forbidden is on a list', () => {
    let jobs = 0;
    for (let seed = 1; seed <= 300; seed++) {
        const chance = random(seed * 7), at = (size) => Math.floor(chance() * size), ridge = 9 + at(6), thick = 2 + at(2), odd = new Map(), heights = Array.from({ length: 30 }, () => 9 + at(3));
        for (let i = 0; i < 3 + at(8); i++) odd.set(`${at(30)},${6 + at(5)},${ridge - 1 + at(thick + 2)}`, ['oak_planks', 'lava', 'water', 'gravel', 'sand', 'torch', 'oak_log', 'wheat', 'cobblestone', 'glass'][at(10)]);
        const name = (x, y, z) => odd.get(`${x},${y},${z}`) ?? (y < 6 ? 'grass_block' : z >= ridge && z < ridge + thick && y < heights[x] ? y === heights[x] - 1 ? 'grass_block' : 'dirt' : 'air');
        const blocks = made([30, 16, 28], name), found = bestOf(blocks, { x: 15.5, y: 6, z: 4.5 }, { x: 15.5, y: 6, z: 23.5 }, IRON);
        if (!found?.jobs.length) continue;
        jobs++;
        assert.equal(check(blocks.stuffAt, found.jobs), null, `world ${seed}`);
        for (const { cells } of found.jobs) for (const [x, y, z] of cells) {
            assert.match(name(x, y, z), /^(dirt|gravel|sand|grass_block)$/);
            for (const [where, what] of odd) {
                const off = where.split(',').map(Number).map((v, i) => Math.abs(v - [x, y, z][i]));
                if (/planks|torch|cobble|glass/.test(what)) assert.ok(Math.max(...off) > 5, `world ${seed}: ${what} at ${where}`);
                if (/water|lava/.test(what)) assert.ok(off[0] + off[1] + off[2] > 1, `world ${seed}: ${what} at ${where}`);
            }
        }
    }
    assert.ok(jobs > 40, `${jobs} worlds with a job`);
});

test('thinking only towards the body finds the same as all of the ground, or nearly', () => {
    for (let seed = 1; seed <= 100; seed++) {
        const blocks = made(SMALL, smallWorld(seed)), way = plan(blocks, null, { x: 4.5, y: 5, z: 9.5, radius: 2 }, IRON);
        const start = way.columns.flatMap(column => column.floors).filter(({ z }) => z < 3)[seed % 7], all = start && way.best(start), { entries } = way;
        if (!all) continue;
        way.again(start);
        assert.ok(Math.abs(way.best(start).ticks - all.ticks) < 6 && way.best(start).jobs.length === all.jobs.length, `world ${seed}`);
        assert.ok(way.entries <= entries);
    }
});
