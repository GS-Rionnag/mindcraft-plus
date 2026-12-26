import { Worker } from 'node:worker_threads';
import { distance, flatDistance } from '../skills/look.js';
import { threatsTo } from '../skills/danger.js';
import { kindOf } from './kinds.js';
import { LETS_GO, canStop, HALTED, Halt, forTheWalker } from './leave.js';
import { LIMITS } from './limits.js';
import { KEYS, UNKNOWN } from './physics.js';

// Walks over dry ground by the calm planner (calm_planner.js), which thinks in a thread of its own (thinker.js). It knows
// neither water nor ladders nor doors nor stairs and is slow at deep edges, and says so: then the walker of travel.js gets the body past them.

export const SIZE = { width: 96, height: 64, length: 96 }; // the piece of world it plans in, in blocks
export const EDGE = 24; // blocks from its side at which it takes the next piece, if the goal is not in this one
const NO_NEARER = 60; // states without getting nearer, after which it gives up. With 160 it looked lost for eight seconds
const NO_WAY = 50; // and states in which it knows no way at all
const WEAK = 10; // half hearts below which it has no habits
const FOES_EACH = 5; // states from one look for foes to the next
const RUNS = 0.24; // blocks a state that nobody walks
const HUNGRY = 6; // food at which nobody can sprint
const NAMES = Object.keys(KEYS);

let thinker = null, walks = 0;

/** The thread, made at the first walk and kept. It keeps no program from ending. */
function thread() {
    if (!thinker) {
        thinker = new Worker(new URL('thinker.js', import.meta.url));
        thinker.setMaxListeners(20);
        thinker.on('error', error => {
            console.error('The calm planner failed:', error);
            thinker = null;
        });
        thinker.unref();
    }
    return thinker;
}

/** Gets the thread ready, which takes it a second or two. */
export const getReady = () => { thread(); };

/** Where the piece of world begins, in which both the body and what is ahead of it are. */
export function lowOf(state, goal) {
    const far = flatDistance(goal, state), ahead = far && Math.min(far / 2, 22) / far;
    return {
        x: Math.floor(state.x + (goal.x - state.x) * ahead - SIZE.width / 2),
        y: Math.floor(state.y - SIZE.height / 2 + Math.max(-16, Math.min(16, (goal.y - state.y) / 2))),
        z: Math.floor(state.z + (goal.z - state.z) * ahead - SIZE.length / 2),
    };
}

export const room = (low, at) => Math.min(at.x - low.x, low.x + SIZE.width - at.x, at.z - low.z, low.z + SIZE.length - at.z);

/** What the simulator takes a body to go on with. */
function speedOf(state, before) {
    if (!before || state.tick !== before.tick + 1) return {};
    const [x, z] = [state.x - before.x, state.z - before.z], drag = state.on_ground ? 0.546 : 0.91;
    return { vx: x * drag, vz: z * drag, sprinting: Math.hypot(x, z) > RUNS };
}

/** Why it cannot walk from here, or null. */
export function notByFoot({ in_water, climbing, food }) {
    return in_water ? 'in water' : climbing ? 'on a ladder' : food <= HUNGRY ? 'too hungry to sprint' : null;
}

/** Whether the calm planner should leave this place to the walker: it gets no nearer, sees no way or was hurt badly. */
export class Doubts {
    constructor(health) {
        this.health = health;
        this.anew();
    }

    /** The goal or the piece of world is another one now. */
    anew() {
        this.nearest = Infinity;
        this.since = this.lost = 0;
    }

    /** @param {number | null} left - the way that is left, null if it knows none  @returns {boolean} whether to give up */
    after(left, health) {
        this.lost = left === null ? this.lost + 1 : 0;
        if (left !== null && left < this.nearest - 1) [this.nearest, this.since] = [left, 0];
        else this.since++;
        return this.since > NO_NEARER || this.lost > NO_WAY || this.health - health >= this.health / 2;
    }
}

/** Asks the thread, while the walker has the body, whether the planner could go on from where it is (scout.js). */
export class Lookout {
    constructor(body, goal) {
        Object.assign(this, { body, goal, worker: thread(), ready: false });
        this.hears = (message) => { if (message.scout === this.id) this.ready = message.ready; };
        this.seen = ({ types, cells }) => this.worker.postMessage({ what: 'seen', types, cells });
        this.worker.on('message', this.hears);
        body.memory.on('seen', this.seen);
        this._begin();
    }

    _begin() {
        const { body, goal } = this;
        this.to = goal();
        this.low = lowOf(body.state, this.to);
        this.ready = false;
        this.id = ++walks;
        this.worker.postMessage({ what: 'scout', id: this.id, goal: this.to, box: { low: this.low, size: SIZE, cells: body.memory.box(this.low, SIZE, kindOf, UNKNOWN) } });
    }

    /** @returns {boolean} whether it could, by the last answer */
    after(state) {
        const { low, goal, to } = this, now = goal();
        if (distance(now, to) > 1.5 || room(low, now) < 4 && room(low, state) < EDGE || Math.abs(state.y - low.y - SIZE.height / 2) > 22) this._begin();
        const { tick, x, y, z, yaw } = state;
        this.worker.postMessage({ what: 'state', state: { tick, x, y, z, yaw } });
        return this.ready;
    }

