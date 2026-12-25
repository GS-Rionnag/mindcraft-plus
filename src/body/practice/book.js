import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { HURTS } from '../path/blocks.js';
import { Tunnel } from '../skills/tunnel.js';
import { readCards } from './card.js';
import { Hand } from './hand.js';
import { describe, readLimits } from './limits.js';
import { Notes, PLAIN, choose } from './notes.js';

// The book holds the cards, and gives each walk a Trick, which may add one key to those the walker holds. It decides only
// by what was seen, and by what the walker is doing. The walker does not know what a card says.

export const MODES = ['off', 'on', 'learn'];

const BESIDE = 0.45; // blocks from the middle of the body: its half width, 0.3, and what it may drift in a hop
const FRESH_MS = 12000; // seen longer ago than this somebody may have changed it. The mod sends what stays in view every 8 s
const TURNING = 20; // degrees between where it moves and where it wants to go
const RUNNING = 0.18; // blocks a tick
const GAP = 4; // states the card may not fit in the middle of a stretch
const SHORTEST = 3; // blocks of a stretch worth a note
const NEAR_MOB = 2; // blocks from which it can be in the way or push
const MOB_MS = 1500;
const NOT_FLAT = /(^|_)(bars|pane|chain|wall|fence|gate|trapdoor|door|rod|head|skull|candle)$/;

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const angle = (x, z) => Math.atan2(-x, z) * 180 / Math.PI;
const empty = (block) => block && block.top === undefined && !block.liquid && !block.climbable && !HURTS.has(block.name);
const full = (block) => block?.bottom === 0 && block.top === 1 && block.open === undefined && !HURTS.has(block.name) && !NOT_FLAT.test(block.name);

/**
 * Whether for some blocks along a direction the floor is level, nothing is in the way and the roof is as high as a card says.
 * @returns {string | null} what is not so, or null when it fits
 */
export function misfit(card, memory, { x, y, z }, way, now = Date.now()) {
    const feet = Math.floor(y + 0.01);
    const seen = (cx, cy, cz) => {
        const block = memory.get(cx, cy, cz);
        return block && now - block.seen_at < FRESH_MS ? block : undefined;
    };
    const wrong = (what, cx, cy, cz, d) => {
        const block = memory.get(cx, cy, cz);
        return `${what} ${block ? now - block.seen_at < FRESH_MS ? block.name : 'seen long ago' : 'not seen'} at ${d}`;
    };
    for (let d = 0; d <= card.ahead; d += 0.5) {
        const at = [x + way.x * d, z + way.z * d];
        const columns = new Set([[0, 0], ...[-BESIDE, BESIDE].flatMap(dx => [-BESIDE, BESIDE].map(dz => [dx, dz]))]
            .map(([dx, dz]) => `${Math.floor(at[0] + dx)},${Math.floor(at[1] + dz)}`));
        let first = true;
        for (const column of columns) {
            const [cx, cz] = column.split(',').map(Number);
            const middle = first;
            first = false;
            // a wall beside the way is the walker's business. It cannot be under a body that is there
            if (!middle && full(memory.get(cx, feet, cz))) continue;
            // what is behind a wall is out of reach, and the floor under it is never seen
            if (middle && d >= (card['wall ahead'] ?? Infinity) && [0, 1].some(up => full(seen(cx, feet + up, cz)))) return null;
            const where = middle ? '' : 'side ';
            if (!full(seen(cx, feet - 1, cz))) return wrong(`${where}floor`, cx, feet - 1, cz, d);
            // the block over its middle stops a jump, whatever is beside it
            if (middle && d <= (card['roof ahead'] ?? card.ahead) && !full(seen(cx, feet + card.roof, cz))) return wrong(`${where}roof`, cx, feet + card.roof, cz, d);
            for (let up = 0; up < (middle ? card.roof : 2); up++) if (!empty(seen(cx, feet + up, cz))) return wrong(`${where}space ${up}`, cx, feet + up, cz, d);
        }
    }
    return null;
}

export class Book {
    /**
     * @param {Object} options
     * @param {string} [options.mode] - off: walking is as if there were no book. on: a card is used wherever it fits.
     *   learn: plain walking and the cards take turns on each stretch, and the fastest is kept.
     * @param {boolean} [options.race] - go by the limits for a race, and not by those of a person.
     * @param {() => {person: Object, race: Object}} [options.limits] - what the hands can do. Asked for at every walk.
     * @param {Object} [options.corner] - how it takes the corners of a low tunnel, when not as in skills/tunnel.js. null: it steers as without a trick.
     * @param {string} [options.folder] - where the notes are kept.
     */
    constructor({ mode = 'off', race = false, limits = readLimits, cards = readCards(), corner, folder = null, random = Math.random } = {}) {
        this.cards = cards;
        this.corner = corner;
        this.folder = folder;
        this.notes = new Notes(folder);
        this.random = random;
        this.race = race;
        this.limits = limits;
        this.mode = 'off';
        this.set(mode);
    }

