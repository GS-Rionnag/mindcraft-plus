import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { SimBody, SimWorld } from './helpers/sim_body.js';

const states = async (body, count) => {
    for (let i = 0; i < count; i++) await new Promise(resolve => { body.once('state', resolve); });
};

test('for who plays a simulated body the clock goes by its ticks, also beside others', async () => {
    const play = async (count) => {
        const body = new SimBody(new SimWorld());
        try {
            await states(body, 1);
            const [began, ticks] = [Date.now(), body.trace.length];
            await states(body, count);
            // it can have gone one tick further by now, but not more
            return Math.abs(Date.now() - began - (body.trace.length - ticks) * 50);
        } finally {
            body.stop();
        }
    };
    for (const off of await Promise.all([10, 40, 200].map(play))) assert.ok(off <= 50, `off by ${off} ms`);
});

test('a machine that is slow does not take away the time to think', async () => {
    const body = new SimBody(new SimWorld());
    const [now, thought] = [Date.now(), performance.now()];
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
    assert.equal(Date.now(), now);
    assert.ok(performance.now() - thought < 1);
    body.stop();
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
    assert.ok(Date.now() - now >= 25, 'it goes on when there are no ticks');
    await Promise.resolve();
});

test('without a simulated body the clock is the real one', async () => {
    const began = Date.now();
    await new Promise(resolve => { setTimeout(resolve, 60); });
    assert.ok(Date.now() - began >= 50 && Date.now() - began < 5000);
});
