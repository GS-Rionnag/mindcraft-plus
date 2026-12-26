import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs';
import path from 'path';
import process from 'process';
import { REACTION_TICKS } from './human.js';
import { fits, orderText, parseOrders } from './orders.js';
import { SEE_ALL_FOLDER } from './see_all_folder.js';
import { approachOf, hurters } from './skills/danger.js';
import { isBlow, isLit, isShooter, isThreat } from './skills/foes.js';
import { isHidden, lineOver } from './skills/ground.js';
import { offeredBy } from './skills/index.js';
import { distance, flatDistance, yawTo } from './skills/look.js';
import { along } from './skills/footwork.js';
import { wrap } from './skills/stance.js';

// Goes by the orders for creatures, see orders.js: looks in every state whom they are about, and tells the TaskRunner what is chosen
// (TaskRunner.choose), which carries it out. It makes no choice itself, also not where there is no order: then the task goes on, and what
// happened is told. Each meeting with creatures is written down, with what was chosen and what it cost.

export const SEEN_FAR = 24; // blocks
export const LEAVE_NEAR = 16; // blocks at which one counts for the health to leave at
const KNOWN_MS = 3000; // out of view for no longer than this, one is still there
const FRESH_MS = 700;
const UNSEEN_MS = 2500; // for so long one that hit and was not seen is dealt with
const OVER_MS = 5000; // with none of them there for so long a meeting is over
const LOST_MS = 3000; // before it is tried again with one that got out of view, or was not got away from
const HOPELESS_MS = 20_000; // and with one that cannot be got to
const COMES_BACK = 5; // blocks. One that was got clear of counts again when it is so much nearer
const PACE_STATES = 20; // over which it is judged whether the player is on the way
const LOOKS_MS = 600; // for so long it is watched whether a creature comes nearer, before a line further down is taken
const REACHES = 5; // blocks at which one that was seen a moment ago can be the one that hit from there
const SIDE = 45; // degrees
const PACE = 1.5; // blocks a second
const ROOM = 3.5; // blocks to the side that going round takes
const AHEAD = [5, 3]; // blocks along the way at which that is looked for. Beside the player itself it is seldom in view
const LATE_MS = 150; // the health can be told a moment after the blow
const FILE_BYTES = 2_000_000;

const VILLAGER = /^(villager|wandering_trader)$/;
const isKept = (entity) => entity.player !== undefined || entity.named || entity.name_tag !== undefined || entity.tame || entity.leashed || VILLAGER.test(entity.type);
const kindOf = (entity) => entity.unseen ? 'something unseen' : entity.player !== undefined ? 'player' : `${entity.baby ? 'baby ' : ''}${entity.type.replaceAll('_', ' ')}`;
const listed = (list) => Object.entries(Object.groupBy(list, kindOf)).map(([kind, all]) => all.length > 1 ? `${all.length} ${kind}s` : kind).join(' and ');
const aOr = (kind) => /^something/.test(kind) ? kind : `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`;
const capital = (text) => text[0].toUpperCase() + text.slice(1);

/** Whether a creature is one that an order speaks of. */
function isMeant(who, entity, by) {
    if (who.unseen) return !!entity.unseen;
    if (entity.unseen) return !!who.enemy && who.baby === undefined;
    if (who.player !== undefined) return entity.player?.toLowerCase() === who.player.toLowerCase();
    if (who.named !== undefined) return entity.name_tag?.toLowerCase() === who.named.toLowerCase();
    if (who.pet) return !!(entity.tame || entity.leashed);
    if (VILLAGER.test(who.type) ? entity.type !== who.type || entity.name_tag !== undefined || entity.named : isKept(entity)) return false;
    if (who.id !== undefined) return entity.id === who.id;
    if (who.baby !== undefined && !!entity.baby !== who.baby) return false;
    if (who.enemy) return isThreat(entity, entity.away, by) || by === entity.id;
    return who.archer ? isShooter(entity) : entity.type === who.type;
}

