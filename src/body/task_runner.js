import { EventEmitter } from 'events';

const MENU_MS = 10000;
const MOST_REACTIONS = 8; // in REACTIONS_MS. A task with more leads into trouble, and is given up
const REACTIONS_MS = 45_000;
const BY_OWNER = ['input', 'command', 'key']; // and not by a death, leaving the world or a lost connection

class Interrupted extends Error {}
class Ended extends Error {} // by a reflex, with the reason in the log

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
 * With reflexes it does what those say before a task goes on, see TaskContext, and between tasks as long as the driver has the
 * body. Never without control. What was done in between is told in the message of the task, or emitted as 'reflex'. Just before a task
 * that ran gives its message it emits 'ending' with it, so that whoever watches can add to its log.
 *
 * One driver has the body at a time, from its first task until release() or a stop. A driver is an object with a name,
 * which the owner sees, and yields: true if it must wait for others and not take over from them.
 */
export class TaskRunner extends EventEmitter {
    /**
     * @param {ClientBody} body
     * @param {Object<string, {run: function(TaskContext, Object): Promise, fights}>} tasks - by name. fights: true when it deals
     *   with creatures itself.
     * @param {{react: function(Object, number, boolean), choose: function(Object), note: function()}} [reflexes] - see reflexes.js.
     */
    constructor(body, tasks, reflexes = null) {
        super();
        this.body = body;
        this.tasks = tasks;
        this.reflexes = reflexes;
        this.driver = null; // who has the body
        this.current = null; // {name, params, driver, interrupted, stopped, failed, log, done}
        this.unfinished = null; // the task the owner stopped, as {name, params, driver}
        this.stopped = false;
        this.stops = 0; // how often it was stopped. A task belongs to the count it was asked for in
        if (reflexes) body.on('state', state => { this._watch(state); });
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
            if (!this.current.reflex) this._cut(driver); // nothing is begun while it burns
            await this.current.done;
        }
        if (stopped()) return { status: 'refused', message: 'The owner has stopped you.' };
        if (busy()) return { status: 'busy', message: `${this.driver.name} is playing.` };
        const run = { name, params, driver, interrupted: false, failed: false, log: [], reactions: [] };
        let finished;
        run.done = new Promise(resolve => { finished = resolve; });
        this.current = run;
        this.driver = driver;
        this.unfinished = null;
        if (this.chosen_by !== driver) this._forgetChoice();
        let status = 'done';
        try {
            await this.body.takeControl(driver?.name);
            const context = new TaskContext(this.body, run, this.reflexes && { ...REFLEX, react: (...args) => this.reflexes.react(...args), chosen: () => this.reflexes.choice, fights: task.fights });
            context.check();
            await this._closeLeft();
            context.check();
            await task.run(context, params);
            if (run.failed) status = 'failed';
        } catch (error) {
            status = 'failed';
            if (!run.interrupted && !(error instanceof Ended)) run.log.push(error.message);
            if (!run.interrupted && !(error instanceof Interrupted) && !(error instanceof Ended)) console.error(`Task ${name} failed:`, error);
        }
        // the owner has the keys when the bot no longer has control, and the mod refuses this
        if (this.body.has_control) await this.body.hold([]).catch(() => {});
        // the mod lets go by itself when it is stopped in the game, but not when that is done elsewhere, such as on the web
        // page, or when it gave control only after the stop
        if (stopped()) await this._giveBack();
        if (run.interrupted) status = 'interrupted';
        this.emit('ending', run);
        this.current = null;
        finished();
        return { status, message: run.log.join('\n'), by: run.by };
    }

    /**
     * What the driver wants done about creatures, in its tasks and between them, see Reflexes.choose. It holds until the owner stops the
     * bot or another driver plays.
     * @returns {boolean} false when this driver does not have the body.
     */
    choose(choice, driver = null) {
        if (!this.reflexes || this.stopped || this.driver !== driver) return false;
        this.reflexes.choose(choice);
        this.chosen_by = driver;
        return true;
    }

    _forgetChoice() {
        this.reflexes?.choose(null);
        this.chosen_by = null;
    }

    /** Between two tasks the driver thinks, and the bot stands there with nobody to see to it. */
    _watch(state) {
        if (this.stopped || !this.driver || !this.body.has_control || state.waiting_for) return;
        const note = this.reflexes.note();
        if (note && this.current) this.current.log.push(note);
        else if (note) this.emit('reflex', note, this.driver);
        if (this.current) return;
        const reaction = this.reflexes.react(state);
        if (!reaction) return;
        const { driver } = this;
        const run = { name: reaction.name, params: {}, driver, reflex: true, interrupted: false, failed: false, log: [], reactions: [] };
        this.current = run;
        run.done = this._reactAlone(run, reaction).catch(error => {
            if (!run.interrupted) console.error(`Reflex ${reaction.name} failed:`, error);
        }).then(async () => {
            if (this.body.has_control) await this.body.hold([]).catch(() => {});
            if (this.stopped) await this._giveBack();
            this.current = null;
            if (run.log.length) this.emit('reflex', run.log.join('\n'), driver);
        });
    }

    async _reactAlone(run, reaction) {
        await this._closeLeft();
        const context = new TaskContext(this.body, run, { ...REFLEX, react: (...args) => this.reflexes.react(...args), level: reaction.level, fights: reaction.name === 'kill' ? 'chosen' : true });
        try {
            const { text } = await reaction.run(context) ?? {};
            if (text) run.log.push(text);
        } catch (error) {
            if (!(error instanceof Ended)) throw error;
        }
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
        if (this.current?.driver === driver && !this.current.reflex) this._cut(driver);
    }

    /** The owner stops the bot. */
    stop(reason) {
        if (this.current?.reflex) {
            this.unfinished = null;
            this._cut('owner');
        } else if (this.current && !this.current.interrupted) {
            this.unfinished = { name: this.current.name, params: this.current.params, driver: this.current.driver };
            this._cut('owner');
        } else if (!this.stopped) {
            this.unfinished = null; // what an earlier stop cut off is no longer what there is to resume
        }
        this.stops++;
        this._forgetChoice();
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

    /** Hands control to the owner when the driver has the body and nothing is running. */
    async release(driver = null) {
        if (this.current || this.driver !== driver) return;
        this.driver = null;
        this._forgetChoice();
        await this._giveBack();
    }

    async _giveBack() {
        if (this.body.has_control) await this.body.releaseControl().catch(() => {});
    }
}

