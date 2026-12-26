import { GROUND, GroundWay, downCost, learnInto } from './ground_way.js';
import { Wrist } from './hands.js';
import { judged } from './judge.js';
import { LIMITS, PERSON } from './limits.js';
import { normal, random } from './luck.js';
import { AIR, FULL, KEYS, LEAVES, UNKNOWN, touched } from './physics.js';
import { PLAN, Planner, arrival, newPlayer } from './planner.js';
import { Style, readStyle } from './style.js';

/**
 * What the calm planner goes by. A movement costs ticks, so that hands and view do nothing for nothing. Tuned on the lab's
 * practice ground against what recorded players do, and not against the time alone.
 */
export const EASY = {
    ...PLAN,
    ...GROUND,
    again: 5, // ticks after which it works out the way again, if it saw something new
    most: 500, // places that it goes over in one tick to work out the way
    steepest: 80, // degrees down that it looks for something at most
    wonders: 6, // ticks that it wants to see something before the head moves for it
    stare: 8, // ticks near something it wants to see, after which it gives that up. With 20 it stood there for a second
    unseen: 12, // ticks that a plan costs which ends at something it has not seen
    effort: {
        turn: 0.12, // for a degree. The owner wants one steady direction and corrections with the feet: at 0.03, and with a price
        // for keys to the side, the view turned by two thirds more in 100 blocks, and it was slower
        start: 1.5, // for setting the view in motion
        back: 1.5, // for turning it the other way right after
        rest: 10, // ticks after which a turn the other way is a new turn and no shaking
        press: 0.3, // for a key that goes down
        jump: 1, // for a jump. It hopped on the spot, since in the air it needs no ground it has not seen
        side: 0, // for a tick with a key to the side
        backwards: 0.3, // and for one with the key back
    },
    keep: 0.5, // ticks by which another plan has to be better than the one it is at
    quiet: 0.15, // part of the changes to a plan which make it calmer
    along: 0.05, // part of the plans tried that look along the way and walk
    plain: true, // whether it tries to just go along the way in every tick
    pitch: 8, // degrees down that it looks when nothing asks for more
    gaze: [8, 16], // blocks ahead between which the eyes rest on its way: about 8 degrees down on flat ground, lower downhill and higher uphill
    glides: 0.12, // part of the way there that they go in a tick, so that steps do not show
    lifts: 0.35, // degrees that they come up in a tick after a look at the ground
    eyes_from: -15, // degrees down between which the eyes rest while it walks
    eyes_to: 35,
    roofed: 22, // and the least under a roof, as run_view_slope of the walker: round each bend is ground it has not seen, and the head went down and up at each
    rises: 14, // degrees by which it comes up again under a roof, after it had to look further down
    astray: true, // whether a try with slips starts from where slips may have brought it already
    stops: true, // whether a plan has to end where it can stop
    first: 8, // ticks it looks before it goes, from the first thing it sees. None where the next blocks of its way were seen, or if it is on its way
    drop: 5, // and so many more before it lets itself down where it cannot get up again
    eyes: 0.05, // ticks for a degree by which the view, at the end of a plan, misses something near that it has to see
};
const KNOWN = 8; // blocks of its way that it has to have seen to go at once
const LOOKS = 40, NEAR = 5; // degrees to the side that are surely in view, and blocks
const IN_VIEW = 28; // degrees up or down from the middle of the view that it surely sees
const ROOF_FOR = 20; // ticks after the last roof
const FEET = 60; // degrees down that show what one stands on
const CRAWLS = 0.12, RUBS = 3; // blocks a tick, about half of walking, and ticks of that from which on it is up against something
const SETTLED = 3; // ticks after which a movement of the head has surely been shown
const STANDS = 0.03; // blocks a tick
const STILL = 3; // degrees by which the head may be off before it moves
const HURT = 200, BAD = 200; // ticks for half a heart, and for what is no place for feet. At 40 it jumped down four blocks to save the way round
const LEVEL = 1.05; // blocks down that one can jump up again
const DEEP = 3; // blocks one may drop
const HALT = 10; // ticks in which one comes to rest
const SNEAKLESS = 127 & ~KEYS.sneak; // ducked, it got into gaps too low to stand in, where the way knows no floor, and stayed there
const ASIDE = KEYS.left | KEYS.right, WALKS = ASIDE | KEYS.forward | KEYS.back;
const EIGHT = [KEYS.forward, KEYS.forward | KEYS.right, KEYS.right, KEYS.back | KEYS.right, KEYS.back, KEYS.back | KEYS.left, KEYS.left, KEYS.forward | KEYS.left]; // for each 45 degrees to the right of the view
const STEP = LIMITS.degrees_per_step;
const NO_EFFORT = { turn: 0, start: 0, back: 0, rest: 0, press: 0, jump: 0, side: 0, backwards: 0 };
// for the habits of a style
const FAR = 14; // blocks to the place on its way whose direction it goes in
const LEFT = 10; // blocks to the goal from which on it begins none, and it ends one at half of that
const CLEAR = 4; // blocks over the feet that nothing may be in: a jump hits a lower roof
const NEAR_HOLE = 4; // blocks to a drop within which it has none
const ASKEW = 35; // degrees by which the view may be off the way when one begins. It rests for long, and is seldom just on it
const PATIENCE = 8; // ticks in a row that one may cost too much before it is broken off
const JERK = 20; // and ticks that count for three such, as when a slip would end over ground nobody has seen. What counts is a second off, and it can go back until then
const UNSEEN = 0.05; // half hearts that ground nobody has seen counts for
const AT_ONCE = 8; // ticks of a habit that are played ahead
const ROUGH = 2.5; // ticks by which two estimates of the same plan can differ

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** The planner over natural ground, by what was seen of it. It is moved by a person's hands and looks as a person does. */
export class CalmPlanner extends Planner {
    /**
     * @param {Blocks} blocks - what is known, which is kept up to date with learn()
     * @param {{start: {x, y, z, yaw}, goal: {x, y, z}}} walk - in the box's own numbers
     */
    constructor(blocks, { start, goal }, { settings = EASY, allowed = SNEAKLESS, style = null, ...options } = {}) {
        const own = style && readStyle(style.name);
        // how much it turns and jumps is a matter of style too
        if (own?.effort) settings = { ...settings, effort: { ...settings.effort, ...own.effort } };
        super({ blocks, start, goal: null }, new GroundWay(blocks, goal, settings), { settings, allowed, ...options });
        this._aimFor(goal);
        this.blocks = blocks;
        this.before = {};
        this.halt = newPlayer(this.course);
        this.waits = blocks.cells.includes(UNKNOWN); // it looks before it goes. Once in the air over ground it had not seen, every plan looks deadly
        this.nod = new Wrist(start.pitch ?? 0, options.view);
        this.heights = []; // degrees down that it saw itself looking
        this.roof_for = undefined; // until it knows what is over it
        this.came_with = start.pitch ?? 0;
        this.trail = []; // where it was, a block or more apart
        this.kept = 0; // degrees down that a look at the ground took the eyes to, from which they come up slowly
        this.rubs = 0; // ticks for which it has pushed forwards and hardly got on
        this.wondered = 0; // ticks for which it has wanted to see something out of view
        this.nods = []; // and the steps it told the mouse to go up or down
        this.nodding = options.mouse ? random((options.seed ?? 1) + 31000) : null;
        this.turned = { way: 0, at: -100 }; // the last movement of the view, and when
        this.out.down = 0; // mouse steps down
        this.style = own && new Style(own, style.seed ?? options.seed ?? 1, style.mood);
        this.diary = options.diary ? [] : null; // what it thought in each tick, for whoever asks why it stood
        this.wary = false; // whether something is on that leaves no room for habits, such as a fight. Whoever knows sets it
    }

