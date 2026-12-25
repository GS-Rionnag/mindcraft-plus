import { EventEmitter } from 'events';

const MENU_MS = 10000;

class Interrupted extends Error {}

/**
 * Runs tasks such as "walk to this" on a body, one at a time, for whoever drives it. It knows nothing of the driver:
 * the LLM agent is one, and others can use it the same way.
 *
 * It takes control when a task starts. When the owner takes control back, or stops the bot, the task ends and no other
 * runs until the driver calls allow(), for a new request by the owner, or resume(). Emits 'stopped' with the reason and
 * the driver who had the body.
 *
 * One driver has the body at a time, from its first task until release() or a stop. A driver is an object with a name,
 * which the owner sees, and yields: true if it must wait for others and not take over from them.
 */
export class TaskRunner extends EventEmitter {
    /**
     * @param {ClientBody} body
     * @param {Object<string, {run: function(TaskContext, Object): Promise}>} tasks - by name.
     * @param {Book} [book] - the tricks a skill may use.
     */
    constructor(body, tasks, book = null) {
        super();
        this.body = body;
        this.tasks = tasks;
        this.book = book;
        this.driver = null; // who has the body
        this.current = null; // {name, params, driver, interrupted, failed, log, done}
        this.unfinished = null; // the task the owner stopped, as {name, params, driver}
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
     * @returns {Promise<{status: 'done' | 'failed' | 'interrupted' | 'refused' | 'busy', message: string, by}>} The message
     *   says what came of it. 'interrupted' has by: 'owner', or the driver who ended it. 'refused' means the owner has
     *   stopped the bot, and 'busy' that another driver has the body.
     */
    async run(name, params = {}, driver = null) {
        const task = this.tasks[name];
        if (!task) throw new Error(`There is no task ${name}.`);
        const busy = () => driver?.yields && this.driver && this.driver !== driver;
        while (this.current && !this.stopped && !busy()) {
            this._cut(driver);
            await this.current.done;
        }
        if (this.stopped) return { status: 'refused', message: 'The owner has stopped you.' };
        if (busy()) return { status: 'busy', message: `${this.driver.name} is playing.` };
        const run = { name, params, driver, interrupted: false, failed: false, log: [] };
        let finished;
        run.done = new Promise(resolve => { finished = resolve; });
        this.current = run;
        this.driver = driver;
        this.unfinished = null;
        let status = 'done';
        try {
            await this.body.takeControl(driver?.name);
            await task.run(new TaskContext(this.body, run, this.book), params);
            if (run.failed) status = 'failed';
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
        return { status, message: run.log.join('\n'), by: run.by };
    }

    _cut(by) {
        if (!this.current || this.current.interrupted) return;
        this.current.interrupted = true;
        this.current.by = by;
    }

    /** Ends the driver's running task, when it wants something else. */
    interrupt(driver = null) {
        if (this.current?.driver === driver) this._cut(driver);
    }

    /** The owner stops the bot. */
    stop(reason) {
        if (this.current && !this.current.interrupted) {
            this.unfinished = { name: this.current.name, params: this.current.params, driver: this.current.driver };
            this._cut('owner');
        }
        if (this.stopped) return;
        this.stopped = true;
        const { driver } = this;
        this.driver = null;
        this.emit('stopped', reason, driver);
    }

    /** Runs the task the owner stopped again, from where the world now stands. Null when there is none. */
    async resume() {
        const task = this.unfinished;
        this.allow();
        if (!task) return null;
        return { ...await this.run(task.name, task.params, task.driver), ...task };
    }

    /** Hands control to the owner when the driver has the body and nothing is running. */
    async release(driver = null) {
        if (this.current || this.driver !== driver) return;
        this.driver = null;
        if (this.body.has_control) await this.body.releaseControl().catch(() => {});
    }
}

/** What a skill gets: the body, a way to report, and waits that end the skill when it is interrupted. */
class TaskContext {
    constructor(body, run, book) {
        this.body = body;
        this.run = run;
        this.book = book;
        this.waited = 0; // states in which chat or a menu was open
    }

    /** Tells the driver something, in words meant for a model. */
    log(text) {
        this.run.log.push(text);
    }

    /** The same, for a task that could not do what was asked. */
    fail(text) {
        this.log(text);
        this.run.failed = true;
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
            this.waited++;
            // chat closes when the owner is done with it, but nobody may be there to close a menu the server opened
            if (state.waiting_for !== 'chat' && Date.now() - began > MENU_MS)
                throw new Error('A menu is open in the game, and you cannot use menus yet. The owner has to close it.');
        }
    }
}
