// Plans on the way: in every tick it changes its plan for the next second at random some hundreds of times, tries each
// change in the simulator (physics.js), and keeps what brings it nearer to the goal for less. Its hands are a person's. It
// was made in lab/movement, where README.md tells how.

import { Fingers, Wrist } from './hands.js';
import { readJudge } from './judge.js';
import { LIMITS } from './limits.js';
import { random } from './luck.js';
import { AIR, KEYS, NOT_FOR_FEET, Player, UNKNOWN } from './physics.js';

export const PLAN = {
    ahead: 22, // ticks it plans
    tries: 300, // plans it tries in a tick
    keeps: 8, // plans it keeps from tick to tick
    judge: true, // ends of plans by what the learner found out (judge.js), and not by the way that is left alone
    widest: 90, // degrees it may turn the view by in one change
    slips: 6, // times it tries a plan before it keeps it with hands that slip, if it has such hands
    slips_near_holes: 24, // and one that comes near a hole. With 6 a plan that falls once in ten times looked safe in half of the checks
    tries_near_holes: 120, // plans it tries then, since each takes longer
    work: 900, // times at most that it plays a plan through in a tick, slips and all, so that no tick takes much longer than others
    pace: 0.3, // blocks a tick it reckons with for the way that is left after the plan
};
const ALL = Object.values(KEYS);

const STEP = LIMITS.degrees_per_step;
const REACH = 9, WIDE = 2 * REACH + 1; // blocks around the body in which it looks for holes
const DEEP = 3; // blocks down with nothing to stand on make a hole

/** A player at the start of a course, which can be in the middle of a run. */
export function newPlayer({ blocks, start }) {
    const { vx = 0, vz = 0, sprinting = false } = start;
    return Object.assign(new Player(blocks, start), { vx, vz, sprinting });
}

export class Planner {
    constructor(course, way, { seed = 1, allowed = 127, settings = PLAN, delay = LIMITS.reaction_ticks, limits = LIMITS, view = LIMITS, later = 0, unsteady = null, mouse = null } = {}) {
        Object.assign(this, { course, way, settings, delay, later, unsteady, mouse });
        this.chance = random(seed);
        this.table = settings.table ?? (settings.judge ? readJudge() : null);
        this.bits = ALL.filter(bit => bit & allowed);
        this.fingers = new Fingers(limits);
        this.wrist = new Wrist(course.start.yaw, view);
        this.known = newPlayer(course); // as it was when it was last seen, which is `delay` ticks ago
        this.now = newPlayer(course); // as it must be by now
        this.trial = newPlayer(course);
        this.seen = [];
        this.astray = 0; // ticks after which it was not where it had reckoned
        this.did = []; // what the hands were told in each tick, keys and mouse steps, and what the fingers did
        this.holes = new Uint8Array(WIDE * WIDE); // the columns around that are holes, or next to one
        const blank = () => ({ keys: new Uint8Array(settings.ahead), yaw: new Float32Array(settings.ahead).fill(course.start.yaw) });
        this.group = Array.from({ length: settings.keeps }, () => { let plan = blank(); for (let i = 0; i < 6; i++) plan = this._change(plan); return plan; });
        this.out = { keys: 0, mouse: 0 };
        this.last = null; // the plan it goes by
    }

    /**
     * @param {{x: number, y: number, z: number, yaw: number}} state - as it is after tick t - 1. Used only after the delay
     * @param {() => boolean} [late] - whether tick t is over by now
     */
    act(t, state, late = null) {
        this._sense(t, state);
        this._prepare(t);
        const before = this.next;
        this.next = this.waits ? { keys: [0], yaw: [this.wrist.yaw] } : this._choose();
        // while it thought the tick went by, and the hands did what ahead() had said
        const was_late = before && late?.();
        const out = this._do(was_late ? before : this.next);
        this._finish(t, out, was_late);
        return out;
    }

    /** Plans to try in every tick, whatever chance brings. */
    _plain() {
        return [];
    }

    /** For who needs more than keys and turns: before it chooses, and after. */
    _prepare() {}
    _finish() {}