    _aimFor(goal) {
        const half = Math.max(0.5, (goal.radius ?? 0) * 0.6); // the biggest square in the circle, nearly
        this.course.goal = { x1: goal.x - half, x2: goal.x + half, z1: goal.z - half, z2: goal.z + half };
        this.up = goal.y;
    }

    /** Blocks that were seen, as the bot's memory gets them. `low` is where the box begins in the world. */
    learn(types, cells, low) {
        this.first ??= this.did.length;
        learnInto(this.blocks, this.way, types, cells, low);
    }

    /** Goes on in another box, which begins `by` further on, or to another goal. */
    move(blocks, goal, by = { x: 0, y: 0, z: 0 }) {
        const { x, y, z } = by, shift = (at) => { at.x -= x; at.y -= y; at.z -= z; };
        for (const at of new Set([this.known, this.now, this.course.start, ...this.seen.slice(-this.delay - 2)])) shift(at);
        for (const player of [this.known, this.now, this.trial, this.halt]) player.blocks = blocks;
        if (this.level !== undefined) this.level -= y;
        this.course.blocks = this.blocks = blocks;
        this._aimFor(goal);
        this.way = new GroundWay(blocks, goal, this.settings);
        this.unsure = this.asked = null;
    }

    _sense(t, state) {
        super._sense(t, state);
        this.heights.push(state.pitch ?? 0);
        const before = this.seen[t - 1], pushes = before && this.did[Math.max(0, t - 1 - this.later)]?.keys & KEYS.forward;
        this.rubs = pushes && Math.hypot(state.x - before.x, state.z - before.z) < CRAWLS ? this.rubs + 1 : 0;
        if (!this.nodding || t < this.delay) return;
        // Where the head is, once it has been still for long enough to see that. While it moves it goes by what it told its hand: the game shows
        // the steps of a mouse now a tick early and now late, and with that taken for a mistake the head went up and down without end
        if (this.nods.slice(Math.max(0, t - this.delay - SETTLED)).every(steps => !steps)) this.nod.yaw = this.heights[t - this.delay];
    }