    set(mode) {
        if (!MODES.includes(mode)) throw new Error(`Tricks can be ${MODES.join(', ')}, not "${mode}".`);
        this.mode = mode;
    }

    /** What goes with one walk, or null when the book is shut. */
    open(ctx) {
        if (this.mode === 'off') return null;
        try {
            return new Trick(this, ctx);
        } catch (error) {
            console.error(`It walks without tricks: ${error.message}`);
            return null;
        }
    }

    /** What the hands can do now. Throws when the owner's file cannot be read. */
    hands() {
        try {
            return this.limits()[this.race ? 'race' : 'person'];
        } catch (error) {
            throw new Error(`human_limits.json cannot be used: ${error.message}`, { cause: error });
        }
    }

    /** What the last walk was like, for the tests and for whoever wants to know what it did. */
    _keep(walk) {
        this.last_walk = walk;
        if (!this.folder) return;
        try {
            mkdirSync(this.folder, { recursive: true });
            writeFileSync(path.join(this.folder, 'last_walk.json'), JSON.stringify(walk));
        } catch (error) {
            console.error('Could not write down the walk:', error.message);
        }
    }
}

class Trick {
    constructor(book, ctx) {
        this.book = book;
        this.ctx = ctx;
        this.learns = book.mode === 'learn';
        this.path = []; // a row for each state: x, y, z, and what disturbed it
        this.taps = [];
        this.runs = []; // stretches it was on: {stretch, ways, way, heading, first, last}
        this.run = null;
        this.card = null; // the one that fits now
        const limits = book.hands();
        this.hands = describe(limits);
        this.hand = new Hand(book.random, limits);
        const [card] = book.cards.filter(({ roof, key }) => roof === 2 && key === 'jump');
        this.tunnel = card && book.corner !== null ? new Tunnel(card.roof, book.corner) : null;
        this.waited = ctx.waited;
        this.reasons = {}; // why no card fitted, and in how many states
    }

    /** To be called with every new state, before the walker acts on it. */
    see(walker) {
        const { state, velocity, speed } = walker;
        this.decided = false;
        this.hand.tick();
        const disturbed = this._disturbed(state, walker.memory);
        if (disturbed === 'chat') this.hand.letGo();
        this.path.push([state.x, state.y, state.z, disturbed]);
        this.health = state.health;
        this.on_ground = state.on_ground;
        const way = speed > RUNNING ? { x: velocity.x / speed, z: velocity.z / speed } : null;
        const turning = way && (walker.may_tap === undefined ? this._turning(walker, way) : !walker.may_tap);
        const fitting = way && !state.in_water && !turning
            ? this.book.cards.filter(card => state.food > card.food && !card['not in'].includes(state.gamemode) && !this._note(misfit(card, walker.memory, state, way))) : [];
        if (turning) this._note('turning');
        this._follow(walker, fitting, way);
        const chosen = this.run && this.run.way !== PLAIN ? this.run.way : null;
        this.card = fitting.find(card => card.name === chosen) ?? null;
    }

    _note(reason) {
        if (reason) this.reasons[reason] = (this.reasons[reason] ?? 0) + 1;
        return reason;
    }

    /** Whether it is on its way round a corner: where it moves is then not where it is going. */
    _turning({ moves, index, state }, way) {
        const to = moves[index]?.to;
        if (!to) return true;
        const off = { x: to[0] + 0.5 - state.x, z: to[2] + 0.5 - state.z };
        return Math.hypot(off.x, off.z) > 1 && Math.abs(wrap(angle(off.x, off.z) - angle(way.x, way.z))) > TURNING;
    }

    _disturbed(state, memory) {
        if (this.ctx.waited !== this.waited) {
            this.waited = this.ctx.waited;
            return 'chat';
        }
        const now = Date.now();
        const close = memory.entities.some(entity => now - entity.seen_at < MOB_MS && Math.hypot(entity.x - state.x, entity.z - state.z) < NEAR_MOB && Math.abs(entity.y - state.y) < 3 && entity.height > 0.3);
        if (close) return 'mob';
        return state.health < this.health ? 'hurt' : null;
    }

    // ---- which stretch it is on ----