    /** For a tick that is over already: it did what the plan from before says. */
    skip(t, state) {
        this._sense(t, state);
        return this._do(this.next);
    }

    /** What the hands will do in the next ticks if it does not think again. Nothing changes by asking. */
    ahead(count) {
        const { next, later } = this, fingers = this.fingers.copy(), wrist = Object.assign(Object.create(Wrist.prototype), this.wrist);
        const unsteady = this.unsteady?.twin(), mouse = this.mouse?.twin();
        return Array.from({ length: count }, (_, i) => {
            const wish = next.yaw[Math.min(i, next.yaw.length - 1)], steps = next.soft ? wrist.follow(wish) : wrist.tick(wish), keys = fingers.tick(next.keys[Math.min(i, next.keys.length - 1)]);
            return { keys: unsteady ? unsteady.tick(keys) : keys, mouse: mouse ? mouse.tick(steps) : steps };
        });
    }

    /** Works out where it must be by now, from what it saw some ticks ago and what it told its hands since. */
    _sense(t, { x, y, z, yaw }) {
        const { known, now, seen, did, group, wrist, mouse } = this;
        seen.push({ x, y, z, yaw });
        const last = t - this.delay; // the newest it can know about
        if (last > 0) {
            const at = seen[last];
            known.tick(did[last - 1].really, at.yaw - known.yaw);
            // it went otherwise than reckoned
            if (Math.abs(at.x - known.x) + Math.abs(at.y - known.y) + Math.abs(at.z - known.z) > 0.01) {
                this.astray++;
                this._correct(at, seen[last - 1]);
            }
        }
        Object.assign(now, known);
        for (let i = Math.max(0, last); i < t; i++) now.tick(did[i - this.later]?.keys ?? 0, (did[mouse ? i - 1 : i]?.mouse ?? 0) * STEP);
        if (!mouse) return;
        // the view is not quite where the hand was told to bring it. The plans go on from where it is: whether that is
        // worth another movement is for the score to say
        const off = now.yaw + (did[t - 1]?.mouse ?? 0) * STEP - wrist.yaw;
        if (Math.abs(off) < 0.001) return;
        wrist.yaw += off;
        for (const plan of group) for (let i = 0; i < plan.yaw.length; i++) plan.yaw[i] += off;
        if (this.next && !group.includes(this.next)) this.next.yaw = this.next.yaw.map(way => way + off);
    }

    _do(best) {
        const { out, group } = this, steps = best.soft ? this.wrist.follow(best.yaw[0]) : this.wrist.tick(best.yaw[0]);
        this.told = this.fingers.tick(best.keys[0]);
        const before = { unsteady: this.unsteady?.twin(), mouse: this.mouse?.twin() };
        out.mouse = this.mouse ? this.mouse.tick(steps) : steps;
        out.keys = this.unsteady ? this.unsteady.tick(this.told) : this.told;
        // it feels what its fingers really did, but as late as everything else
        this.did.push({ keys: this.told, really: out.keys, mouse: steps, before });
        const old = this.did[this.did.length - 2 - this.delay];
        if (old) old.before = null;
        for (const plan of best.soft ? [...group, best] : group) {
            // the end of a plan stays as it was for one more tick
            plan.keys.copyWithin(0, 1);
            plan.yaw.copyWithin(0, 1);
        }
        return out;
    }

    /**
     * Where it may be by now, if the fingers slipped in the ticks it has not seen yet, and those fingers. A try with slips
     * starts there: from where it reckoned to be it stood safely at an edge, and was 0.2 blocks further and falling.
     */
    _start(luck) {
        const { starts, did, delay, known } = this, t = did.length, from = Math.max(0, t - delay), one = random(this.luck + luck), two = random(this.luck + luck + 5000);
        if (!from || !this.settings.astray || !this.unsteady) return { player: this.now, unsteady: this.unsteady?.copy(one), mouse: this.mouse?.copy(two) };
        let start = starts[luck];
        if (!start) {
            const { before } = did[from], unsteady = before.unsteady.copy(one), mouse = before.mouse?.copy(two), player = Object.assign(newPlayer(this.course), known);
            for (let i = from; i < t; i++) player.tick(unsteady.tick(did[i].keys), (mouse ? mouse.tick(did[i].mouse) : did[i].mouse) * STEP);
            start = starts[luck] = { player, unsteady, mouse };
        }
        return { player: start.player, unsteady: start.unsteady.copy(one), mouse: start.mouse?.copy(two) };
    }

