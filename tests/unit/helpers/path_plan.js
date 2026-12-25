import { planPath } from '../../../src/body/path/plan.js';

/** Calls planPath until it is finished, as one does who stands still meanwhile. The plan also tells how many calls it took. */
export function planAll(world, from, goal, options = {}) {
    let { previous } = options;
    for (let calls = 1; ; calls++) {
        const plan = planPath(world, from, goal, { ...options, previous });
        if (!plan.unfinished) return { ...plan, calls };
        if (calls > 2000) throw new Error('planning does not end');
        previous = plan.look;
    }
}