    _follow({ state }, fitting, way) {
        const t = this.path.length - 1;
        if (this.run) {
            if (fitting.length) this.run.last = t;
            const { stretch, heading } = this.run;
            const over = stretch ? (state[heading.axis] - stretch.to) * heading.sign >= 0 : false;
            const away = way && (heading.axis === 'x' ? way.x : way.z) * heading.sign < 0.5;
            if (over || away || t - this.run.last > GAP) this.run = null;
        }
        if (this.run || !fitting.length) return;
        const axis = Math.abs(way.x) > Math.abs(way.z) ? 'x' : 'z';
        const heading = { axis, sign: Math.sign(way[axis]) };
        const ways = [PLAIN, ...fitting.map(card => card.name)];
        this.place ??= this.learns ? this.book.notes.place(state.world, state.dimension) : null;
        const stretch = this.place && this.book.notes.find(this.place, state, heading);
        const before = this.runs.at(-1);
        // it fits again on the stretch it was on just now: the same try goes on
        const same = before && before.stretch && before.stretch === stretch;
        this.run = same ? before : { stretch, heading, first: t, way: !this.learns ? ways[1] : stretch ? choose(stretch, ways, this.hands) : PLAIN };
        this.run.last = t;
        if (!same) this.runs.push(this.run);
    }

    // ---- the key ----

    /** The keys to hold: those the walker wants, and one more while a card has it down. */
    keys(wanted) {
        const { card, hand } = this;
        if (!wanted.includes('sprint') || wanted.includes('jump')) {
            hand.letGo();
            return wanted;
        }
        if (!this.decided) {
            this.decided = true;
            if (card) {
                this.key = card.key;
                hand.beat(card, this.on_ground);
            }
            const before = hand.pressed;
            this.held = hand.holds(!!card);
            if (this.held && before === null) {
                const [x, y, z] = this.path.at(-1);
                this.taps.push({ t: this.path.length - 1, x, y, z, down: hand.release - hand.now, off: hand.off });
            }
        }
        return this.held && hand.pressed !== null ? [...wanted, this.key] : wanted;
    }

    // ---- what comes of it ----

    /** The walk is over. @param {boolean} finished - false when it was cut off */
    close(finished) {
        const runs = this.runs.map(run => this._result(run, finished));
        if (this.place && runs.some(run => run)) {
            try {
                this.book.notes.save(this.place);
            } catch (error) {
                console.error('Could not keep the notes:', error.message);
            }
        }
        this.book._keep({ at: Date.now(), mode: this.book.mode, hands: this.hands, finished, taps: this.taps, runs: runs.filter(run => run), states: this.path.length, reasons: this.reasons });
    }

    /** Times a run over exactly the blocks of its stretch, so that all runs of it can be compared. */
    _result(run, finished) {
        const { heading, way } = run;
        const { axis, sign } = heading;
        // which way counts as forward, so that numbers go up along it
        const along = (row) => row[axis === 'x' ? 0 : 2] * sign;
        let { stretch } = run;
        const [first, last] = [this.path[run.first], this.path[run.last]];
        if (!stretch) {
            const from = Math.ceil(along(first)), to = Math.floor(along(last));
            if (to - from < SHORTEST) return null;
            const place = { axis, sign, from: from * sign, to: to * sign, side: first[axis === 'x' ? 2 : 0], y: Math.floor(first[1] + 0.01) };
            stretch = this.place ? this.book.notes.add(this.place, place) : { ...place, out: [], runs: [] };
        }
        // when it went through the plane at the beginning and the one at the end, between two states
        const crossed = (plane, from) => {
            for (let t = Math.max(from, 1); t < this.path.length; t++) {
                const [a, b] = [along(this.path[t - 1]), along(this.path[t])];
                if (a < plane && b >= plane) return t - 1 + (plane - a) / (b - a);
            }
            return null;
        };
        const begin = crossed(stretch.from * sign, run.first - 25);
        const end = begin === null ? null : crossed(stretch.to * sign, Math.ceil(begin));
        if (begin === null) return null; // it set out in the middle of it
        const rows = this.path.slice(Math.floor(begin), end === null ? undefined : Math.ceil(end) + 1);
        const seen = rows.map(row => row[3]).filter(what => what);
        const mob = seen.includes('mob');
        let disturbed = !finished && end === null ? 'it was stopped' : mob ? 'a mob was near' : seen.includes('chat') ? 'a chat or menu was open' : end === null ? 'it went another way' : undefined;
        if (seen.includes('hurt') && !mob) {
            disturbed ??= 'it was hurt';
            // nobody else did that: the trick is not used here any more
            if (way !== PLAIN && !stretch.out.includes(way)) stretch.out.push(way);
        }
        const result = { way, ticks: end === null ? null : Math.round((end - begin) * 100) / 100, ...disturbed && { disturbed }, hands: this.hands, at: Date.now() };
        this.book.notes.write(stretch, result);
        return { ...result, from: stretch.from, to: stretch.to, axis, sign, side: stretch.side, y: stretch.y };
    }
}