    /** Marks the columns around the body where one falls, and those next to them. */
    _findHoles() {
        const { holes, now, course: { blocks } } = this;
        if (now.on_ground || this.level === undefined) this.level = now.y;
        const feet = Math.floor(this.level + 0.5), low_x = Math.floor(now.x) - REACH, low_z = Math.floor(now.z) - REACH;
        this.corner = [low_x, low_z];
        this.any_hole = false;
        holes.fill(0);
        for (let i = 0; i < WIDE; i++) for (let j = 0; j < WIDE; j++) {
            let y = feet, kind;
            while ((kind = blocks.get(low_x + i, y, low_z + j)) === AIR && y > feet - DEEP - 1) y--;
            // nothing is known of it, or there is ground
            if (kind !== AIR && kind !== NOT_FOR_FEET && !(kind === UNKNOWN && y < feet - 1)) continue;
            this.any_hole = true;
            for (let a = Math.max(0, i - 1); a <= Math.min(WIDE - 1, i + 1); a++) for (let b = Math.max(0, j - 1); b <= Math.min(WIDE - 1, j + 1); b++) holes[a * WIDE + b] = 1;
        }
    }

    _nearHole(x, z) {
        const i = Math.floor(x) - this.corner[0], j = Math.floor(z) - this.corner[1];
        return i >= 0 && j >= 0 && i < WIDE && j < WIDE && this.holes[i * WIDE + j] === 1;
    }

    /** Tries changes to its plans. @returns the plan to go by */
    _choose() {
        const { settings, group, chance } = this;
        this.luck = Math.floor(chance() * 1e9);
        this.least = Infinity;
        this.work = 0;
        this.risky = false;
        this.order = Array.from({ length: Math.max(settings.slips, settings.slips_near_holes) }, (_, i) => i);
        this._findHoles();
        this.starts = [];
        for (const plan of group) plan.score = this._rate(plan, Infinity);
        // to let go of everything has to be among them. At an edge all its plans had gone bad at once, that one did not come up by
        // chance, and it jumped down six blocks with the least bad of the others
        if (settings.stops && this.any_hole) this._offer({ keys: new Uint8Array(settings.ahead), yaw: new Float32Array(settings.ahead).fill(this.wrist.yaw) });
        for (const plan of this._plain()) this._offer(plan);
        for (let i = group.length; i < (this.risky ? settings.tries_near_holes : settings.tries) && this.work < settings.work && !(this.until && performance.now() > this.until); i++) {
            const [a, b] = [group[Math.floor(chance() * group.length)], group[Math.floor(chance() * group.length)]];
            this._offer(this._change(a.score < b.score ? a : b));
        }
        let best = group.reduce((a, b) => b.score < a.score ? b : a);
        // another plan that is as good is no reason to turn round: the hands went to and fro between the two
        if (this.last && best.score > this.last.score - (settings.keep ?? 0)) best = this.last;
        this.last = settings.keep ? best : null;
        if (this.last && !group.includes(best)) group[group.reduce((worst, plan, i) => plan.score > group[worst].score ? i : worst, 0)] = best;
        return best;
    }

    /** Keeps a plan in the place of the worst one, if it is better. */
    _offer(plan) {
        const { group } = this;
        let worst = 0;
        for (let j = 1; j < group.length; j++) if (group[j].score > group[worst].score) worst = j;
        plan.score = this._rate(plan, group[worst].score);
        if (plan.score <= group[worst].score) group[worst] = plan;
    }

    _correct(at) {
        [this.known.x, this.known.y, this.known.z] = [at.x, at.y, at.z];
    }

