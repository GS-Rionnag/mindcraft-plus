import { EventEmitter } from 'events';

const MENU_MS = 10000;
const BY_OWNER = ['input', 'command', 'key']; // and not by a death, leaving the world or a lost connection

class Interrupted extends Error {}

/**
 * Runs tasks such as "walk to this" on a body, one at a time, for whoever drives it. It knows nothing of the driver:
 * the LLM agent is one, and others can use it the same way.
 *
 * It takes control when a task starts. When the owner takes control back, or stops the bot, the task ends, the owner has
 * the controls, and no other task runs until the driver calls allow(), for a new request by the owner, or resume(). What
 * was asked for before a stop does not run after it, even when it only waited. Emits 'stopped' with the reason and
 * the driver who had the body, when it was not stopped yet, and before that 'owner_stop' with the reason each time the
 * owner stops it, whatever state it is in. Emits 'ran' with the name of each task that has ended,
 * and who ended it if somebody did.
 *
 * When the owner switches the vision mode the task ends too and is forgotten, because it goes by what was known in the other
 * mode. That is no stop, and the next task can run at once.
 *
 * One driver has the body at a time, from its first task until release() or a stop. A driver is an object with a name,
 * which the owner sees, and yields: true if it must wait for others and not take over from them.
 */
export class TaskRunner extends EventEmitter {
    /**
     * @param {ClientBody} body
     * @param {Object<string, {run: function(TaskContext, Object): Promise}>} tasks - by name.
     */
    constructor(body, tasks) {
        super();
        this.body = body;
        this.tasks = tasks;
        this.driver = null; // who has the body
        this.current = null; // {name, params, driver, interrupted, stopped, failed, log, done}
        this.unfinished = null; // the task the owner stopped, as {name, params, driver}
        this.stopped = false;
        this.stops = 0; // how often it was stopped. A task belongs to the count it was asked for in
        body.on('control', ({ bot, reason }) => {
            if (!bot && reason !== 'released' && reason !== 'vision') this.stop(reason);
        });
        body.on('vision', () => this._forget());
    }

    /** The owner asked for something new, so tasks may run again. */
    allow() {
        this.stopped = false;
    }

    /**
     * Runs a task. One that is running already is ended first.
     * @returns {Promise<{status: 'done' | 'failed' | 'interrupted' | 'refused' | 'busy', message: string, by}>} The message
     *   says what came of it. 'interrupted' has by: 'owner', 'vision', or the driver who ended it. 'refused' means the owner has
     *   stopped the bot, and 'busy' that another driver has the body.
     */
    async run(name, params = {}, driver = null) {
        const task = this.tasks[name];
        if (!task) throw new Error(`There is no task ${name}.`);
        const busy = () => driver?.yields && this.driver && this.driver !== driver;
        const { stops } = this;
        const stopped = () => this.stopped || this.stops !== stops;
        while (this.current && !stopped() && !busy()) {
            this._cut(driver);
            await this.current.done;
        }
        if (stopped()) return { status: 'refused', message: 'The owner has stopped you.' };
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
            const context = new TaskContext(this.body, run);
            context.check();
            await this._closeLeft();
            context.check();
            await task.run(context, params);
            if (run.failed) status = 'failed';
        } catch (error) {
            status = 'failed';
            if (!run.interrupted) run.log.push(error.message);
            if (!run.interrupted && !(error instanceof Interrupted)) console.error(`Task ${name} failed:`, error);
        }
        // the owner has the keys when the bot no longer has control, and the mod refuses this
        if (this.body.has_control) await this.body.hold([]).catch(() => {});
        // the mod lets go by itself when it is stopped in the game, but not when that is done elsewhere, such as on the web
        // page, or when it gave control only after the stop
        if (stopped()) await this._giveBack();
        if (run.interrupted) status = 'interrupted';
        this.current = null;
        this.emit('ran', name, run.by);
        finished();
        return { status, message: run.log.join('\n'), by: run.by };
    }

    /** Closes a screen of the bot that is open from before. The mod neither moves nor turns while there is one. */
    async _closeLeft() {
        if (!this.body.state?.screen) return;
        await this.body.closeScreen().catch(error => {
            throw new Error(`An inventory screen is still open from before. ${error.message} The owner has to make room.`);
        });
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
        } else if (!this.stopped) {
            this.unfinished = null; // what an earlier stop cut off is no longer what there is to resume
        }
        this.stops++;
        if (this.current) this.current.stopped = true; // no task comes after it, so it need not leave things ready for one
        if (BY_OWNER.includes(reason)) this.emit('owner_stop', reason);
        if (this.stopped) return;
        this.stopped = true;
        const { driver } = this;
        this.driver = null;
        if (!this.current) this._giveBack().catch(err => console.error('Error giving control back:', err));
        this.emit('stopped', reason, driver);
    }

    _forget() {
        this._cut('vision');
        if (this.current) this.current.stopped = true;
        this.unfinished = null;
        this.stops++; // so that a task that waits does not start
        this.driver = null;
        if (!this.current) this._giveBack().catch(err => console.error('Error giving control back:', err));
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
        await this._giveBack();
    }

    async _giveBack() {
        if (this.body.has_control) await this.body.releaseControl().catch(() => {});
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
        if (this.run.by !== 'vision') this.run.log.push(text); // after that it may know of things of the other mode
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
            // chat closes when the owner is done with it, but nobody may be there to close a menu the server opened
            if (state.waiting_for !== 'chat' && Date.now() - began > MENU_MS)
                throw new Error('A menu that you did not open is open in the game. The owner has to close it.');
        }
    }
}