    end() {
        this.worker.off('message', this.hears);
        this.body.memory.off('seen', this.seen);
        this.worker.postMessage({ what: 'scout_ends' });
    }
}

/**
 * @param {boolean} [options.going] - it was on its way already, so it does not look around before it goes.
 * @param {{tick, x, z}} [options.earlier] - its state before this one, by which it knows how fast it goes
 * @param {boolean} [options.edges] - whether it leaves edges to the walker
 * @param {boolean} [options.halts] - whether it leaves it to the walker when it comes to a halt
 * @param {function(): {x, y, z, radius}} goal - asked again and again, since what is walked to can move
 * body.calm.style is the name of a style (style.js), with body.calm.mood and body.calm.seed for its luck. None if there is none.
 * body.calm.how can hold other settings and another view for the planner, for the lab to compare.
 * @returns {Promise<{there: boolean, why?: string, stuck?: boolean, thinking?: Object}>} thinking: how long the ticks took it
 */
export async function calmWalk(ctx, goal, { going = false, earlier = null, edges = true, halts = true } = {}) {
    const { body } = ctx, { memory } = body, worker = thread(), id = ++walks;
    const { style: name, mood, seed: luck } = body.calm ?? {}, seed = Math.floor(Math.random() * 2 ** 31), style = name ? { name, mood, seed: (luck ?? seed) + id } : null;
    let foes = false, states = 0, before, wants = null, late = 0;
    let state = body.state ?? await ctx.nextState(), to = goal(), low = lowOf(state, to), failed = null, left = Infinity, walks_on = false, over = false, ended;
    const doubts = new Doubts(state.health), halt = new Halt(going);
    const box = () => ({ low, size: SIZE, cells: memory.box(low, SIZE, kindOf, UNKNOWN) });
    const thinking = new Promise(resolve => { ended = resolve; });
    const answer = (message) => {
        if (message.id !== id) return;
        if (message.ended) return ended(message.ended);
        if (over) return; // else the last steps came after it had let go, and it ran on for some blocks
        ({ left, walks: walks_on } = message);
        const { degrees_per_pixel: pixel = LIMITS.degrees_per_step } = state, pixels = (steps) => Math.round(steps * LIMITS.degrees_per_step / pixel);
        body.play(message.steps.map(({ keys, mouse, down }) => ({ keys: NAMES.filter(name => keys & KEYS[name]), right: pixels(mouse), down: pixels(down) })), message.from).catch(error => { failed ??= error; });
    };
    const gone = (error) => {
        failed ??= error;
        ended(null);
    };
    const seen = ({ types, cells }) => worker.postMessage({ what: 'seen', types, cells });
    worker.on('message', answer);
    worker.on('error', gone);
    memory.on('seen', seen);
    const result = { there: false, from: state.tick };
    try {
        worker.postMessage({ what: 'begin', id, box: box(), start: { ...state, ...speedOf(state, earlier) }, goal: to, how: { ...body.calm?.how, style }, going, seed });
        const { world, dimension } = state;
        for (;;) {
            result.why = failed ? failed.message : state.world !== world || state.dimension !== dimension ? 'in another world' : notByFoot(state);
            if (result.why) break;
            // what it leaves to the walker it brings to where one can stop
            const lets_go = canStop(memory, state, before) || late > LETS_GO;
            if (distance(state, to) > to.radius) wants = forTheWalker(memory, state, before, to, edges) ?? (lets_go ? null : wants);
            if (wants && lets_go) {
                result.why = wants;
                break;
            }
            late = wants ? late + 1 : 0;
            if (distance(state, to) <= to.radius && state.on_ground) {
                result.there = true;
                break;
            }
            if (doubts.after(left, state.health) && lets_go) {
                Object.assign(result, { why: 'it gets no nearer', stuck: true });
                break;
            }
            if (halts && halt.after(state, before, walks_on)) {
                result.why = HALTED;
                break;
            }
            const now = goal(), beyond = room(low, now) < 4;
            if (beyond && room(low, state) < EDGE || Math.abs(state.y - low.y - SIZE.height / 2) > 22) {
                [to, low] = [now, lowOf(state, now)];
                worker.postMessage({ what: 'move', box: box(), goal: to });
                doubts.anew();
            } else if (distance(now, to) > 1.5) {
                to = now;
                worker.postMessage({ what: 'move', goal: to });
                doubts.anew();
            }
            const { tick, x, y, z, yaw, pitch } = state;
            if (style && states++ % FOES_EACH === 0) foes = threatsTo(body, state).length > 0;
            worker.postMessage({ what: 'state', state: { tick, x, y, z, yaw, pitch, wary: foes || state.health < WEAK } });
            before = state;
            state = await ctx.nextState();
        }
    } finally {
        over = true;
        result.to = body.state?.tick;
        memory.off('seen', seen);
        worker.postMessage({ what: 'end' });
        if (body.has_control) await body.hold([]).catch(() => {});
        result.thinking = await thinking;
        if (style) result.style = style;
        worker.off('message', answer);
        worker.off('error', gone);
    }
    return result;
}
