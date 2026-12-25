import test from 'node:test';
import assert from 'node:assert/strict';
import { Steer, laneAhead } from '../../src/body/skills/steer.js';
import { SimWorld } from './helpers/sim_body.js';

/** A run along z with the view held to the side for some ticks, moved roughly as the game does. */
function run(view, ticks) {
    const steer = new Steer();
    const turned = -view * Math.PI / 180;
    let [x, z, without, strayed] = [0, 0, 0, 0];
    for (let i = 0; i < ticks; i++) {
        const keys = steer.keys({ x, y: 0, z, yaw: -view }, { x: 0, z: 0 }, { x: 0, z: 40 });
        const pressed = (key) => Number(keys.includes(key));
        const [on, right] = [pressed('forward') - pressed('back'), pressed('right') - pressed('left')];
        const length = Math.hypot(on, right) || 1;
        if (!pressed('forward')) without++;
        x += (-Math.sin(turned) * on - Math.cos(turned) * right) / length * 0.26;
        z += (Math.cos(turned) * on - Math.sin(turned) * right) / length * 0.26;
        strayed = Math.max(strayed, Math.abs(x));
    }
    return { without, strayed, z };
}

// In the game W went up for 3 ticks after hits from 57 degrees and more to the side, which ends a sprint.
test('W stays down through a moment in which the view is far to the side', () => {
    for (const view of [40, 50, 57, 60, 65]) assert.equal(run(view, 8).without, 0, `${view} degrees`);
});

test('it strays by less than the block beside the way that was judged', () => {
    for (let view = -85; view <= 85; view += 5) {
        for (const ticks of [8, 30]) {
            const { strayed, z } = run(view, ticks);
            assert.ok(strayed < 1, `${strayed} blocks at ${view} degrees`);
            assert.ok(z > ticks * 0.15, `only ${z} blocks on at ${view} degrees`);
        }
    }
});

const ME = { x: 0.5, y: 64, z: 0.5 };
/** How long the eyes are lent on a way straight on over this ground, as the height of its top block. */
function lent(ground, change = () => {}) {
    const world = new SimWorld(ground);
    change(world);
    const moves = Array.from({ length: 12 }, (_, i) => ({ type: ground(0, i + 1) < ground(0, i) ? 'drop' : ground(0, i + 1) > ground(0, i) ? 'step' : 'walk', to: [0, ground(0, i + 1) + 1, i + 1] }));
    return laneAhead({ get: (x, y, z) => world.kind(x, y, z).seen }, ME, moves, 0, 0.28);
}

test('down a slope the eyes are lent for a glance only, on level ground for more', () => {
    const level = lent(() => 63);
    assert.ok(level.spare > 1000 && level.glance > level.spare);
    const down = lent((x, z) => 63 - Math.floor(Math.max(z, 0) / 4));
    assert.equal(down.spare, 0);
    assert.ok(down.glance > 1000, `${down.glance}`);
});

test('no glance where a jump, a deep drop, lava or unseen ground comes soon', () => {
    const cases = {
        'a step up': [(x, z) => z > 4 ? 64 : 63],
        'two blocks down': [(x, z) => z > 4 ? 61 : 63],
        'a drop beside the way': [(x) => x > 0 ? 60 : 63],
        'lava beside a slope': [(x, z) => z > 2 ? 62 : 63, world => world.fill(1, 62, 4, 1, 62, 8, 'lava')],
        'a pit': [() => 63, world => world.fill(0, 55, 5, 0, 63, 5, 'air')],
    };
    for (const [what, [ground, change]] of Object.entries(cases)) assert.ok(lent(ground, change).glance < 700, `${what}: ${lent(ground, change).glance}`);
});
