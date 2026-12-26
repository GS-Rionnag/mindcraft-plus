// Where the eyes are on the screen, apart from the crosshair, and from when on they know what they looked for. The head turns
// by itself; this only follows it. In other places "eyes" means the camera, so here it is called the gaze.

export const STATE_MS = 50;
const REMEMBERED = 12; // states, to work out when something came onto the screen
const SCREEN = 9 / 16; // how high the screen is for its width
const FLIGHT = { ms: 29, ms_per_degree: 2.45 }; // a jump of the eyes. Between the fits that were published
const LEADS_AFTER = 150; // ms with nothing noticed, until the eyes go to the side the head will turn to. They are ahead of it by 60 to 200
const RIDES_MS = 250; // on one place while the head turns, then they jump ahead again
const FOLLOWS = 50; // degrees a second at the eye that they can keep up with. What goes by faster slips away. With 75 they were
// past the middle of the screen before the next jump, and a person keeps them on the side they turn to
const TOLD_EVERY = 200; // ms. A creature on the screen is told of every 4 ticks, and in every one while the head turns
const GONE = 100; // ms without that, until it counts as gone
const PART_SEEN = 0.9; // blocks from the middle of a thing to its corner. That much of it is seen before its middle is

const RADIANS = Math.PI / 180;
export const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
export const yawOf = (from, { x, z }) => Math.atan2(from.x - x, z - from.z) / RADIANS;
const away = (from, { x, y, z }) => Math.hypot(x - from.x, y - from.eye, z - from.z);

/** The parts of a way {x, y, z} from the eye to the right, up and ahead, as the head is in a state. */
function parts(state, { x, y, z }) {
    const yaw = state.yaw * RADIANS, pitch = state.pitch * RADIANS;
    const level = z * Math.cos(yaw) - x * Math.sin(yaw);
    return { right: -x * Math.cos(yaw) - z * Math.sin(yaw), up: y * Math.cos(pitch) + level * Math.sin(pitch), ahead: level * Math.cos(pitch) - y * Math.sin(pitch) };
}

const wayTo = (state, point) => ({ x: point.x - state.x, y: point.y - state.eye, z: point.z - state.z });
const wayAlong = ({ yaw, pitch }) => ({ x: -Math.sin(yaw * RADIANS) * Math.cos(pitch * RADIANS), y: -Math.sin(pitch * RADIANS), z: Math.cos(yaw * RADIANS) * Math.cos(pitch * RADIANS) });

/** Whether any of a thing with its middle at a point is on the screen, or almost. */
export function onScreen(state, point) {
    const { right, up, ahead } = parts(state, wayTo(state, point));
    const across = Math.tan(state.half_view * RADIANS) * (ahead + PART_SEEN);
    return ahead + PART_SEEN > 0 && Math.abs(right) <= across + PART_SEEN && Math.abs(up) <= across * SCREEN + PART_SEEN;
}

/** How many degrees from the middle of the view something is that lies this part of the way from there to the edge. */
export const partOfScreen = (half_view, part) => Math.atan(part * Math.tan(half_view * RADIANS)) / RADIANS;

/**
 * The gaze during one search. It counts in states and not by the clock, and gets each one.
 *
 * What is wanted and on the screen is noticed out of the corner of the eye. The hand brakes the head a reaction later. The
 * eyes start for it a little before that, fly there, and rest on it until it is clear what it is: only then is it known. All
 * three count from when the thing came onto the screen, also when it was told of late.
 */
export class Gaze {
    /** @param {Object} person - the numbers of human_limits.json. */
    constructor(person, random = Math.random) {
        this.person = person;
        this.random = random;
        this.now = 0; // ms, at the last state
        this.states = []; // the last ones, each {yaw, half_view, at}
        this.things = new Map(); // what was noticed: key: {key, thing, kind, told, on_since, remembered, known, brakes}
        this.kinds = new Set(); // of which one is known. The others look the same
        this.on = null; // what the eyes are on or on the way to: {entry, lands, knows}
        this.free = 0; // from when on they can start for the next
        this.way = 0; // the side to look ahead on: 1 for right, -1 for left, 0 for not yet
        this.rests = null; // {yaw, pitch} in the world, where they are while they are on nothing
        this.rides = 0; // since when they are there
        this.leads = false; // whether that is ahead of the head
        this.turns = false; // whether the head goes round
        this.quiet = 0; // since when nothing was noticed
        this.looks = 0; // places they went to
    }

