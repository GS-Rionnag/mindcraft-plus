import { EventEmitter } from 'events';

const MENU_MS = 10000;

class Interrupted extends Error {}

/**
 * Runs tasks such as "walk to this" on a body, one at a time, for whoever drives it. It knows nothing of the driver:
 * the LLM agent is one, and others can use it the same way.
 *
 * It takes control when a task starts. When the owner takes control back, or stops the bot, the task ends and no other
 * runs until the driver calls allow(), for a new request by the owner, or resume(). Emits 'stopped' with the reason.
 */
export class TaskRunner extends EventEmitter {
    /**
     * @param {ClientBody} body
     * @param {Object<string, function(TaskContext, Object): Promise>} tasks - by name.
     */
    constructor(body, tasks) {
        super();
        this.body = body;
        this.tasks = tasks;
        this.current = null; // {name, params, interrupted, done}
        this.unfinished = null; // the task the owner stopped, as {name, params}
        this.stopped = false;
        body.on('control', ({ bot, reason }) => {
            if (!bot && reason !== 'released') this.stop(reason);
        });
    }

    /** The owner asked for something new, so tasks may run again. */
    allow() {
        this.stopped = false;
    }

    /**
     * Runs a task. One that is running already is ended first.
     * @returns {Promise<{status: 'done' | 'failed' | 'interrupted' | 'refused', message: string}>} 'done' means it ran to
     *   its end, and the message says what came of it. 'refused' means the owner has stopped the bot.
     */
    async run(name, params = {}) {
        const task = this.tasks[name];
        if (!task) throw new Error(`There is no task ${name}.`);
        while (this.current && !this.stopped) {
            this.interrupt();
            await this.current.done;
        }
        if (this.stopped) return { status: 'refused', message: 'The owner has stopped you.' };
        const run = { name, params, interrupted: false, log: [] };
        let finished;
        run.done = new Promise(resolve => { finished = resolve; });
        this.current = run;
        this.unfinished = null;
        let status = 'done';
        try {
            await this.body.takeControl();
            await task(new TaskContext(this.body, run), params);
        } catch (error) {
            status = 'failed';
            if (!run.interrupted) run.log.push(error.message);
            if (!run.interrupted && !(error instanceof Interrupted)) console.error(`Task ${name} failed:`, error);
        }
        // the owner has the keys when the bot no longer has control, and the mod refuses this
        if (this.body.has_control) await this.body.hold([]).catch(() => {});
        if (run.interrupted) status = 'interrupted';
        this.current = null;
        finished();
        return { status, message: run.log.join('\n') };
    }

    /** Ends the running task, for a driver that wants something else. */
    interrupt() {
        if (this.current) this.current.interrupted = true;
    }

    /** The owner stops the bot. */
    stop(reason) {
        if (this.current && !this.current.interrupted) {
            this.unfinished = { name: this.current.name, params: this.current.params };
            this.interrupt();
        }
        if (this.stopped) return;
        this.stopped = true;
        this.emit('stopped', reason);
    }

    /** Runs the task the owner stopped again, from where the world now stands. Null when there is none. */
    async resume() {
        const task = this.unfinished;
        this.allow();
        if (!task) return null;
        return { ...await this.run(task.name, task.params), ...task };
    }

    /** Hands control to the owner when nothing is running. */
    async release() {
        if (!this.current && this.body.has_control) await this.body.releaseControl().catch(() => {});
    }
}

/** What a skill gets: the body, a way to report, and waits that end the skill when it is interrupted. */
class TaskContext {
    constructor(body, run) {
        this.body = body;
        this.run = run;
    }

    /** Tells the driver something, in words meant for a model. */
    log(text) {
        this.run.log.push(text);
    }

    /** Ends the skill here if it was interrupted. Call it after anything that takes time. */
    check() {
        if (this.run.interrupted) throw new Interrupted('interrupted');
    }

    /** The next state, while the bot can act: when the owner has chat open it waits until they close it. */
    async nextState() {
        const began = Date.now();
        while (true) {
            const state = await this.body.nextState();
            this.check();
            if (!state.waiting_for) return state;
            // chat closes when the owner is done with it, but nobody may be there to close a menu the server opened
            if (state.waiting_for !== 'chat' && Date.now() - began > MENU_MS)
                throw new Error('A menu is open in the game, and you cannot use menus yet. The owner has to close it.');
        }
    }
}
