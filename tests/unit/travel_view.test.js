import { test } from 'node:test';
import assert from 'node:assert/strict';
import { travel } from '../../src/body/skills/travel.js';
import { person } from '../../src/body/practice/limits.js';
import { nod } from '../client/lib/nod.js';
import { SimBody, SimWorld } from './helpers/sim_body.js';
import { go, near } from './helpers/travel.js';

test('it looks well ahead on level ground, whatever it looked at before, and down only at a step down', async () => {
    const rest = person().run_view_down;
    for (const pitch of [0, 40, 85]) {
        const { trace } = await go(new SimWorld(), [6, 64, 50], { start: { pitch } });
        const later = trace.slice(40).map(state => state.pitch);
        assert.ok(Math.max(...later) < rest + 2 && Math.min(...later) > -2, `from ${pitch}: ${Math.min(...later).toFixed(0)} to ${Math.max(...later).toFixed(0)}`);
    }
    // three steps down on the way, then level again
    const world = new SimWorld((x, z) => 66 - Math.min(3, Math.max(0, Math.floor((z - 16) / 3))));
    const result = await go(world, [0, 64, 60], { start: { y: 67 } });
    near(result, [0, 64, 60]);
    assert.ok(result.trace.at(-1).pitch < rest + 2, `it still looks down ${result.trace.at(-1).pitch.toFixed(0)} long after the steps`);
    assert.ok(nod(result.trace.map(state => state.pitch)) < 45);
});

test('eyes that are low after digging come up only as far as the near thing it goes to, and all the way for a longer walk', async () => {
    const [near_by, far] = await Promise.all([5, 30].map(z => go(new SimWorld(), [0, 64, z], { start: { pitch: 60 } })));
    const pitches = ({ trace }) => trace.map(({ pitch }) => pitch);
    assert.ok(Math.min(...pitches(near_by)) > 14, `up to ${Math.min(...pitches(near_by)).toFixed(0)}`);
    assert.ok(pitches(near_by).every((pitch, i, all) => i === 0 || pitch <= all[i - 1] + 0.5), 'and not down again');
    assert.ok(Math.abs(pitches(far).at(-20) - 10) < 2.6, `${pitches(far).at(-20).toFixed(0)} on the longer walk`);
});

test('with see-all the eyes rest at the same height', async () => {
    const world = new SimWorld(), body = new SimBody(world, { pitch: 60 });
    body.sees_all = true;
    await body.takeControl();
    try {
        const ctx = { body, check() {}, nextState: () => body.nextState() };
        assert.equal((await travel(ctx, () => ({ x: 0.5, y: 64, z: 30.5, radius: 1 }))).reason, null);
    } finally {
        body.stop();
    }
    const pitches = body.trace.slice(30).map(state => state.pitch);
    assert.ok(Math.max(...pitches) < person().run_view_down + 2, `${Math.max(...pitches)}`);
});

/** How often the head goes 8 degrees or more one way and back again within three seconds. */
function count(pitches) {
    let nods = 0, from = 0;
    for (let i = 60; i < pitches.length; i++) {
        const part = pitches.slice(Math.max(from, i - 60), i + 1);
        if (nod(part) < 8) continue;
        nods++;
        from = i;
    }
    return nods;
}

test('the view rests at one height for a whole slope, tunnel or staircase, and does not nod at every step', async () => {
    const slope = (every) => new SimWorld((x, z) => 90 - Math.max(0, Math.floor(z / every)));
    const tunnel = new SimWorld();
    tunnel.fill(-20, 64, -4, 20, 70, 50, 'stone');
    tunnel.fill(-1, 64, -2, 1, 66, 1, 'air');
    for (const [x1, z1, x2, z2] of [[0, 2, 0, 14], [0, 14, 7, 14], [7, 14, 7, 26], [3, 26, 7, 26], [3, 26, 3, 40]]) tunnel.fill(x1, 64, z1, x2, 65, z2, 'air');
    const stairs = new SimWorld((x, z) => x === 0 && z >= 0 ? 63 + Math.min(20, Math.max(0, z - 2)) : z < 0 && z > -3 && Math.abs(x) < 2 ? 63 : 95);
    for (const [what, world, y, to, most] of [
        ['a step down every 5 blocks', slope(5), 91, [0, 81, 53], 0], ['every 8 blocks', slope(8), 91, [0, 85, 53], 0], ['every 14 blocks', slope(14), 91, [0, 88, 53], 0],
        ['a tunnel', tunnel, 64, [3, 64, 40], 0], ['up a staircase', stairs, 64, [0, 84, 30], 1],
    ]) {
        const result = await go(world, to, { start: { y } });
        near(result, to);
        const nods = count(result.trace.slice(45).map(state => state.pitch));
        assert.ok(nods <= most, `${what}: ${nods} nods`);
    }
});

test('on a gentle hill the eyes stay near the horizon, and on a steeper one they come down once at most', async () => {
    for (const every of [4, 7, 14]) {
        const world = new SimWorld((x, z) => 90 - Math.max(0, Math.floor(z / every))), y = 91 - Math.floor(50 / every);
        const result = await go(world, [0, y, 50], { start: { y: 91 } });
        near(result, [0, y, 50]);
        const walk = result.trace.slice(45).map(state => state.pitch);
        const mean = walk.reduce((sum, pitch) => sum + pitch, 0) / walk.length;
        if (every === 14) assert.ok(mean < 15, `it looks ${mean.toFixed(0)} degrees down`);
        assert.ok(count(walk) <= 1, `a step every ${every} blocks: ${count(walk)} nods`);
        assert.ok(result.trace.length < 340, `a step every ${every} blocks: ${result.trace.length} states`);
    }
});

test('down a steep slope it does not look down anew for every few steps', async () => {
    // seven or fourteen blocks down on so many. The way down needs one look
    const nods = await Promise.all([[7, 9], [7, 11], [7, 13], [14, 20], [14, 22], [14, 27]].map(async ([drop, length]) => {
        const level = (z) => 90 - Math.trunc(Math.min(Math.max(z - 10, 0), length) * drop / length);
        const end = length + 30;
        const result = await go(new SimWorld((_, z) => level(z)), [0, 91 - drop, end], { start: { y: 91, pitch: 10 } });
        near(result, [0, 91 - drop, end]);
        return count(result.trace.map(({ pitch }) => pitch));
    }));
    assert.ok(nods.every(n => n <= 1), `nods: ${nods}`);
});

test('it does not fall into a hole that a step down hides', async () => {
    // a trench one block wide and 12 deep right behind each step, which shows only from the edge
    for (const drop of [1, 2]) for (const x of [0, 9]) {
        const level = (z) => 110 - drop * Math.max(0, Math.floor((z - 3) / 6));
        const world = new SimWorld((_, z) => z > 1 && level(z) !== level(z - 1) ? level(z) - 12 : level(z));
        const body = new SimBody(world, { y: 111 });
        let left = 300;
        const ctx = { body, check() {}, nextState: () => left-- > 0 ? body.nextState() : Promise.reject(new Error('enough')) };
        await body.takeControl();
        await travel(ctx, () => ({ x: x + 0.5, y: level(29) + 1, z: 29.5, radius: 1 })).catch(error => { if (error.message !== 'enough') throw error; });
        body.stop();
        for (const state of body.trace) assert.ok(state.y > level(Math.floor(state.z)) - 1, `it fell in at ${state.z.toFixed(1)}, steps of ${drop}`);
    }
});