    skip(t, state) {
        super.skip(t, state);
        this._nod(0);
        return this.out;
    }

    ahead(count) {
        return super.ahead(count).map(one => ({ ...one, down: 0 }));
    }

    /** Ticks that it looks before its first step. */
    _looks(now) {
        const { way, settings } = this, from = way.floorUnder(now);
        for (let node = from; node?.to && Math.hypot(node.x - now.x, node.z - now.z) < NEAR; node = node.to) if (node.y - node.to.y > LEVEL) return settings.first + settings.drop;
        return !from || way.question(now, KNOWN) ? settings.first : 0;
    }

    _prepare(t) {
        const { way, now, settings, wrist } = this, felt = this.seen[t - this.delay] ?? this.course.start;
        this._feel(felt);
        this._guess(felt);
        if (way.job || t % settings.again === 0) way.plan(now, settings.most);
        if (t % 40 === 0 && !way.floorUnder(now)) way.askAgain();
        if (this.waits && this.first !== undefined && t > this.first + this._looks(now)) this.waits = false;
        const to = way.next(now), way_on = Math.atan2(now.x - to.x, to.z - now.z) * 180 / Math.PI;
        this.along = Math.hypot(to.x - now.x, to.z - now.z) < 0.5 ? undefined : wrist.yaw + wrap(way_on - wrist.yaw);
        const asked = way.question(now, NEAR);
        this.to_see = asked && Math.hypot(asked.x - now.x, asked.z - now.z) > 0.4 ? asked : null;
    }

    /** Whether what it is about to do goes on for most of the next second. */
    walks() {
        return this.next.keys.reduce((n, keys) => n + (keys & WALKS ? 1 : 0), 0) > this.next.keys.length / 2;
    }

    /** Why it does what it does now, for the diary. */
    said() {
        const { way, now, next, any_hole, risky, waits } = this, floor = way.floorUnder(now), question = way.question(now);
        return {
            waits: !!waits, floor: !!floor, straight: floor ? way.straight(now, floor) >= 0 : false, question: question && Math.round(Math.hypot(question.x - now.x, question.z - now.z) * 10) / 10,
            keys: next.keys[0], walks: this.walks(), hole: !!any_hole, risky: !!risky, score: Math.round(next.score ?? 0), left: floor ? Math.round(way.left(now)) : null,
            job: !!way.job, turn: Math.round(Math.abs(wrap((this.along ?? now.yaw) - now.yaw))), thought: this.work, held: way.useless.size,
        };
    }

    _finish(t, out, was_late) {
        if (out.mouse) this.turned = { way: Math.sign(out.mouse), at: t };
        this._nod(was_late ? 0 : this._lookUpOrDown());
    }

