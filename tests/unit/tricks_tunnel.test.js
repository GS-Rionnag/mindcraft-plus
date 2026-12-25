import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Book } from '../../src/body/practice/book.js';
import { CORNER } from '../../src/body/skills/tunnel.js';
import { APART, bent, corner } from './helpers/corners.js';
import { SimWorld } from './helpers/sim_body.js';
import { GROUND, HANDS, chance, dig, go, presses } from './helpers/tunnel.js';

// How the walker runs along a low tunnel with the trick: the view down the tunnel, small drifts put right by the feet, one
// turn at a corner. The owner saw it slant into the wall in a film, and stop tapping there.

performance.now = () => 0; // the time a plan may take is no part of this

const book = (seed, mode = 'on') => new Book({ mode, limits: () => HANDS, random: chance(seed * 7 + 3) });
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const gaps = (taps) => taps.slice(1).map(({ from }, i) => from - taps[i].from);

test('along a straight low tunnel no tap is missed after the first, and the view stays', async () => {
    for (const width of [1, 2]) {
        for (let i = 0; i < 8; i++) {
            // from the middle and from both walls, which it touches at the start
            const x = 0.31 + (width - 0.62) * (i % 4) / 3;
            const { reason, trace } = await go(bent('S45', width), { book: book(i), start: { x, z: 0.5, yaw: i - 4, pitch: 10 } });
            const where = `${width} wide, from x ${x.toFixed(2)}`;
            assert.equal(reason, null, where);
            const taps = presses(trace).filter(({ from }) => trace[from].z < 40);
            // the hands need 3 ticks for a tap at the very least, are uneven, and are late now and then
            assert.ok(Math.max(...gaps(taps)) <= 7, `${where}: ${gaps(taps)}`);
            assert.ok(trace[taps[0].from].z < 10, `${where}: the first tap at ${trace[taps[0].from].z}`);
            // it sets out with the view a little to one side and has to see where it is. After three blocks that is over
            const running = trace.filter(({ z }) => z > 3.5 && z < 40).map(({ yaw }) => wrap(yaw));
            assert.ok(Math.max(...running) - Math.min(...running) <= 1, `${where}: the view between ${Math.min(...running)} and ${Math.max(...running)}`);
        }
    }
});

test('at a corner it soon taps again, and is much sooner through than without, also where it was not trained', async () => {
    const pauses = [], on = [], off = [];
    for (const tunnel of APART.slice(0, 8)) {
        for (const seed of [2001, 2002]) {
            const run = await corner(tunnel, CORNER, seed);
            assert.ok(run.arrived, `${tunnel} arrives`);
            pauses.push(run.longest);
            on.push(run.ticks);
            off.push((await corner(tunnel, null, seed, 'off')).ticks);
        }
    }
    const mean = (list) => list.reduce((sum, n) => sum + n, 0) / list.length;
    // from the last tap before a corner to the first one after it. It was 28 to 38 before it steered by the tunnel
    assert.ok(mean(pauses) <= 15 && Math.max(...pauses) <= 25, `ticks between two taps round a corner: ${pauses}`);
    assert.ok(mean(on) < mean(off) * 0.85, `${mean(on)} ticks instead of ${mean(off)}`);
});

test('it keeps away from a hole beside the lane', async () => {
    for (const x of [0, 1]) for (let i = 0; i < 4; i++) {
        const tunnel = bent('S40', 2), world = dig(tunnel.rooms);
        world.fill(x, GROUND - 3, 15, x, GROUND - 1, 25, 'air');
        const { trace } = await go(tunnel, { world, book: book(i), start: { x: 0.5 + i / 3, z: 0.5, pitch: 10 } });
        const beside = trace.filter(({ z }) => z > 16 && z < 25);
        const nearest = Math.min(...beside.map(s => (x ? 1 - s.x : s.x - 1) - 0.3));
        assert.ok(nearest > 0.2, `${nearest.toFixed(2)} from the hole at x ${x}`);
        assert.ok(Math.min(...trace.map(({ y }) => y)) >= GROUND - 0.01);
    }
});

test('it does not step onto a floor it has not seen behind a corner', async () => {
    // the way round the corner is there, with a hole as deep as the world beside it or in it
    for (const [hole, passable] of [[[1, 12, 2, 12], false], [[2, 12, 3, 12], false], [[3, 13, 4, 13], true]]) {
        for (let i = 0; i < 4; i++) {
            const tunnel = bent('S12 E12', passable ? 2 : 1);
            const world = dig(tunnel.rooms);
            const [x1, z1, x2, z2] = hole;
            world.fill(x1, GROUND - 12, z1, x2, GROUND - 1, z2, 'air');
            const { trace } = await go(tunnel, { world, book: book(i), start: { x: 0.5, z: 0.5, pitch: 10 }, states: 400 });
            assert.ok(Math.min(...trace.map(({ y }) => y)) >= GROUND - 0.01, `it fell into the hole at ${hole}`);
        }
    }
});

test('a short low stretch of an ordinary walk pays from three blocks on, and no hop comes out into the open', async () => {
    const time = (trace) => {
        const at = (z) => {
            const t = trace.findIndex(s => s.z >= z);
            return t - 1 + (z - trace[t - 1].z) / (trace[t].z - trace[t - 1].z);
        };
        return at(38) - at(12);
    };
    for (const [what, length] of [['oak_leaves', 3], ['stone', 5], ['oak_leaves', 8]]) {
        const won = [];
        for (let i = 0; i < 8; i++) {
            const runs = {};
            for (const mode of ['off', 'on']) {
                const world = new SimWorld(() => GROUND - 1);
                world.fill(-1, GROUND + 2, 20, 2, GROUND + 2, 19 + length, what);
                const { reason, trace } = await go({ rooms: [], to: [0, 0, 40] }, { world, book: book(i, mode), start: { z: 0.5 + i / 8, x: 0.35 + i % 4 * 0.1 } });
                assert.equal(reason, null);
                // a jump in the open goes up 1.25
                assert.ok(Math.max(...trace.map(({ y }) => y)) < GROUND + 0.25, `${what} ${length}: a leap into the open`);
                runs[mode] = time(trace);
            }
            won.push(runs.off - runs.on);
        }
        const mean = won.reduce((sum, ticks) => sum + ticks, 0) / won.length;
        assert.ok(mean > 1, `${length} blocks of ${what}: ${mean.toFixed(1)} ticks sooner`);
    }
});
