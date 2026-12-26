import { appendFileSync, mkdirSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { EDGE, SIZE, calmWalk, lowOf, room } from '../calm/calm_walk.js';
import { kindOf } from '../calm/kinds.js';
import { UNKNOWN } from '../calm/physics.js';
import { HOTBAR, aim } from '../skills/hands.js';
import { distance, flatDistance } from '../skills/look.js';
import { CannotDig, digAll } from '../skills/mine.js';
import { check } from './check.js';
import { STUFF, carries, falls, isFree, objection, stuffOf } from './may_dig.js';
import { PRICES, priceTable } from './prices.js';

// The calm walk with digging in it. It walks to the place, stands, digs with the button held, and walks on. What to dig and
// whether to is thought out in a thread of its own (worker.js); here is what is done with the answer.

const ASK_EVERY = 10; // states between two questions, if something new was seen
const AT_STAND = 0.5; // blocks from where it wants to stand. All blocks of a job are within reach from there
const BACK = 0.3; // blocks behind the middle of the stand, so that it does not get under what it digs
const AT_WORK = 2; // blocks from the stand from which on it does not change its mind
const MOVED = 4; // blocks by which the goal may move before all is thought out anew
const MOST_FAILED = 2; // jobs broken off in one walk, after which it only walks
const COMES_BACK = 1000; // ms in which a block that comes back was put there by the server
const SETTLED = 150; // ms. A look at a block can have been on its way when it broke
const PROTECTED = 32; // blocks around one in which nothing is dug any more
const SHOWS = 12; // states to wait for what is behind a block to come into view
const AWAY = 4; // blocks it goes back from water or lava
const RESTS = 12; // states until it stands
const OFF = 0.4; // blocks from the place that are near enough
const CLOSE = 0.2; // the same in each direction, for a step
const STEPS = 30; // states for that
const TRAIL = 40; // places it remembers having walked over
const PERSON_MS = 1500; // since somebody was seen standing in the place

let worker = null, walks = 0;

function thread() {
    if (!worker) {
        worker = new Worker(new URL('worker.js', import.meta.url));
        worker.setMaxListeners(20);
        worker.on('error', error => {
            console.error('Thinking about digging failed:', error);
            worker = null;
        });
        worker.unref();
    }
    return worker;
}

/** Gets the thread ready, which takes it a second. */
export const getReady = () => { thread(); };

/** Whether it may dig here at all: only in the owner's own worlds, in survival, and by what it saw itself. */
export function mayWork({ body: { state, sees_all } }) {
    return !!state?.world?.startsWith('single:') && state.gamemode === 'survival' && !sees_all;
}

const middleOf = ([x, y, z]) => ({ x: x + 0.5, y, z: z + 0.5, radius: 0.8 });
/** The direction a job goes in, as [dx, dz]. */
const wayOf = ({ stand, exit }) => [Math.sign(exit[0] - stand[0]), Math.sign(exit[2] - stand[2])];
const placeOf = (job) => {
    const [dx, dz] = wayOf(job), { x, y, z } = middleOf(job.stand);
    return { x: x - dx * BACK, y, z: z - dz * BACK, radius: AT_STAND };
};
const same = (a, b) => `${a.stand} ${a.exit}` === `${b.stand} ${b.exit}`;

/** Why a job is broken off. */
class Dropped extends Error {
    constructor(message, { flees = false } = {}) {
        super(message);
        this.flees = flees;
    }
}

/** One walk. walk() goes to the goal, or as far as calmWalk would, and says the same. */
export class Works {
    constructor(ctx, goal) {
        const { body } = ctx, id = `works ${++walks}`;
        Object.assign(this, { ctx, body, goal, id, memory: body.memory, dug: [], struck: [], failed: 0 });
        this.job = null; // the job it is on its way to
        this.over = false; // whether it is done, and only its way is left
        this.question = 0;
        this.states = 0;
        this.asked = null; // {low, goal, learned, states}: what the thread was last told and asked
        this.trail = [];
        this.first = {}; // the ticks at which it first asked and heard the answer, for the log
        this.broke = new Map(); // when, by place
        this.at = (x, y, z) => stuffOf(this.memory.get(x, y, z));
        this.thread = thread();
        this.answer = (message) => { if (message.id === id) this._hear(message); };
        this.seen = ({ types, cells }) => this.thread.postMessage({ what: 'seen', types, cells });
        this.gone = () => { this.failed = Infinity; };
        // it need not stand and wait for that
        body.inventory().then(({ items }) => { this.table = priceTable(items.filter(({ slot }) => slot < HOTBAR).map(({ name }) => name)); }, this.gone);
        this.thread.on('message', this.answer);
        this.thread.on('error', this.gone);
        this.memory.on('learned', this.seen);
    }

    end() {
        this.memory.off('learned', this.seen);
        this.thread.off('message', this.answer);
        this.thread.off('error', this.gone);
        this.thread.postMessage({ what: 'end' });
    }

    async walk() {
        for (;;) {
            const { job } = this, going = this.states > 0, done = await calmWalk(this.ctx, () => this._heading(), { going });
            if (!this.job) {
                if (done.there && this._near(this.goal()) || !done.there) return done;
                continue; // it was on the way to a job that is off
            }
            if (this.job !== job && this._target() && !this._near(this._target())) {
                if (!done.there) return done;
                continue;
            }
            if (!done.there) {
                this._drop('it did not get there');
                return done;
            }
            if (!this._near(this._target())) continue;
            if (this.over) [this.job, this.over] = [null, false];
            else await this._work();
            this._ask();
        }
    }

    _target() {
        return this.job && (this.over ? middleOf(this.job.exit) : placeOf(this.job));
    }

    _near(to) {
        return distance(this.body.state, to) <= to.radius + 0.3;
    }

    /** Where the calm walk goes, which asks in every state. */
    _heading() {
        this.states++;
        const { state } = this.body, { asked } = this;
        if (state.on_ground && this.states % 5 === 0) {
            this.trail.push({ x: state.x, y: state.y, z: state.z });
            if (this.trail.length > TRAIL) this.trail.shift();
        }
        if (!asked || this.states - asked.states >= ASK_EVERY && this.memory.learned !== asked.learned) this._ask();
        return this._target() ?? this.goal();
    }

    _ask() {
        if (!this.table || this.failed >= MOST_FAILED || this._shut() || !this.body.state) return;
        const { state } = this.body, goal = this.goal(), { asked } = this;
        if (!asked || distance(goal, asked.goal) > MOVED || room(asked.low, state) < EDGE && room(asked.low, goal) < 4) {
            const low = lowOf(state, goal);
            this.asked = { low, goal: { ...goal } };
            const box = { low, size: SIZE, cells: this.memory.box(low, SIZE, kindOf, UNKNOWN), stuff: this.memory.box(low, SIZE, stuffOf, STUFF.UNSEEN) };
            this.thread.postMessage({ what: 'begin', id: this.id, box, goal: this.asked.goal, table: this.table });
            if (asked && this.job && !this.over) this.job = null; // it was for another goal
        }
        const { x, y, z } = state;
        this.first.asked ??= state.tick;
        Object.assign(this.asked, { learned: this.memory.learned, states: this.states, at: { x, y, z } });
        this.thread.postMessage({ what: 'ask', id: this.id, question: ++this.question, at: { x, y, z }, struck: this.struck, keep: this.job });
    }

    _hear({ question, plan, open, ms, round }) {
        if (round !== undefined) {
            if (this.job?.question === question) this.job.round = round;
            return;
        }
        this.first.answered ??= this.body.state.tick;
        if (question !== this.question) return;
        this.body.emit('works_thought', { open, ms, jobs: plan?.jobs ?? [] });
        if (this.over || this.working) return;
        const [next] = plan?.jobs ?? [];
        if (this.job) {
            if (next && same(next, this.job) || flatDistance(this.body.state, this._target()) < AT_WORK) return;
            this.job = null;
        }
        if (!next) return;
        // It has walked on meanwhile: that much less is left on foot, and to the job it may be further now. The job was better by
        // its habit at least, so up to there it still pays. Else it asks again from where it is
        const { state } = this.body, { at } = this.asked, stand = middleOf(next.stand);
        if (flatDistance(state, at) + flatDistance(state, stand) - flatDistance(at, stand) > PRICES.habit * PRICES.pace) this.asked.learned = null;
        else this.job = { ...next, question, plan_ticks: plan.ticks };
    }

    /** Whether a server put blocks back near here before. */
    _shut() {
        const { state } = this.body, mine = (this.body.protected ??= []).filter(({ world }) => world === state.world);
        return mine.length > 1 || mine.some(at => flatDistance(at, state) < PROTECTED);
    }

    _drop(why) {
        this.failed++;
        this.struck.push(this.job);
        this.job = null;
        this.over = false;
        this.why = why;
    }

    async _work() {
        const { job, body, ctx } = this, began = body.state.tick, blocks = [];
        let end = 'done', taken = 0;
        this.working = true;
        try {
            await this._showsGround(job);
            const wrong = check(this.at, [job], { planned: this._standsOn(job.stand) });
            if (wrong) throw new Dropped(wrong.why);
            await this._takesPlace(job);
            const { health } = body.state;
            await digAll(ctx, (state) => this._next(job, state, { began, health, blocks }), {
                any_tool: true,
                broke: ({ at, name }) => {
                    blocks.push([...at, name]);
                    this.dug.push({ at, name });
                    this.broke.set(at.join(), Date.now());
                },
            });
            taken = body.state.tick - began;
            await this._wayShows(job);
            this.over = true;
        } catch (error) {
            if (!(error instanceof Dropped || error instanceof CannotDig)) throw error;
            end = error.message;
            taken ||= body.state.tick - began;
            this._drop(end);
            if (error.flees) await this._back(job);
        } finally {
            this.working = false;
        }
        body.emit('works', { kind: job.kind, stand: job.stand, exit: job.exit, blocks, reckoned: Math.round(job.ticks), taken, end, way: Math.round(job.plan_ticks), round: job.round && Math.round(job.round), first: this.first });
    }

    /** Whether the body is on this place: the ground there carries, though nobody sees it under their own feet. */
    _standsOn([x, y, z]) {
        const { state } = this.body;
        return state.on_ground && Math.floor(state.x) === x && Math.floor(state.z) === z && Math.abs(state.y - y) < 0.3;
    }

    /** The plan can stand on ground that was not seen, at the foot of what is dug. */
    async _showsGround({ stand }) {
        const ground = [stand[0], stand[1] - 1, stand[2]];
        for (let n = 0; this.at(...ground) === STUFF.UNSEEN && !this._standsOn(stand) && n < SHOWS; n++) {
            if (n === 0) await this._lookAt(ground);
            await this.ctx.nextState();
        }
    }

    _lookAt([x, y, z]) {
        return aim(this.ctx, { x: x + 0.5, y: y + 1, z: z + 0.5, room: 0.4 });
    }

    /** Comes to rest, faces what it is to dig, and takes a small step if it slid past the place or under a block. */
    async _takesPlace(job) {
        const { ctx, body } = this, place = placeOf(job), [dx, dz] = wayOf(job);
        for (let state = body.state, before = null, n = 0; n < RESTS && (!before || distance(before, state) > 0.02); n++) [before, state] = [state, await ctx.nextState()];
        if (flatDistance(body.state, place) < OFF) return;
        if (!this._floorTo(place)) throw new Dropped('it stands beside the place');
        await body.aimAlong(Math.atan2(-dx, dz) * 180 / Math.PI, body.state.pitch);
        for (let n = 0; n < STEPS; n++) {
            const { x, z, yaw } = body.state, turn = yaw * Math.PI / 180, off = [place.x - x, place.z - z];
            const ahead = off[1] * Math.cos(turn) - off[0] * Math.sin(turn), left = off[0] * Math.cos(turn) + off[1] * Math.sin(turn);
            const keys = [...(ahead > CLOSE ? ['forward'] : ahead < -CLOSE ? ['back'] : []), ...(left > CLOSE ? ['left'] : left < -CLOSE ? ['right'] : [])];
            await body.hold(keys);
            if (!keys.length) return;
            await ctx.nextState();
        }
        await body.hold([]);
        if (flatDistance(body.state, place) > 1) throw new Dropped('it does not get to the place');
    }

    /** Whether there is level ground with nothing on it from here to a place. */
    _floorTo({ x, y, z }) {
        const { state } = this.body, level = Math.round(y), far = flatDistance(state, { x, z });
        if (far > 3 || Math.abs(state.y - y) > 0.3) return false;
        for (let s = 0; s <= far; s += 0.25) {
            const at = [Math.floor(state.x + (x - state.x) * s / far), level, Math.floor(state.z + (z - state.z) * s / far)];
            if (!isFree(this.at(...at)) || !isFree(this.at(at[0], level + 1, at[2])) || !carries(this.at, [at[0], level - 1, at[2]]) && !this._standsOn([at[0], level, at[2]])) return false;
        }
        return true;
    }

    /** Which blocks of a job are still to go, by what is seen now, or a reason to break it off. */
    async _next(job, state, { began, health }) {
        for (let i = 0; ; i++) {
            const now = this.body.state ?? state, left = [];
            let hidden = null;
            if (now.tick - began > 2 * job.ticks + 20) throw new Dropped('it takes too long');
            if (now.health < health) throw new Dropped('it was hurt');
            this._nobodyIn(job);
            for (const cell of job.cells) {
                const block = this.memory.get(...cell), stuff = stuffOf(block);
                const gone = Date.now() - (this.broke.get(cell.join()) ?? 0), old = block && block.seen_at < Date.now() - gone + SETTLED;
                // what it looked like before it broke says nothing
                if (stuff === STUFF.UNSEEN || !isFree(stuff) && gone < COMES_BACK && old) hidden ??= cell;
                if (stuff === STUFF.UNSEEN || isFree(stuff) || gone < COMES_BACK && old) continue;
                const no = objection(this.at, { cells: [cell], stand: job.stand });
                if (no) throw new Dropped(no, { flees: /^(water|lava) at/.test(no) });
                // sand comes down into the place, but nothing else comes back by itself
                if (gone < COMES_BACK && !falls(stuff)) {
                    this.body.protected.push({ world: now.world, x: cell[0], z: cell[2] });
                    throw new Dropped('a block came back');
                }
                left.push({ at: cell, name: block.name });
            }
            // water can come in where a block was
            for (const cell of job.cells) if ([STUFF.WATER, STUFF.LAVA].includes(this.at(...cell))) throw new Dropped('it runs in', { flees: true });
            if (left.length || !hidden) return left;
            if (i >= SHOWS) throw new Dropped(`(${hidden.join(', ')}) does not show`);
            await this.ctx.nextState();
        }
    }

    _nobodyIn({ cells }) {
        for (const { type, player, x, y, z, seen_at } of this.memory.entities) {
            if (type === 'item' || Date.now() - seen_at > PERSON_MS) continue;
            if (cells.some(cell => Math.abs(cell[0] + 0.5 - x) < 1 && Math.abs(cell[2] + 0.5 - z) < 1 && y < cell[1] + 1 && y + 2 > cell[1])) throw new Dropped(`${player ?? type ?? 'somebody'} stands there`);
        }
    }

    /** The floor behind what was dug could not be seen before. No foot goes there until it was. */
    async _wayShows({ stand, exit, kind }) {
        const far = Math.abs(exit[0] - stand[0]) + Math.abs(exit[2] - stand[2]), [dx, dz] = wayOf({ stand, exit });
        for (let i = 1; i < far; i++) {
            const floor = [stand[0] + dx * i, stand[1] - 1 + (kind === 'cut' ? i : 0), stand[2] + dz * i];
            for (let n = 0; this.at(...floor) === STUFF.UNSEEN && n < SHOWS; n++) {
                if (n === 4) await this._lookAt(floor);
                await this.ctx.nextState();
            }
            if (!carries(this.at, floor)) throw new Dropped(`nothing firm at (${floor.join(', ')})`);
        }
    }

    /** Back over ground it walked on, out of the way of what runs in. */
    async _back({ stand }) {
        const to = this.trail.findLast(at => flatDistance(at, middleOf(stand)) > AWAY);
        if (to) await calmWalk(this.ctx, () => ({ ...to, radius: 0.8 }), { going: true });
    }
}

/** One line for each job, to compare what was reckoned with what it took. */
export function logJob(folder, job) {
    mkdirSync(folder, { recursive: true });
    appendFileSync(`${folder}/works.jsonl`, JSON.stringify({ at: new Date().toISOString(), ...job }) + '\n');
}