/**
 * Whether there is ground to walk on beside the way: true, false, or undefined when too little of it was seen to tell.
 * @param {number} yaw - the way.
 */
export function roomBeside(memory, state, yaw) {
    const way = along(yaw);
    const sides = AHEAD.flatMap(far => [yaw - 90, yaw + 90].map(side => {
        const from = { x: state.x + way.x * far, y: state.y, z: state.z + way.z * far };
        const { x, z } = along(side);
        return lineOver(memory, from, { x: from.x + x * ROOM, z: from.z + z * ROOM });
    }));
    if (sides.some(({ problem }) => !problem)) return true;
    return sides.some(({ unseen }) => unseen) ? undefined : false;
}

/** Whether a creature is behind blocks, which only see-all has in the memory. */
const isBehind = (memory, state, { x, y, z, height = 1 }) => [0.1, height * 0.85].every(up => isHidden(memory, state, [x, y + up, z].map(Math.floor)));

/** Where a creature is, as one says it: "12 ahead". */
function whereabouts(entity, state, way) {
    if (entity.unseen) return Math.abs(wrap(entity.from - state.yaw)) > 90 ? 'behind' : 'near';
    const aside = wrap(yawTo(state, entity) - way);
    const side = Math.abs(aside) < 45 ? 'ahead' : Math.abs(aside) > 135 ? 'behind' : aside > 0 ? 'to the right' : 'to the left';
    return `${Math.round(entity.away)} ${side}`;
}

/** The orders of each driver, by its name, in a file for when the agent process restarts. They are forgotten when mindcraft is started anew. */
class Book {
    constructor(file, keep) {
        this.file = file;
        this.orders = new Map(); // name: {text, rows, asked}
        this.of_sight = null; // those, while see-all is on
        if (!file) return;
        try {
            const { mindcraft, orders } = JSON.parse(readFileSync(file, 'utf8'));
            if (keep || mindcraft === process.ppid) for (const [name, about] of Object.entries(orders)) this.orders.set(name, about);
        } catch (err) {
            if (err.code !== 'ENOENT') console.error('Could not read the orders for creatures of before:', err.message);
        }
    }

    /** See-all begins with the orders of sight. What is written in it may come from what only it knows, so that ends with it and is in no file. */
    switchTo(see_all) {
        this.orders = this.of_sight ?? this.orders;
        this.of_sight = see_all ? this.orders : null;
        if (see_all) this.orders = new Map(this.orders);
    }

    set(name, about) {
        this.orders.set(name, about);
        if (!this.file || this.of_sight) return;
        try {
            writeFileSync(this.file, JSON.stringify({ mindcraft: process.ppid, orders: Object.fromEntries(this.orders) }));
        } catch (err) {
            console.error('Could not write down the orders for creatures:', err.message);
        }
    }
}

export class Meetings {
    /**
     * @param {TaskRunner} runner - with reflexes, which carry out what is chosen.
     * @param {Object} options
     * @param {function(string): boolean} options.isKind - whether the game has a creature of this name.
     * @param {function(string)} [options.show] - shows the owner a line for each decision.
     * @param {string} [options.folder] - where orders and meetings are kept. Nowhere if not given.
     * @param {boolean} [options.keep] - the orders of an earlier start of mindcraft still count.
     */
    constructor(runner, { isKind, show = () => {}, folder = null, keep = false }) {
        this.runner = runner;
        this.body = runner.body;
        this.isKind = isKind;
        this.show = show;
        this.folder = folder;
        if (folder) mkdirSync(folder, { recursive: true });
        this.book = new Book(folder && path.join(folder, 'orders.json'), keep);
        this.meeting = null;
        this.track = []; // where the player was in the last states
        this._reset();
        approachOf(this.body);
        this.body.on('state', state => { this._see(state); });
        this.body.on('vision', ({ see_all }) => this._switchTo(see_all));
        if (this.body.sees_all) this.book.switchTo(true);
        runner.on('stopped', () => this._stop('the owner took over'));
        runner.on('ending', run => this._taskEnds(run));
    }

