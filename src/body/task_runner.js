import { EventEmitter } from 'events';
import { isDeep } from './skills/air.js';

const MENU_MS = 10000;
const AFLOAT = 'Keeping you afloat'; // which the owner sees
const BOB_STATES = 20; // in which a swimmer who holds jump is in the water again
const PROBE = 20;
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
 * owner stops it, whatever state it is in.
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
        this.floating = false; // it has the controls for nobody, to keep the player from drowning
        this.stops = 0; // how often it was stopped. A task belongs to the count it was asked for in
        // bobbing on the water a swimmer is out of it for a few states
        this.wet = 0;
        body.on('state', ({ in_water, on_ground }) => { this.wet = in_water ? BOB_STATES : on_ground ? 0 : Math.max(0, this.wet - 1); });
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
        // in deep water it goes on swimming until the next task, or it would sink and drown
        if (this.body.has_control) await this.body.hold(!stopped() && this._sinks() ? ['jump'] : []).catch(() => {});
        // the mod lets go by itself when it is stopped in the game, but not when that is done elsewhere, such as on the web
        // page, or when it gave control only after the stop
        if (stopped()) await this._giveBack();
        if (run.interrupted) status = 'interrupted';
        this.current = null;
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

    /** Runs the task the owner stopped again, from where the world now stands. Null when there is none. */
    async resume() {
        const task = this.unfinished;
        this.allow();
        if (!task) return null;
        return { ...await this.run(task.name, task.params, task.driver), ...task };
    }

    /** Hands control to the owner when the driver has the body and nothing is running. In deep water, once that is safe. */
    async release(driver = null) {
        if (this.current || this.driver !== driver || this.floating) return;
        this.driver = null;
        if (this.body.has_control && this._sinks()) return this._keepAfloat();
        await this._giveBack();
    }

    /** Whether the player goes under when all keys are let go. */
    _sinks() {
        const { in_water, on_ground, climbing, air } = this.body.state ?? {};
        if (in_water && air < 300) return true;
        // wading it is off the ground too while it holds jump
        return !on_ground && (in_water || this.wet > 0 && !climbing) && this._deep() !== false;
    }

    /** Undefined when the ground was not seen. */
    _deep() {
        const { x, y, z } = this.body.state;
        return isDeep(this.body.memory, x, y, z);
    }

    /**
     * The owner may be away, and would drown. So the bot keeps the controls and only holds jump, until the player stands on
     * something, another task begins, or the owner takes the controls or stops it, which works as always.
     */
    async _keepAfloat() {
        const { body } = this;
        this.floating = true;
        const end = () => {
            this.floating = false;
            body.off('state', watch);
            body.off('control', end);
        };
        const hold = (keys) => body.hold(keys, undefined, AFLOAT).catch(() => {});
        let states = 0, tries = false;
        const watch = ({ on_ground, air }) => {
            if (this.current || this.driver || this.stopped || !body.has_control) return end();
            states++;
            // with jump held it never comes down in low water. So where the ground was not seen it tries that once
            if (states === PROBE && this._deep() === undefined) {
                tries = true;
                hold([]);
            }
            if (tries && (air < 295 || states > PROBE + BOB_STATES)) {
                tries = false;
                hold(['jump']);
            }
            if ((!on_ground || air < 300) && (this._deep() !== false || air < 300)) return;
            end();
            this._giveBack().catch(err => console.error('Error giving control back:', err));
        };
        body.on('state', watch);
        body.on('control', end);
        const { yaw, pitch } = body.state;
        // not towards what it looked at last, which moves as it drifts. Neither takes control when the owner has it by now
        await Promise.all([body.aimAlong(yaw, pitch), hold(['jump'])]).catch(() => {});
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
            // chat closes when the owner is done with it, but nobody may be there to close a menu the server opened
            if (state.waiting_for !== 'chat' && Date.now() - began > MENU_MS)
                throw new Error('A menu that you did not open is open in the game. The owner has to close it.');
        }
    }
}