    /** The eyes rest straight ahead, or a little down. The head moves only to see something that is out of view. @returns mouse steps */
    _lookUpOrDown() {
        const { now, way, settings, nod, blocks, unsure } = this, question = way.question(now), here = nod.yaw;
        let pitch = Math.max(settings.eyes_from, Math.min(settings.eyes_to, settings.gaze ? this._gaze() : this.down ?? settings.pitch));
        const roofed = this._roofed(now);
        if (roofed) pitch = Math.max(settings.roofed, (this.down ?? 0) - settings.rises);
        // it goes on looking as the walker did, which knew: up from there and down again was a nod at each handover
        else if (this.roof_for === undefined) pitch = Math.max(pitch, Math.min(settings.roofed, this.came_with));
        else pitch = Math.max(pitch, this.kept);
        const rest = pitch, kept = this.kept;
        this.kept = Math.max(0, kept - settings.lifts);
        if (!question) this.wondered = 0;
        else {
            const far = Math.hypot(question.x - now.x, question.z - now.z);
            const at = Math.max(-45, Math.min(settings.steepest, Math.atan2(now.y + 1.62 - question.y, far) * 180 / Math.PI));
            // No further than brings it into view, and not at once: mostly it was in view just now, and the answer is on its way.
            // The head went after a block that it was passing, saw nothing by it, and came up again
            const seen_from = Math.max(at - IN_VIEW, Math.min(at + IN_VIEW, pitch));
            if (at - IN_VIEW > kept - 6) this.kept = kept; // it would have to go down again soon
            this.wondered = seen_from === pitch ? 0 : this.wondered + 1;
            if (this.wondered > settings.wonders || !roofed && Math.hypot(now.vx, now.vz) < STANDS) pitch = seen_from; // standing, it waits for what it sees
            // up from there only once, when it is out
            if (roofed) pitch = Math.max(settings.roofed, pitch);
            const key = `${question.x} ${question.y} ${question.z}`;
            this.asked = this.asked?.key === key ? this.asked : { key, near: 0 };
            if (far < 3 && ++this.asked.near > settings.stare) way.ignore(question);
        }
        // with no hole near, the ground goes on under it. That look, 60 degrees down on a snowy field, was the oddest thing in a whole film
        if (unsure && this.any_hole && Math.hypot(unsure.x + 0.5 - now.x, unsure.z + 0.5 - now.z) < 1.5 && unsure.others.some(([ax, az]) => blocks.get(ax, unsure.y, az) === UNKNOWN)) pitch = FEET;
        else this.unsure = null;
        // A little further than it must, so that the next question need not move it again. By where the eyes rest, not by where the head is
        // just then: that changed sides as the head passed, and it nodded without end. Under a roof no further, since each bend has one
        if (question && !roofed && pitch !== rest) pitch += pitch > rest && kept > 6 ? 1 : Math.sign(pitch - rest) * 6;
        // where one step hides the next it went down and up at each of them
        if (question && pitch > rest) this.kept = Math.min(settings.eyes_to, pitch);
        if (this.down === undefined || Math.abs(pitch - this.down) > STILL) this.down = pitch;
        // a head that is about where it should be rests, however unevenly it got there
        return nod.speed || Math.abs(this.down - here) > STILL ? nod.tick(this.down) : 0;
    }

    /** Degrees down to its way some blocks ahead, where people look. It glides with the slope, and does not go by jumps. */
    _gaze() {
        const { way, now, settings: { gaze: [near, far], glides } } = this, floor = way.floorUnder(now);
        if (floor) {
            const eyes = floor.y + 1.62, trail = this.trail;
            if (!trail.length || Math.hypot(trail.at(-1).x - now.x, trail.at(-1).z - now.z) > 1) trail.push({ x: now.x, z: now.z, y: floor.y });
            if (trail.length > 8) trail.shift();
            // a step down hides the next ones: until it sees them the slope goes on as it was
            const long = Math.hypot(trail[0].x - now.x, trail[0].z - now.z), slope = long > 3 ? Math.max(-1, Math.min(1, (floor.y - trail[0].y) / long)) : 0;
            let sum = 0, count = 0, at = floor.y, known = 0, node = floor.to;
            for (let ahead = near; ahead <= far; ahead += 2) {
                for (; node && !node.unknown && Number.isFinite(node.y) && Math.hypot(node.x - now.x, node.z - now.z) < ahead; node = node.to) [at, known] = [node.y, Math.hypot(node.x - now.x, node.z - now.z)];
                sum += Math.atan2(eyes - at - (node?.unknown ? Math.min(0, slope) * (ahead - known) : 0), ahead) * 180 / Math.PI;
                count++;
            }
            this.gazes = (this.gazes ?? this.came_with) + (sum / count - (this.gazes ?? this.came_with)) * glides;
        }
        return this.gazes ?? this.settings.pitch;
    }