    /** The choices that can be carried out: those that are possible anywhere, and those some job takes beside it. */
    get offered() {
        return offeredBy(this.runner.tasks);
    }

    // ---- the orders ----

    /**
     * Takes new orders of a driver in the place of its old ones, or none of them when one cannot be read.
     * @param {string} name - the driver's.
     * @param {function(string): boolean} [ownerSaid] - whether the owner wrote this word.
     * @returns {{ok: boolean, text: string}} what to tell whoever wrote them.
     */
    write(name, text, ownerSaid) {
        const { rows, problems } = parseOrders(text, { offered: this.offered, isKind: this.isKind, ownerSaid });
        if (problems.length) return { ok: false, text: `Nothing was changed. These orders cannot be used:\n${problems.join('\n')}` };
        this.book.set(name, { rows, asked: true });
        if (this.runner.driver?.name === name) {
            this._reset();
            this.runner.choose(null, this.runner.driver);
        }
        if (!rows.length) return { ok: true, text: 'You have no orders for creatures now. Your jobs go on whatever creatures do, and you are told.' };
        const unseen = rows.some(({ who }) => who.some(({ unseen: is, enemy }) => is || enemy)) ? '' : '\nNo line fits an attacker that you do not see: then your job goes on.';
        return { ok: true, text: `Your orders for creatures, as they were understood:\n${this.text(name)}${unseen}` };
    }

    /** The orders of a driver as text, or null when it has written none. */
    text(name) {
        const { rows } = this.book.orders.get(name) ?? {};
        return rows?.length ? rows.map((row, i) => `${i + 1}. ${orderText(row)}`).join('\n') : null;
    }

    /** Whether a driver has never written any, not even that it wants none, and was not asked for them yet. */
    mayAsk(name) {
        return !this.book.orders.get(name)?.asked;
    }

    /** It has been asked. That counts again from the start when no answer came. */
    asked(name, was_asked = true) {
        const about = this.book.orders.get(name);
        this.book.set(name, { rows: about?.rows ?? null, asked: was_asked });
    }

    // ---- what is there ----

    _reset() {
        this.now = null; // what is chosen, as {key, choice, creatures}
        this.next = null; // what would be, as {key, since}
        this.held = new Map(); // id of one that is fought: the order it is fought by, though it is no longer coming, for instance
        this.tried = new Map(); // `${id} ${choice}`: until when that is not tried again
        this.clear_of = new Map(); // id: how far away it was when it was got clear of
        this.blamed = null; // {hurts, id}: who gave the last blow, as far as one can tell
        this.clear_at = 0; // when it got clear last
        this.there = []; // ids of those that are there
        this.first_seen = new Map(); // id: when, of those
        this.runner.reflexes.overruled.clear();
    }

