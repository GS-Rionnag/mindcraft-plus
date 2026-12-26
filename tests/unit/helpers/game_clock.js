import { performance } from 'node:perf_hooks';

// Simulated bodies go by ticks, and the skills also by the clock. On a busy machine those come apart, and a test fails for it.

/**
 * Lets the clock go by the ticks of a simulated body, 50 ms each, and the time to think by how much is thought.
 * One body at a time, for all of them would push the same clock.
 * @returns {function(): void} sets the real clock again.
 */
export function gameClock(body) {
    const real = [Date.now, performance.now];
    let now = Date.now();
    let thought = performance.now();
    Date.now = () => now;
    performance.now = () => thought += 0.2;
    body.on('state', () => { now += 50; });
    return () => { [Date.now, performance.now] = real; };
}

/** Does something with each, one after another. */
export async function inTurn(list, fn) {
    const results = [];
    for (const [i, item] of list.entries()) results.push(await fn(item, i));
    return results;
}