    /** Whether there is a roof over it, or was a moment ago: what is over a bend shows late. */
    _roofed({ x, y, z }) {
        const [cx, cz, feet] = [Math.floor(x), Math.floor(z), Math.floor(y + 0.01)], over = [2, 3, 4].map(up => this.blocks.get(cx, feet + up, cz));
        const roof = over.some(kind => kind !== AIR && kind !== UNKNOWN && kind !== LEAVES);
        this.roof_for = roof ? ROOF_FOR : over.includes(UNKNOWN) ? this.roof_for : Math.max(0, (this.roof_for ?? 0) - 1);
        return this.roof_for > 0;
    }

    /** The mouse up and down: as uneven as to the sides, and it begins at once. */
    _nod(steps) {
        this.nods.push(steps);
        this.out.down = steps && this.nodding ? Math.round(steps * (1 + normal(this.nodding) * PERSON.mouse_noise)) : steps;
    }

    /** One does not see one's own feet, but there is room where the body is. */
    _feel({ x, y, z }) {
        const { blocks, way } = this, feet = Math.floor(y + 0.01);
        for (const dx of [-0.29, 0.29]) for (const dz of [-0.29, 0.29]) for (const at of [feet, feet + 1]) {
            const [cx, cz] = [Math.floor(x + dx), Math.floor(z + dz)];
            if (blocks.get(cx, at, cz) !== UNKNOWN) continue;
            blocks.set(cx, at, cz, AIR);
            way.changed(cx, cz);
        }
    }

    /** Ground under the middle, if none that it knows can hold it. Guessed at the corners too, it jumped off edges from there */
    _guess({ x, y, z }) {
        const { blocks, way } = this, feet = Math.floor(y + 0.01), cx = Math.floor(x), cz = Math.floor(z);
        if (!this.known.on_ground || Math.abs(y - feet) > 0.01 || blocks.get(cx, feet - 1, cz) !== UNKNOWN || this._held({ x, y: feet, z })) return;
        // the middle can be past the side of the block that holds it, so it has to look down
        this.unsure = { x: cx, y: feet - 1, z: cz };
        this.unsure.others = [-0.3, 0.3].flatMap(dx => [-0.3, 0.3].map(dz => [Math.floor(x + dx), Math.floor(z + dz)])).filter(([ax, az]) => (ax !== cx || az !== cz) && blocks.get(ax, feet - 1, az) === UNKNOWN);
        blocks.set(cx, feet - 1, cz, FULL);
        way.changed(cx, cz);
    }

    /** It is not where it reckoned: something was in the way, or was not. Then its speed is what it was seen to do. */
    _correct(at, before) {
        const { known } = this;
        const drag = known.on_ground ? 0.546 : 0.91;
        known.vx = (at.x - before.x) * drag;
        known.vz = (at.z - before.z) * drag;
        known.vy = known.on_ground ? -0.0784 : (at.y - before.y - 0.08) * 0.98;
        super._correct(at);
    }

    /** Whether a block that is known is under the feet. */
    _held({ x, y, z }) {
        for (const dx of [-0.3, 0.3]) for (const dz of [-0.3, 0.3]) {
            const kind = this.blocks.get(Math.floor(x + dx), Math.ceil(y) - 1, Math.floor(z + dz));
            if (kind !== AIR && kind !== UNKNOWN) return true;
        }
        return false;
    }

    /** Half hearts that it may cost to come down from here with no key pressed, if what nobody saw is empty. `landing` is where. */
    _fall({ x, y, z, vx, vy, vz, fallen }) {
        const { blocks } = this, top = y + fallen;
        this.landing = null;
        for (let t = 0; t < 60 && y > 0; t++) {
            const lowest = y + vy;
            x += vx;
            z += vz;
            let floor = 0;
            for (const dx of [-0.3, 0.3]) for (const dz of [-0.3, 0.3]) {
                const cx = Math.floor(x + dx), cz = Math.floor(z + dz);
                for (let at = Math.ceil(y - 0.01) - 1; vy < 0 && at >= Math.floor(lowest); at--) {
                    const kind = blocks.get(cx, at, cz);
                    if (kind !== AIR && kind !== UNKNOWN) floor = Math.max(floor, at + 1);
                }
            }
            if (floor) {
                this.landing = { x, y: floor, z };
                return Math.max(0, top - floor - 3.2);
            }
            y = lowest;
            vy = (vy - 0.08) * 0.98;
            vx *= 0.91;
            vz *= 0.91;
        }
        // a habit has seen the ground of its next jump (_shutBy), so what a slip would find beyond is not known, and no abyss
        return this.time_only ? UNSEEN : top;
    }