    /** Every state, 20 times a second. */
    _see(state) {
        const { runner } = this;
        this.track.push({ x: state.x, z: state.z });
        if (this.track.length > PACE_STATES + 1) this.track.shift();
        const lost = (this.health ?? state.health) - state.health;
        const hurt = state.hurt && this.hurts !== undefined && state.hurt.count > this.hurts ? state.hurt : null;
        this.hurts = state.hurt?.count ?? 0;
        this.health = state.health;
        const { driver } = runner;
        if (!driver || runner.stopped || !this.body.has_control) {
            this.plays = false;
            return;
        }
        // what was going on when it gave the controls back is over, or the same choice would look as if it had been made already
        if (!this.plays) {
            this._over('the controls were given back');
            this._reset();
        }
        this.plays = true;
        if (this.driver !== driver) {
            this._over(this.driver ? 'another took over' : '');
            this._reset();
            this.driver = driver;
        }
        const task = runner.current && !runner.current.reflex ? runner.tasks[runner.current.name] : null;
        if (task?.fights || state.dead || state.gamemode === 'creative' || state.gamemode === 'spectator') return this._rest();
        const now = Date.now();
        // also after a time in which the owner had control, and nothing was looked at
        if (this.meeting && !this.busy_since && now - this.meeting.last > OVER_MS) this._over('they were gone');
        const creatures = this._creatures(state, now);
        this.there = creatures.flatMap(({ id }) => id ?? []);
        this.first_seen = new Map(this.there.map(id => [id, this.first_seen.get(id) ?? now]));
        if (task && runner.current !== this.job) { // a moment passes before it shows whether it goes anywhere
            this.job = runner.current;
            this.track = [];
            this.was_moving = undefined;
        }
        const rows = this.book.orders.get(driver.name)?.rows ?? [];
        this._sort(rows, creatures, state);
        this._overrule(rows, creatures, state);
        this._decide(rows, creatures, state);
        if (hurt && (isBlow(hurt) || hurt.from !== undefined || hurt.kind?.startsWith('explosion'))) this._wasHit(hurt, Math.max(lost, 0), creatures, state);
        else if (lost > 0 && this.last_hit && now - this.last_hit.at < LATE_MS) this._cost(this.last_hit.about, lost);
        if (!this.meeting) return;
        if (creatures.some(({ id }) => this.meeting.ids.has(id)) || this.busy_since) this.meeting.last = now;
    }

    /** The task deals with creatures itself, by what the model has said for exactly that. */
    _rest() {
        if (this.now) this.runner.choose(null, this.runner.driver);
        this._reset();
        this._over('another task began');
    }

    /** Which way the player goes, null when it stays about where it is, or undefined when it is too early to tell. */
    _heading(state) {
        if (!this.track.length) return undefined;
        const from = this.track[0];
        const gone = flatDistance(from, state) / Math.max(this.track.length - 1, 1) * 20;
        if (this.track.length > PACE_STATES / 2 && gone > PACE) return yawTo(from, state);
        return this.track.length > PACE_STATES ? null : undefined;
    }

    /** Those that are there, with all an order can ask about. */
    _creatures(state, now) {
        const approach = approachOf(this.body), by = hurters(this.body, state);
        const all = [];
        for (const entity of this.body.memory.entities) {
            if (!entity.living || entity.dying || now - entity.seen_at > KNOWN_MS) continue;
            const away = distance(entity, state);
            if (away >= SEEN_FAR) continue;
            const cleared = this.clear_of.get(entity.id);
            if (away < cleared - COMES_BACK) this.clear_of.delete(entity.id);
            const hit = by.has(entity.id) && approach.saw(entity.id);
            // with see-all it knows of those in the caves below too. Nobody does anything about them until they come out
            if (this.body.sees_all && !hit && isBehind(this.body.memory, state, entity)) continue;
            const is = { coming: approach.comes(entity.id), hissing: isLit(entity), burning: !!entity.burning, drawing: isShooter(entity) && !!entity.using, hit };
            all.push({ ...entity, away, fresh: now - entity.seen_at < FRESH_MS, is });
        }
        const { hurt } = state;
        // a blow from before it got clear is over with, also when it was not seen who gave it
        const lately = Math.min(UNSEEN_MS, now - this.clear_at);
        const shot = hurt && !isBlow(hurt) && hurt.from !== undefined && hurt.by === undefined && !hurt.kind?.startsWith('explosion') && (hurt.ago ?? 0) * 50 < lately;
        const blow = approach.unseenBlow(lately) ?? (shot ? { from: hurt.from } : null);
        // one that was seen on that side a moment ago is taken for the one that hit, and stays that: later it is on another side
        const blamed = hurt && this.blamed?.hurts === hurt.count ? this.blamed.id : null;
        const it = blow && (all.find(({ id }) => id === blow.stood) ?? all.find(({ id }) => id === blamed) ?? all.find(entity => !entity.fresh && (shot ? isShooter(entity) : entity.away < REACHES) && Math.abs(wrap(yawTo(state, entity) - blow.from)) < SIDE));
        if (it) {
            it.is.hit = true;
            this.blamed = { hurts: hurt?.count, id: it.id };
        } else if (blow && blamed === null) all.push({ id: null, unseen: true, from: blow.from, away: 1, fresh: true, is: { hit: true } });
        return all;
    }