    /**
     * Something wanted is on the screen, or was a moment ago.
     * @param {string} kind - what it looks like. When one is known, others are known as soon as they are noticed.
     * @param {boolean} [remembered] - it was known to be there before the search. The eyes go there at once.
     */
    tell(key, thing, kind, remembered = false) {
        const entry = this.things.get(key);
        if (entry) Object.assign(entry, { thing, told: this.now });
        else this.things.set(key, { key, thing, kind, told: this.now, on_since: null, remembered, known: false, brakes: null });
    }

    /** It is not there any more. */
    drop(key) {
        if (this.on?.entry.key === key) this.on = null;
        this.things.delete(key);
    }

    /** Forgets what was noticed, but not where the eyes are and what they have seen the like of. */
    clear() {
        this.things.clear();
        this.on = null;
        this.quiet = this.now;
        this.states = [];
    }

    get known() {
        return [...this.things.values()].filter(({ known }) => known);
    }

    /** Whether something on the screen is noticed and not yet known. */
    get busy() {
        return [...this.things.values()].some(entry => !entry.known && (entry.on_since === null || this._shows(entry)));
    }

    /**
     * What the hand brakes for at this state, or null: first what the eyes are after, then the nearest.
     * @param {number} late - ms until the head does what is asked now.
     */
    brakeFor(late) {
        const due = [...this.things.values()].filter(({ brakes }) => brakes !== null && brakes <= this.now + late + STATE_MS / 2);
        return due.find(entry => entry === this.on?.entry) ?? due.sort((a, b) => this._away(a) - this._away(b))[0] ?? null;
    }

    /** Goes on to a new state. */
    state(state) {
        this.now += STATE_MS;
        this.last = state;
        this.states.push({ yaw: state.yaw, half_view: state.half_view, at: this.now });
        if (this.states.length > REMEMBERED) this.states.shift();
        this.rests ??= { yaw: state.yaw, pitch: state.pitch };
        for (const [key, entry] of this.things) if (this._untold(entry) > GONE) this.drop(key);
        for (const entry of this.things.values()) if (entry.on_since === null) this._noticed(entry);
        // what is over before the next state is done in this one, so that no time is rounded but the last
        while (this._look());
        if (!this.on) this._wait(state);
    }

    _noticed(entry) {
        const { person } = this;
        // a creature may have walked out from behind something
        entry.on_since = Math.max(this._since(entry.thing.point), entry.thing.entity ? entry.told - TOLD_EVERY : 0);
        const vary = (by) => (this.random() * 2 - 1) * by;
        entry.brakes = entry.on_since + person.look_reaction_ms + vary(person.look_reaction_varies_ms);
        entry.rest = Math.max(0, person.eyes_know_ms + vary(person.eyes_know_varies_ms));
        if (this.kinds.has(entry.kind) && this._shows(entry)) entry.known = true;
    }

    /** When a point came onto the screen, between two states if need be. */
    _since(point) {
        const inside = ({ yaw, half_view }) => half_view - Math.abs(wrap(yawOf(this.last, point) - yaw));
        const { states } = this;
        const before = states.findLastIndex((state, i) => i < states.length - 1 && inside(state) < 0);
        if (before < 0) return states[0].at;
        const [out, into] = [inside(states[before]), Math.max(inside(states[before + 1]), 0)];
        return states[before].at + STATE_MS * out / (out - into);
    }

    /** For how many ms a creature was not told of when it should have been. A block is told of once, and stays. */
    _untold({ thing, told }) {
        return thing.entity ? this.now - told - (this.turns ? STATE_MS : TOLD_EVERY) : 0;
    }

    _shows({ thing }) {
        return onScreen(this.last, thing.point);
    }

    _away({ thing }) {
        return away(this.last, thing.point);
    }