const REFLEX = { react: () => null, level: 0, fights: false };

/** The body as a skill has it, which keeps what the skill last asked of the hands and eyes, to ask for it again after a reflex. */
function remembering(body, asked) {
    const own = {
        hold: (...args) => { asked.hold = args; return body.hold(...args); },
        select: (slot) => { asked.slot = slot; return body.select(slot); },
    };
    for (const name of ['aimAt', 'aimAlong', 'aimAtCreature']) own[name] = (...args) => { asked.aim = [name, args]; return body[name](...args); };
    return new Proxy(body, {
        get(target, name) {
            if (own[name]) return own[name];
            const value = target[name];
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
}

/**
 * What a skill gets: the body, a way to report, and waits that end the skill when it is interrupted.
 *
 * Every skill waits with nextState, and there a reflex comes in: it is done while the skill waits, and then the skill gets a state again
 * with the keys, the view and the slot as it had them. So it needs to know nothing of it, only to look at where it is now, as it has to
 * in any case. disturbed counts how often that happened.
 */
class TaskContext {
    constructor(body, run, reflex = null) {
        this.plain_body = body;
        this.asked = {};
        this.body = reflex ? remembering(body, this.asked) : body;
        this.run = run;
        this.reflex = reflex;
        this.disturbed = 0;
    }

    /** What the driver chose about creatures that this task is to carry out beside itself, as {do: 'hit' | 'round', ids, done}, or null. */
    get choice() {
        const choice = this.reflex?.chosen?.();
        return choice?.do === 'hit' || choice?.do === 'round' ? choice : null;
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
            if (!state.waiting_for) {
                const reaction = this.reflex?.react(state, this.reflex.level, this.reflex.fights);
                if (!reaction) return state;
                await this._react(reaction);
                continue;
            }
            // chat closes when the owner is done with it, but nobody may be there to close a menu the server opened
            if (state.waiting_for !== 'chat' && Date.now() - began > MENU_MS)
                throw new Error('A menu that you did not open is open in the game. The owner has to close it.');
        }
    }

    async _react(reaction) {
        const { run, asked, plain_body: body } = this;
        this.disturbed++;
        const { selected } = await body.inventory();
        this.check();
        await body.hold([]);
        if (body.state.screen) await body.closeScreen().catch(() => {}); // what was going on in it cannot go on, and says so
        const context = new TaskContext(body, run, { ...this.reflex, level: reaction.level, fights: reaction.name === 'kill' ? 'chosen' : true });
        const { text, end } = await reaction.run(context) ?? {};
        if (text && run.log.at(-1) !== text) run.log.push(text);
        // what a driver has chosen it may have done as often as it is due
        if (!reaction.chosen) run.reactions = [...run.reactions.filter(at => Date.now() - at < REACTIONS_MS), Date.now()];
        if (end || run.reactions.length >= MOST_REACTIONS) {
            run.failed = true;
            if (!run.reflex) run.log.push(end ? `So you broke off ${run.name}.` : `That happened too often, so you gave up ${run.name}.`);
            throw new Ended('ended');
        }
        await body.select(asked.slot ?? selected);
        if (asked.aim) await body[asked.aim[0]](...asked.aim[1]);
        await body.hold(...asked.hold ?? [[]]);
        this.check();
    }
}