    /** Finds the order each of them goes by: the first that fits. */
    _sort(rows, creatures, state) {
        const way = this._heading(state);
        if (!this.busy_since && way !== undefined) this.was_moving = way !== null;
        const moving = this.was_moving;
        const now = Date.now();
        let room;
        const place = { moving: () => moving, room: () => room ??= { is: creatures.length ? roomBeside(this.body.memory, state, way ?? creatures[0].from ?? yawTo(state, creatures[0])) : undefined } };
        const valueOf = (name, { is }) => name === 'moving' ? place.moving() : name === 'room' ? place.room().is : is[name];
        // what shows only after a moment is waited for, or a line further down would be taken for one that fits
        const waits = (name, entity) => valueOf(name, entity) === undefined && (name === 'moving' || name === 'coming' && now - (this.first_seen.get(entity.id) ?? now) < LOOKS_MS);
        const by = state.hurt?.by !== undefined && (state.hurt.ago ?? 0) * 50 < UNSEEN_MS ? state.hurt.by : undefined;
        for (const row of rows) {
            // one that is fought is fought on, also when it is knocked back and does not come nearer for a moment
            const flags = Object.entries(row.is);
            const meant = creatures.filter(entity => row.who.some(who => isMeant(who, entity, by)) && (this.held.get(entity.id) === row || fits(entity.away, row.distance)));
            const about = meant.filter(entity => this.held.get(entity.id) === row || flags.every(([name, wanted]) => valueOf(name, entity) === wanted));
            if (fits(state.health, row.health)) {
                for (const entity of meant) if (!entity.row && flags.some(([name]) => waits(name, entity)) && flags.every(([name, wanted]) => valueOf(name, entity) === wanted || waits(name, entity))) entity.waits = true;
            }
            if (!fits(state.health, row.health) || !fits(about.length, row.number ?? [])) continue;
            for (const entity of about) if (!entity.waits) entity.row ??= row;
        }
    }

    /** Which creepers a line speaks of for when they hiss: that is known before one does, since the reflex is quick. */
    _overrule(rows, creatures, state) {
        const { overruled } = this.runner.reflexes;
        overruled.clear();
        const swelling = creatures.filter(({ type, swelling: by }) => type === 'creeper' && by > 0).map(entity => ({ ...entity, row: undefined, is: { ...entity.is, hissing: true } }));
        if (!swelling.length) return;
        this._sort(rows, [...swelling, ...creatures.filter(({ id }) => !swelling.some(other => other.id === id)).map(entity => ({ ...entity }))], state);
        for (const { id, row } of swelling) if (row?.is.hissing) overruled.add(id);
    }

    /** Whether something can be done about a creature now, as far as is known. */
    _isPossible(name, entity) {
        if (Date.now() < (this.tried.get(`${entity.id} ${name}`) ?? 0)) return false;
        const { current } = this.runner;
        return name !== 'hit' && name !== 'round' || !entity.unseen && !!current && !!this.runner.tasks[current.name]?.passes?.includes(name);
    }