    /**
     * The same if it lets go of the keys here, on the ground. Every plan has to end where that is safe: then there is always
     * something safe to do in the next tick. Plans that ended a step before an edge went over it by their speed alone.
     */
    _stop(from) {
        const { halt } = this;
        Object.assign(halt, from);
        for (let t = 0; t < HALT; t++) {
            touched.unknown = touched.bad = false;
            halt.tick(t < this.later ? halt.keys : 0); // the fingers are as late as ever
            if (touched.bad) return BAD / HURT;
            if (!halt.on_ground || touched.unknown && !this._held(halt)) return this._fall(halt);
            if (Math.abs(halt.vx) + Math.abs(halt.vz) < 0.01) break;
        }
        return 0;
    }

    /** Ticks for coming down from a height onto this place: the same as the way reckons for it, so that neither talks the other into it. */
    _down(from, fallen, at) {
        const { way, settings } = this, down = Math.max(from - at.y, fallen > DEEP ? fallen : 0);
        if (down <= LEVEL) return 0;
        return downCost({ ...settings, hurt: 0 }, down, way.floorUnder(at)?.ahead ?? 0) / settings.pace;
    }

    /** Ticks that it costs to end up looking past what it has to see. */
    _blind({ x, z, yaw }) {
        const { to_see: to } = this;
        if (!to) return 0;
        const off = Math.abs(wrap(Math.atan2(x - to.x, to.z - z) * 180 / Math.PI - yaw));
        return Math.max(0, off - LOOKS) * this.settings.eyes;
    }

    /**
     * To go along the way, with the view on it or as it is and the feet to the side. Near a hole it tries few plans, and stood there for
     * want of one that walks.
     */
    _plain() {
        const { along, wrist, settings: { ahead, plain } } = this;
        if (!plain) return [];
        const plan = (keys, yaw) => ({ keys: new Uint8Array(ahead).fill(keys), yaw: new Float32Array(ahead).fill(yaw) });
        const past = this.rubs < RUBS ? [] : [-1, 1].flatMap(way => {
            // Against a wall it slid along at a crawl with a still view, since the plans that chance brought turned too little to help.
            // People turn along it or step aside, now a little and now a lot
            const turn = wrist.yaw + way * (15 + this.chance() * 75);
            return [plan(KEYS.forward | KEYS.sprint, turn), plan(KEYS.forward | KEYS.sprint | KEYS.jump, turn), plan(way < 0 ? KEYS.left : KEYS.right, wrist.yaw)];
        });
        if (along === undefined) return past;
        const side = EIGHT[(Math.round((along - wrist.yaw) / 45) % 8 + 8) % 8], turn = along - (Math.round((along - wrist.yaw) / 45) * 45);
        return [plan(KEYS.forward | KEYS.sprint, along), plan(KEYS.forward | KEYS.sprint | KEYS.jump, along), plan(KEYS.forward, along), plan(side, wrist.yaw), plan(side, turn), ...past];
    }

    _choose() {
        const best = super._choose();
        return this.style ? this._inStyle(best) : best;
    }

    /** What the style would like to do here, if it is allowed: it is no danger and costs hardly any time. Else the best plan. */
    _inStyle(best) {
        const { style, now, settings, wrist } = this, t = this.did.length, going = style.now !== null;
        if (going && t >= style.now.ends) {
            style.end(t);
            return best;
        }
        const way_on = this._farOn();
        if (way_on === null || !this._isOpen(way_on, going)) {
            style.end(t, way_on === null ? 'no way' : this.shut);
            return best;
        }
        if (!going) {
            const off = wrap(wrist.yaw - way_on);
            if (Math.abs(off) > ASKEW) return best;
            style.begin(t, off);
            if (!style.now) return best;
            this.heading = way_on;
        } else this.heading += Math.max(-1.5, Math.min(1.5, wrap(way_on - this.heading) * 0.1)); // the place it goes for changes, the view should not jump
        this.time_only = true;
        // the best plan was made for where it is without the habit, so to just run on along the way can be the better end of it
        const least = this._rate(best, Infinity), run = new Uint8Array(settings.ahead).fill(KEYS.forward | KEYS.sprint), ends = [best, { keys: run, yaw: new Float32Array(settings.ahead).fill(wrist.yaw + wrap(this.heading - wrist.yaw)) }];
        const [{ plan, loss }] = ends.map(end => {
            const plan = this._styled(t, end);
            return { plan, loss: this._rate(plan, Infinity) - least };
        }).sort((a, b) => a.loss - b.loss);
        this.time_only = false;
        const cheap = loss < settings.ahead * style.style.slower / 100 + ROUGH;
        this.dear = cheap ? 0 : (this.dear ?? 0) + (loss < JERK ? 1 : 3);
        // one under way is not broken off for a tick in which it seems to cost more: that would be a jerk
        if (cheap || going && this.dear < PATIENCE) return plan;
        if (going) style.end(t, `costs ${loss.toFixed(1)}`);
        else style.cancel(t);
        return best;
    }