    /** Ticks to the goal if it did this. With hands that slip, a plan that needs every key on time is no good plan. */
    _rate(plan, limit) {
        const { settings, order } = this;
        this.close = false;
        this.work++;
        const steady = this._try(plan);
        this.least = Math.min(this.least, steady);
        if (!this.unsteady || !settings.slips || steady > limit) return steady;
        const slips = this.close ? settings.slips_near_holes : settings.slips;
        if (limit === Infinity && plan === (this.next ?? plan)) this.risky = this.close;
        let sum = 0;
        for (let i = 0; i < slips; i++) {
            const luck = order[i], one = this._try(plan, luck); // the same luck for all plans, or the luckiest wins
            sum += one;
            this.work++;
            // the luck that made this one fall is likely to do so to the next, so that comes first from now on
            if (one > steady + 40 && i) order.splice(0, 0, order.splice(i, 1)[0]);
            // even if all the others go as well as anything did in this tick, it will not be kept
            const at_best = sum + (slips - 1 - i) * Math.max(0, this.least - 3);
            if (at_best > limit * slips) return at_best / slips;
        }
        return sum / slips;
    }

    /** The same changes as in learn.js. */
    _change(plan) {
        const { chance, bits } = this, { ahead } = this.settings;
        const keys = plan.keys.slice(), yaw = plan.yaw.slice();
        if (this.along !== undefined && chance() < this.settings.along) {
            // looks along the way and walks there. From the way backwards that takes three changes at once, none of use alone
            const from = Math.floor(chance() * chance() * ahead), off = (chance() - 0.5) * (chance() - 0.5) * 160;
            for (let t = from; t < ahead; t++) [keys[t], yaw[t]] = [keys[t] & ~(KEYS.back | KEYS.left | KEYS.right) | KEYS.forward, this.along + off];
            return { keys, yaw };
        }
        const piece = (longest) => Math.max(1, Math.round(Math.exp(chance() * Math.log(longest))));
        for (let i = 0, times = 1 + Math.floor(chance() * 3); i < times; i++) {
            const from = Math.floor(chance() * ahead), what = chance();
            if (this.settings.quiet && chance() < this.settings.quiet) {
                // hands that go on as they are. Changes only ever add something, and a view that rests was never tried
                const to = chance() < 0.5 ? ahead : Math.min(ahead, from + 1 + piece(ahead));
                if (what < 0.4) keys.fill(keys[from], from, to);
                else yaw.fill(what < 0.7 ? yaw[from] : yaw[to - 1], from, to);
            } else if (what < 0.55) {
                const bit = bits[Math.floor(chance() * bits.length)], down = chance() < 0.5;
                for (let t = from, to = Math.min(ahead, from + piece(ahead)); t < to; t++) keys[t] = down ? keys[t] | bit : keys[t] & ~bit;
            } else if (what < 0.8) {
                const to = chance() < 0.5 ? ahead : Math.min(ahead, from + piece(ahead));
                const by = (chance() < 0.5 ? -1 : 1) * 0.15 * Math.exp(chance() * Math.log(this.settings.widest / 0.15));
                for (let t = from; t < to; t++) yaw[t] += by;
            } else {
                const by = piece(20), [to, start] = what < 0.9 ? [from + by, from] : [from, from + by];
                keys.copyWithin(to, start);
                yaw.copyWithin(to, start);
            }
        }
        return { keys, yaw };
    }
}

/** The part of the last tick after which the middle of the body was in the goal, or -1. */
export function arrival(goal, x, z, player) {
    let first = 0, last = 1;
    for (const [from, to, low, high] of [[x, player.x, goal.x1, goal.x2], [z, player.z, goal.z1, goal.z2]]) {
        const step = to - from;
        if (Math.abs(step) < 1e-12) {
            if (from < low || from > high) return -1;
        } else {
            const a = (low - from) / step, b = (high - from) / step;
            first = Math.max(first, Math.min(a, b));
            last = Math.min(last, Math.max(a, b));
        }
    }
    return first <= last ? first : -1;
}