    /** What the orders say to do now: the upper line first, and to leave before all. Nothing in here weighs one choice against another. */
    _due(rows, creatures, state) {
        const ordered = creatures.filter(({ row }) => row);
        const near = ordered.filter(({ away, id }) => away < LEAVE_NEAR && !this.clear_of.has(id));
        const leaves = near.map(({ row }) => row.leave).filter(leave => leave !== null);
        const leave = leaves.length ? Math.max(...leaves) : undefined;
        const fighting = this.now?.choice.do === 'kill' && this.busy_since; // which looks to that itself
        if (!fighting && state.health <= leave) {
            const from = near.filter(({ row, id }) => row.leave !== null && state.health <= row.leave && Date.now() >= (this.tried.get(`${id} away`) ?? 0));
            if (from.length) return { row: from[0].row, do: 'away', low: true, leave, creatures: from };
        }
        for (const row of rows) {
            const own = ordered.filter(entity => entity.row === row);
            for (const name of row.do) {
                const able = own.filter(entity => row.do.find(step => this._isPossible(step, entity)) === name && !(name === 'away' && this.clear_of.has(entity.id)));
                if (name !== 'ignore' && able.length) return { row, do: name, low: false, leave, creatures: able, more: row.do.indexOf(name) < row.do.length - 1 };
            }
        }
        const let_be = ordered.filter(({ row, id }) => row.do.includes('ignore') && !this.clear_of.has(id));
        return let_be.length ? { row: let_be[0].row, do: 'ignore', low: false, leave, creatures: let_be.filter(({ row }) => row === let_be[0].row) } : null;
    }

    _decide(rows, creatures, state) {
        // one that gets away does so until it is clear, though they are far enough off for a line further down in between
        if (this.now?.choice.do === 'away' && this.busy_since) return;
        const due = this._due(rows, creatures, state);
        const key = due && `${rows.indexOf(due.row)} ${due.do} ${due.low}`;
        if (key !== (this.next?.key ?? null)) this.next = due && { key, states: 0 };
        if (!due) {
            // what is being carried out finds its own end
            if (this.now && !this.busy_since) {
                this.runner.choose(null, this.runner.driver);
                this.now = null;
            }
            return;
        }
        this.next.states++;
        const { now } = this;
        if (now?.key === key) {
            now.choice.ids = due.creatures.flatMap(({ id }) => id ?? []);
            now.choice.leave = due.leave ?? now.choice.leave; // it is out of view for a moment
            now.choice.spare = this._ignored(creatures);
            const unseen = due.creatures.find(entity => entity.unseen);
            now.choice.unseen = unseen && { from: unseen.from };
            if (due.do === 'kill') for (const { id } of due.creatures) this.held.set(id, due.row);
            if (!this.meeting) return;
            for (const { id } of due.creatures) this.meeting.ids.add(id);
            now.choice.record = this._tell(due, state);
            return;
        }
        if (this.next.states < REACTION_TICKS) return; // nobody is quicker than that
        this._choose(due, key, creatures, state);
    }

    _ignored(creatures) {
        return creatures.filter(({ row }) => row?.do[0] === 'ignore').map(({ id }) => id);
    }

    _choose(due, key, creatures, state) {
        const { runner } = this;
        const unseen = due.creatures.find(entity => entity.unseen);
        const choice = {
            do: due.do, leave: due.leave, low: due.low, more: due.more, ids: due.creatures.flatMap(({ id }) => id ?? []), unseen: unseen && { from: unseen.from },
            named: due.row.who.some(({ player }) => player !== undefined), spare: this._ignored(creatures),
            begun: () => { this.busy_since ??= Date.now(); },
            done: (result) => {
                if (choice.over) return;
                choice.over = true;
                this._done(choice, result);
            },
        };
        if (!runner.choose(choice, runner.driver)) return;
        this.held.clear();
        if (due.do === 'kill') for (const { id } of due.creatures) this.held.set(id, due.row);
        this.now = { key, choice };
        this._meet(due.creatures, state);
        choice.record = this._tell(due, state);
    }