    /** The habit for the next ticks, and then the best plan: it can go back to that in any tick. A whole second of habit led over ground nobody has seen. */
    _styled(t, best) {
        const { style, heading, wrist, settings: { ahead } } = this, yaw = new Float32Array(ahead);
        let at = wrist.yaw, last = style.at(t), off = wrap(heading + last - at);
        for (let i = 0; i < ahead; i++) {
            const next = style.at(t + i + 1), mend = off * 0.1; // what the hand did otherwise is made good bit by bit, or the view trembles
            at += next - last + mend;
            off -= mend;
            last = next;
            yaw[i] = at;
        }
        const keys = new Uint8Array(ahead).fill(KEYS.forward | KEYS.sprint | (style.now.jump ? KEYS.jump : 0));
        for (let i = AT_ONCE; i < ahead; i++) [keys[i], yaw[i]] = [best.keys[i], best.yaw[i]];
        return { keys, yaw, soft: true };
    }

    /** The direction of the farthest place on its way that it can go to in a line, or null if it does not know the way. */
    _farOn() {
        const { way, now } = this, floor = way.floorUnder(now);
        if (!floor) return null;
        let to = way.next(now);
        const from = { x: now.x, y: floor.y, z: now.z };
        for (let node = to.node?.to; node && !node.unknown && Number.isFinite(node.x) && Math.hypot(node.x - now.x, node.z - now.z) < FAR && way.line(from, node); node = node.to) to = node;
        return Math.hypot(to.x - now.x, to.z - now.z) < 1 ? null : Math.atan2(now.x - to.x, to.z - now.z) * 180 / Math.PI;
    }

    /** Whether there is room for a habit: open ground that it knows, no roof, no drop, not nearly there. */
    _isOpen(way_on, going) {
        this.shut = this._shutBy(way_on, going);
        return !this.shut;
    }

    /** Whether there is a fall that hurts near by, to the sides or ahead. */
    _dropAhead(y, dx, dz) {
        const { now, blocks } = this, feet = Math.floor(y + 0.01);
        for (let ahead = -1; ahead <= NEAR_HOLE + 2; ahead++) for (let side = -NEAR_HOLE; side <= NEAR_HOLE; side++) {
            const x = Math.floor(now.x + dx * ahead - dz * side), z = Math.floor(now.z + dz * ahead + dx * side);
            let down = 0;
            while (down <= DEEP && blocks.get(x, feet - down, z) === AIR) down++;
            if (down > DEEP) return true;
        }
        return false;
    }

    /** What is in the way of a habit, or null. */
    _shutBy(way_on, going) {
        const { way, now, blocks, style: { style }, any_hole } = this;
        if (this.wary) return 'wary';
        if (way.left(now) < (going ? LEFT / 2 : LEFT)) return 'nearly there';
        const { y } = way.floorUnder(now), dx = -Math.sin(way_on * Math.PI / 180), dz = Math.cos(way_on * Math.PI / 180), far = going ? style.ahead * 0.7 : style.ahead, wide = going ? style.wide / 2 : style.wide;
        if (any_hole && this._dropAhead(y, dx, dz)) return 'a drop';
        for (const side of [0, -wide, wide]) {
            const from = { x: now.x - dz * side, y, z: now.z + dx * side };
            if (side && !way.line({ x: now.x, y, z: now.z }, from) || !way.line(from, { x: from.x + dx * far, z: from.z + dz * far })) return side ? 'too narrow' : 'something ahead';
            for (let s = 0; s < far; s++) for (let up = 2; up < CLEAR; up++) {
                const kind = blocks.get(Math.floor(from.x + dx * s), Math.floor(y + 0.01) + up, Math.floor(from.z + dz * s));
                if (kind !== AIR && kind !== UNKNOWN) return 'a roof';
            }
        }
        return null;
    }

