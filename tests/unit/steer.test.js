import test from 'node:test';
import assert from 'node:assert/strict';
import { Steer } from '../../src/body/skills/steer.js';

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