    /** What was chosen has been carried out, or could not be. */
    _done(choice, { ok, why }) {
        const now = Date.now();
        if (this.meeting && this.busy_since) this.meeting.busy += now - this.busy_since;
        this.busy_since = null;
        this.held.clear();
        this.track = []; // it stood still for that, and not for the job
        if (choice.record) choice.record.ended = why;
        const got_away = why === 'away';
        if (got_away) this.clear_at = now;
        const name = choice.do === 'kill' && !['killed', 'gone', 'changed', 'no way', 'no blow', 'too long'].includes(why) ? 'away' : choice.do; // a fight that was left
        // it ran from all that were there, and not only from those it is about
        for (const id of got_away && this.body.state ? new Set([...choice.ids, ...this.there, ...this.meeting?.ids ?? []]) : []) {
            const entity = this.body.memory.entity(id);
            if (entity) this.clear_of.set(id, distance(entity, this.body.state));
        }
        for (const id of [...choice.ids, ...choice.unseen ? [null] : []]) {
            if (!ok) this.tried.set(`${id} ${name}`, now + (why === 'no way' || why === 'no blow' || why === 'too long' ? HOPELESS_MS : LOST_MS));
        }
        if (this.now?.choice === choice) this.now = null;
    }

    // ---- telling, and writing down ----

    _meet(creatures, state) {
        const { current } = this.runner;
        this.meeting ??= {
            see_all: !!this.body.sees_all, began: Date.now(), last: Date.now(), ids: new Set(), shown: new Set(), kinds: new Set(), choices: [], hits: {}, lost: 0, busy: 0, by: this.driver.name, task: current && !current.reflex ? { name: current.name, params: current.params } : null,
            scene: this._scene(creatures, state),
        };
        for (const { id } of creatures) this.meeting.ids.add(id);
        return this.meeting;
    }

    /** What there was to go by. Without the names of players. */
    _scene(creatures, state) {
        const { items = [] } = this.runner.reflexes;
        return {
            you: { health: Math.round(state.health * 10) / 10, hunger: state.food, at: [state.x, state.y, state.z].map(Math.round), dimension: state.dimension, moving: this.was_moving, wears: items.filter(({ slot }) => slot >= 36 && slot < 40).map(({ name }) => name), hotbar: items.filter(({ slot }) => slot < 9).map(({ name }) => name) },
            creatures: creatures.map(entity => ({ kind: kindOf(entity), away: Math.round(entity.away * 10) / 10, ...Object.fromEntries(Object.entries(entity.is).filter(([, is]) => is)), holds: entity.holds, wears: entity.wears })),
        };
    }

    /**
     * One line for the owner, with who chose. Not for each creature, and not again for the same: there is a new one when something else is chosen, when
     * another kind of creature comes to it, and when all of them are others than before.
     */
    _tell(due, state) {
        const { meeting } = this;
        const last = meeting.choices.at(-1);
        const same = last?.what === due.do && last.order === orderText(due.row) && last.low === due.low;
        const others = due.creatures.every(({ id }) => !meeting.shown.has(id));
        if (!same) meeting.kinds.clear();
        const creatures = same && !others ? due.creatures.filter(entity => !meeting.kinds.has(kindOf(entity))) : due.creatures;
        for (const entity of due.creatures) {
            meeting.shown.add(entity.id);
            meeting.kinds.add(kindOf(entity));
        }
        if (!creatures.length) return last;
        const what = due.low ? `away, health ${Math.round(state.health)}` : due.do;
        meeting.choices.push({ what: due.do, low: due.low, who: 'order', order: orderText(due.row), after_s: Math.round((Date.now() - meeting.began) / 100) / 10 });
        const way = this._heading(state) ?? state.yaw;
        const nearest = creatures.toSorted((a, b) => a.away - b.away)[0];
        this.show(`${listed(creatures)} ${whereabouts(nearest, state, way)}: ${what} (order)`);
        return meeting.choices.at(-1);
    }