    /** Ticks to the goal if it did this, and what the movements cost. */
    _try(plan, luck = -1) {
        const start = luck < 0 ? null : this._start(luck), unsteady = start?.unsteady, mouse = start?.mouse;
        const { trial, way, course: { goal }, settings, did, later, before } = this, effort = this.time_only ? NO_EFFORT : settings.effort, n = did.length;
        Object.assign(trial, start?.player ?? this.now);
        const fingers = (this.other_fingers ??= this.fingers.copy()).become(this.fingers), wrist = Object.assign(this.other_wrist ??= new Wrist(0), this.wrist), hurt = trial.damage, told = this.told_keys ??= [];
        let steps_before = did[n - 1]?.mouse ?? 0, stood = this.level ?? trial.y, toil = 0, paid = false, pressed = this.told ?? 0, { way: turned, at: turned_at } = this.turned;
        for (let t = 0; t < settings.ahead; t++) {
            before.x = trial.x;
            before.y = trial.y;
            before.z = trial.z;
            before.fallen = trial.fallen;
            before.vx = trial.vx;
            before.vz = trial.vz;
            before.vy = trial.vy;
            before.yaw = trial.yaw;
            before.on_ground = trial.on_ground;
            before.keys = trial.keys;
            const steps = plan.soft ? wrist.follow(plan.yaw[t]) : wrist.tick(plan.yaw[t]), keys = told[t] = fingers.tick(plan.keys[t]);
            const turn = (mouse ? mouse.tick(steps) : this.mouse ? steps_before : steps) * STEP;
            steps_before = steps;
            if (steps) {
                const way_now = Math.sign(steps), rested = n + t - turned_at;
                toil += Math.abs(steps) * STEP * effort.turn;
                if (rested > 1) toil += effort.start;
                if (turned && way_now !== turned && rested <= effort.rest) toil += effort.back;
                [turned, turned_at] = [way_now, n + t];
            }
            for (let down = keys & ~pressed; down; down &= down - 1) toil += effort.press;
            if (keys & ASIDE) toil += effort.side;
            if (keys & KEYS.back) toil += effort.backwards;
            pressed = keys;
            touched.unknown = touched.bad = false;
            trial.tick(unsteady ? unsteady.tick(keys) : t < later ? did[n + t - later]?.keys ?? 0 : told[t - later], turn);
            if (!this.close && this.any_hole) this.close = this._nearHole(trial.x, trial.z);
            if (trial.jumped) {
                toil += effort.jump;
                paid = true;
            }
            // a jump against a roof is what makes one fast there, and not hopping about
            if (trial.hit_ceiling && paid) {
                toil -= effort.jump;
                paid = false;
            }
            if (touched.bad) return toil + BAD + settings.ahead - t + way.left(trial) / settings.pace;
            // beside it, what was not seen is a wall. But nobody knows whether it holds a foot, or stops a head: a plan that
            // needs that ends before it
            if (touched.unknown && (trial.hit_ceiling || trial.on_ground && !this._held(trial))) {
                return toil + this._blind(before) + t + settings.unseen + judged(this.table, way, before, settings.pace) + HURT * (trial.damage - hurt + (settings.stops && before.on_ground ? this._stop(before) : this._fall(before)));
            }
            if (trial.on_ground) {
                if (stood - trial.y > LEVEL) toil += this._down(stood, before.fallen + before.y - trial.y, trial);
                stood = trial.y;
            }
            const part = trial.x > goal.x1 - 1 && trial.x < goal.x2 + 1 && trial.z > goal.z1 - 1 && trial.z < goal.z2 + 1 ? arrival(goal, before.x, before.z, trial) : -1;
            if (part >= 0 && Math.abs(trial.y - this.up) < 1.3) return toil + t + part + HURT * (trial.damage - hurt);
        }
        const fall = !trial.on_ground ? this._fall(trial) : settings.stops && this.any_hole && this._nearHole(trial.x, trial.z) ? this._stop(trial) : 0;
        if (!trial.on_ground && this.landing) toil += this._down(stood, trial.fallen + trial.y - this.landing.y, this.landing);
        return toil + this._blind(trial) + settings.ahead + judged(this.table, way, trial, settings.pace) + HURT * (trial.damage - hurt + fall);
    }
}
