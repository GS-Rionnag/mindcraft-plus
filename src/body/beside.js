import { Limbs } from './limbs.js';

class Ended extends Error {}

/**
 * Runs a job beside a task, on a body they share. The task goes on whatever becomes of the job, and the job ends with it.
 * @param {ClientBody} body
 * @param {Object} run - of the TaskRunner: {params, interrupted, log}.
 * @param {function(SideContext): Promise} job
 * @param {function(ClientBody, Object): Promise} task - gets its share of the body, and the eyes as Limbs has them.
 */
export async function withBeside(body, run, job, task) {
    const limbs = new Limbs(body, () => run.interrupted);
    const context = new SideContext(limbs, run);
    const beside = job(context).catch(error => {
        if (!(error instanceof Ended) && !limbs.ended()) console.error('The job beside the task failed:', error);
    }).finally(() => limbs.giveBack());
    try {
        await task(limbs.main, limbs.eyes);
    } finally {
        context.end();
        await beside;
        limbs.close();
    }
}

/** What a job beside a task gets: its share of the body, and what a skill has. */
class SideContext {
    constructor(limbs, run) {
        this.limbs = limbs;
        this.body = limbs.side;
        this.eyes = limbs.eyes;
        this.run = run;
        this.over = new Promise((_, reject) => { this.end = () => reject(new Ended('The task is over.')); });
        this.over.catch(() => {});
    }

    log(text) {
        this.run.log.push(text);
    }

    /** What to change in the task's params if it is resumed after a stop: a thing done once is not done again. */
    resumeWith(changes) {
        this.run.params = Object.fromEntries(Object.entries({ ...this.run.params, ...changes }).filter(([, value]) => value !== undefined));
    }

    async nextState() {
        const state = await Promise.race([this.body.nextState(), this.over]);
        if (this.limbs.ended()) throw new Ended('interrupted');
        return state;
    }
}