    /** Lets the eyes do the next thing that is due. @returns {boolean} whether there was one. */
    _look() {
        if (this.on) {
            const { entry, knows } = this.on;
            if (knows > this.now + STATE_MS / 2) return false;
            if (!this._shows(entry) || this._untold(entry) > 0) { // it takes as much longer as it is out of view
                this.on.knows += STATE_MS;
                return false;
            }
            this.kinds.add(entry.kind);
            for (const other of this.things.values()) if (other.kind === entry.kind && this._shows(other)) other.known = true;
            entry.known = true;
            this.free = Math.max(knows, this.now - STATE_MS);
            this.rests = this._directionTo(entry);
            this.quiet = this.now;
            this.leads = false;
            this.on = null;
            return true;
        }
        const starts = (entry) => Math.max(entry.on_since + (entry.remembered ? 0 : this.person.eyes_start_ms), this.free);
        const next = [...this.things.values()].filter(entry => !entry.known && entry.on_since !== null && this._shows(entry) && starts(entry) < this.now + STATE_MS / 2)
            .sort((a, b) => starts(a) - starts(b) || this._away(a) - this._away(b))[0];
        if (!next) return false;
        const lands = starts(next) + FLIGHT.ms + FLIGHT.ms_per_degree * this._between(this.rests, this._directionTo(next));
        this.on = { entry: next, lands, knows: lands + next.rest };
        this.looks++;
        return true;
    }

    /** With nothing to look at they go to the side the head turns to, ride along with a place there, and jump ahead again. */
    _wait(state) {
        if (!this.way || this.now - this.quiet < LEADS_AFTER) return;
        const ahead = { yaw: state.yaw + this.way * partOfScreen(state.half_view, this.person.eyes_ahead_percent / 100), pitch: 0 }; // on the horizon
        const before = this.states.at(-2);
        if (!this.leads || !before || this.now - this.rides >= RIDES_MS) {
            [this.rests, this.rides, this.leads] = [ahead, this.now, true];
            this.looks++;
            return;
        }
        // where the place went on the screen since
        const moved = this._between(this.rests, { ...this.rests, yaw: this.rests.yaw + wrap(state.yaw - before.yaw) });
        const slips = moved > 0 ? Math.max(0, 1 - FOLLOWS * STATE_MS / 1000 / moved) : 0;
        this.rests = { ...this.rests, yaw: this.rests.yaw + slips * wrap(state.yaw - before.yaw) };
    }

    _directionTo({ thing: { point } }) {
        return { yaw: yawOf(this.last, point), pitch: -Math.atan2(point.y - this.last.eye, Math.hypot(point.x - this.last.x, point.z - this.last.z)) / RADIANS };
    }

    /** The degrees the eyes of a person before the screen turn from one direction in the game to another. */
    _between(from, to) {
        const { half_view } = this.last;
        const narrow = Math.tan(this.person.eyes_screen_degrees / 2 * RADIANS) / Math.tan(half_view * RADIANS);
        const [a, b] = [from, to].map(direction => {
            const { right, up, ahead } = parts(this.last, wayAlong(direction));
            // what is out of view is looked for at the edge
            const edge = Math.tan(half_view * RADIANS), depth = Math.max(ahead, 1e-6);
            const [x, y] = [Math.min(Math.max(right / depth, -edge), edge), Math.min(Math.max(up / depth, -edge * SCREEN), edge * SCREEN)];
            return [narrow * x, narrow * y, 1];
        });
        const dot = a[0] * b[0] + a[1] * b[1] + 1;
        return Math.acos(Math.min(1, dot / (Math.hypot(...a) * Math.hypot(...b)))) / RADIANS;
    }

    /** For whoever draws it: a direction in the world, and whether the eyes wait or jump (0), are on or going to something (1) or know it (2). */
    get shown() {
        if (this.on) return { ...this._directionTo(this.on.entry), doing: 1 };
        const looked_at = this.rests && this.known.find(entry => this._between(this.rests, this._directionTo(entry)) < 1);
        return this.rests && { ...this.rests, doing: looked_at ? 2 : 0 };
    }
}
