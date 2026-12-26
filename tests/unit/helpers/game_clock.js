import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';

// A simulated body goes by ticks, and what plays it also by the clock. On a busy machine those come apart, and a test fails
// for it. So for whoever plays such a body the clock goes by its ticks, and the time to think by how much is thought.
// Each body has its own, for several can run beside each other. Everybody else has the real one.

const TICK_MS = 50;
const THOUGHT_MS = 0.2; // each time that it is asked for. The search for a way asks every 16 places

const clocks = new AsyncLocalStorage();
const real = { now: Date.now, thought: performance.now.bind(performance) };
Date.now = () => clocks.getStore()?.now() ?? real.now();
performance.now = () => clocks.getStore()?.thought() ?? real.thought();

export class GameClock {
    constructor() {
        // from where the clock is here: that of a body played before is far ahead, and time must not go back
        this.at = Date.now();
        this.think = performance.now();
        this.stopped = null; // when, by the real clock
    }

    /** From here on this is the clock of the function that calls it, and of all that this calls. For a body that ticks by itself. */
    start() {
        clocks.enterWith(this);
    }

    tick() {
        this.at += TICK_MS;
    }

    /** Without ticks it goes on as the real one does, or who waits for a time would wait for ever. */
    stop() {
        this.stopped ??= real.now();
    }

    now() {
        return this.at + (this.stopped === null ? 0 : real.now() - this.stopped);
    }

    thought() {
        return this.think += THOUGHT_MS;
    }
}