    _wasHit(hurt, lost, creatures, state) {
        const by = hurt.by === undefined ? undefined : creatures.find(({ id }) => id === hurt.by) ?? this.body.memory.entity(hurt.by);
        const entity = by ?? creatures.find(({ unseen }) => unseen) ?? creatures.find(({ is, fresh }) => is.hit && !fresh) ?? { id: null, unseen: true, from: hurt.from, away: 1, is: {} };
        const meeting = this._meet([{ away: 0, is: {}, ...entity }], state);
        const kind = kindOf(entity);
        const about = meeting.hits[kind] ??= { times: 0, lost: 0 };
        about.times++;
        this.last_hit = { at: Date.now(), about };
        this._cost(about, lost);
        // one who hit is a player: the reflexes tell who
        if (about.times > 1 || entity.player !== undefined) return;
        const { row } = entity;
        const { current } = this.runner;
        const goes_on = current && !current.reflex ? `${current.name} goes on` : 'nothing is done about it';
        const leaves = row && row.leave !== null && state.health <= row.leave; // that is told when it is done
        const then = this.busy_since || leaves ? '' : row?.do[0] === 'ignore' || row?.do.includes('ignore') && this.now?.choice.do === 'ignore' ? `Your order is to ignore it, so ${goes_on}.` : row ? '' : `You have no order that fits it, so ${goes_on}.`;
        this._report(`${capital(aOr(kind))} hit you: ${Math.round(state.health)} of 20 health left. ${then}`.trim(), !row);
    }

    _cost(about, lost) {
        about.lost += lost;
        if (this.meeting) this.meeting.lost += lost;
    }

    /** Tells the driver. news: it may want to know at once. */
    _report(text, news = false) {
        const { runner } = this;
        if (runner.current && !runner.current.reflex) runner.current.log.push(text);
        else runner.emit('reflex', text, runner.driver);
        if (news) runner.emit('news', text, runner.driver);
    }

    /** How often it was hit in all, when that was more than was told. */
    _sum() {
        const more = Object.entries(this.meeting?.hits ?? {}).filter(([, { times, told = 1 }]) => times > told);
        for (const [, about] of more) about.told = about.times;
        return more.map(([kind, { times, lost }]) => `${capital(aOr(kind))} hit you ${times} times in all, which cost ${Math.round(lost)} health.`).join(' ');
    }

    _taskEnds(run) {
        if (run.by === 'vision') return;
        const sum = this._sum();
        if (sum) run.log.push(sum);
    }

    _stop(why) {
        this._over(why);
        this._reset();
        this.busy_since = null;
        this.driver = null;
    }

    /** The owner switched the vision mode. What is known of creatures in one is not told or written down in the other. */
    _switchTo(see_all) {
        const { meeting } = this;
        if (meeting?.see_all) this.meeting = this.last = null;
        else if (meeting) this._over('the vision mode was switched', false);
        this.last_hit = null;
        this._stop();
        this.book.switchTo(see_all);
    }

    /** The meeting is over, and is written down. */
    _over(why, tell = true) {
        const { meeting } = this;
        if (!meeting) return;
        const sum = tell && this._sum();
        if (sum && this.runner.driver) this._report(sum);
        this.meeting = null;
        if (this.busy_since) meeting.busy += Date.now() - this.busy_since;
        const { began, last, scene, task, by, choices, hits, lost, busy } = meeting;
        this.last = { at: new Date(began).toISOString(), driver: by, task, scene, choices, over: why, hits, seconds: Math.round((last - began) / 100) / 10, seconds_job_waited: Math.round(busy / 100) / 10, health_lost: Math.round(lost * 10) / 10 };
        if (!this.folder) return;
        const folder = meeting.see_all ? path.join(this.folder, SEE_ALL_FOLDER) : this.folder;
        const file = path.join(folder, 'meetings.jsonl');
        try {
            mkdirSync(folder, { recursive: true });
            if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > FILE_BYTES) renameSync(file, `${file}.old`);
            appendFileSync(file, JSON.stringify(this.last) + '\n');
        } catch (err) {
            console.error('Could not write down a meeting with creatures:', err.message);
        }
    }
}
