import { formatCommand } from '../agent/commands/index.js';

const HURT = 4; // health lost since the list began, at which the model decides anew

const named = (step) => step.error ? 'one that could not be read' : formatCommand(step);

/**
 * The commands of one answer, done one after another. It only looks whether to go on, and never adds, repairs, skips or
 * chooses one: that is the model's.
 */
export class StepList {
    /**
     * @param {Object[]} steps - commands as parseSteps gives them, or {error}.
     * @param {Object} way
     * @param {function(Object): Promise<{status: 'done' | 'failed' | 'cut' | 'last', message: string}>} way.run - does one. 'cut' means
     *   something ended it, and 'last' that it is done and nothing may follow.
     * @param {function(): string | null} way.ended - why no other may begin, when somebody else decided that.
     * @param {function(): number | undefined} way.health
     */
    constructor(steps, { run, ended, health }) {
        Object.assign(this, { steps, run, ended, health });
    }

    /** Does one step. The recording of a day writes down each as it begins, see who_asked.js. */
    begin(step) {
        return this.run(step);
    }

    /** @returns {Promise<{report: string, over: boolean}>} what came of each. over: the turn ends too, and the model is not asked again for it. */
    async play() {
        const { steps } = this;
        const health = this.health();
        const told = [];
        let why = null, over = false;
        for (const step of steps) {
            why = this.ended();
            if (why) {
                over = true;
                break;
            }
            const now = this.health();
            if (now <= health - HURT) {
                why = `your health went from ${Math.round(health)} to ${Math.round(now)}`;
                break;
            }
            const { status, message } = await this.begin(step);
            const how = { done: 'done.', last: 'done.', cut: 'cut off, not finished.', failed: 'FAILED.' }[status];
            told.push(`${told.length + 1}. ${step.error ? '' : `${named(step)}: `}${[how, message].filter(text => text).join(' ')}`);
            if (status === 'done') continue;
            over = status !== 'failed';
            if (status === 'last') why = 'what you began with the last one goes on from here';
            break;
        }
        const left = steps.slice(told.length).map(named);
        const lines = [`What came of your ${steps.length} steps:`, ...told];
        if (left.length) lines.push(`Not done${why ? `, because ${why}` : ''}: ${left.join('; ')}.`);
        return { report: lines.join('\n'), over };
    }
}
