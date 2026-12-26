import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs';
import path from 'path';
import process from 'process';
import { REACTION_TICKS } from './human.js';
import { speedOf } from './estimate.js';
import { fits, harms, nameIn, needsOwner, orderText, parseOrders } from './orders.js';
import { ANSWER_MS, question, readAnswer } from './question.js';
import { SEE_ALL_FOLDER } from './see_all_folder.js';
import { approachOf, hurters } from './skills/danger.js';
import { isBlow, isLit, isShooter, isThreat, kitOf } from './skills/foes.js';
import { isHidden, lineOver } from './skills/ground.js';
import { offeredBy } from './skills/index.js';
import { distance, flatDistance, yawTo } from './skills/look.js';
import { along } from './skills/footwork.js';
import { wrap } from './skills/stance.js';

// Goes by the orders for creatures, see orders.js: looks in every state whom they are about, and tells the TaskRunner what is chosen
// (TaskRunner.choose), which carries it out. It makes no choice itself, also not where there is no order: then the task goes on, and what
// happened is told. With a quick model that one is asked first, see question.js, and its answer goes before the orders. Each meeting with creatures is written down, with what was chosen and what it cost.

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
const AGAIN_MS = 2000; // between two questions about the same
const HEALTH_LOST = 4; // after which it is asked again
const ACTS_AT = 10; // blocks at which an order has to begin, if no answer has come
const SAID_LINES = 3; // of the owner
const LET_BE_MS = 60_000; // for so long one that is let be is not asked about again
const EARLIER = 5; // meetings that are told of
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
     * @param {Asker} [options.asker] - asks the quick model. Without one the orders decide alone.
     * @param {function(): string[]} [options.said] - what the owner wrote last.
     * @param {function(string[])} [options.spent] - hears of the words of the owner that no longer count, since the job they were for is over.
     */
    constructor(runner, { isKind, show = () => {}, folder = null, keep = false, asker = null, said = () => [], spent = () => {} }) {
        this.spent = spent;
        this.players = new Set(); // names, which are kept out of what is written down
        this.let_be = null; // the last answer to leave some alone, as {answer, until, did: Map(id: Set of what it did then)}
        this.asker = asker;
        this.said = said;
        this.earlier = []; // {kind, do, seconds, lost} of meetings that are over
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
        this._wordsOver(); // the job is over that they were for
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
     * @param {function(string): boolean} [ownerSaid] - whether the owner asked for an attack on the one with this name.
     * @returns {{ok: boolean, text: string}} what to tell whoever wrote them.
     */
    write(name, text, ownerSaid) {
        const { rows, problems } = parseOrders(text, { offered: this.offered, isKind: this.isKind, ownerSaid });
        if (problems.length) return { ok: false, text: `Nothing was changed. These orders cannot be used:\n${problems.join('\n')}` };
        this.book.set(name, { rows, asked: true });
        for (const { player } of rows.flatMap(({ who }) => who)) if (player) this.players.add(player);
        this.let_be = null;
        if (this.runner.driver?.name === name) {
            this._reset();
            this.runner.choose(null, this.runner.driver);
        }
        if (!rows.length) return { ok: true, text: 'You have no orders for creatures now. Your jobs go on whatever creatures do, and you are told.' };
        const unseen = rows.some(({ who }) => who.some(({ unseen: is, enemy }) => is || enemy)) ? '' : '\nNo line fits an attacker that you do not see: then your job goes on.';
        return { ok: true, text: `Your orders for creatures, as they were understood:\n${this.text(name)}${unseen}` };
    }

    /**
     * The owner's word to attack a player, pet, villager or named creature is for one job, and not for good.
     * @param {string[]} [names] - of the drivers whose job is over. All of them if not given.
     * @returns {string} what to tell them, if there was such an order.
     */
    _wordsOver(names = [...this.book.orders.keys()]) {
        const over = [];
        for (const name of names) {
            const about = this.book.orders.get(name);
            const spent = (row) => harms(row) ? row.who.filter(needsOwner) : [];
            const words = about?.rows?.flatMap(row => spent(row).flatMap(needsOwner)) ?? [];
            if (!words.length) continue;
            over.push(...about.rows.filter(row => spent(row).length).map(row => `"${orderText({ ...row, why: '' })}"`));
            const rows = about.rows.map(row => ({ ...row, who: row.who.filter(one => !spent(row).includes(one)) })).filter(({ who }) => who.length);
            this.book.set(name, { ...about, rows });
            this.spent(words);
            if (this.runner.driver?.name !== name) continue;
            this._reset();
            this.runner.choose(null, this.runner.driver);
        }
        return over.length ? `Over with this job, since the owner's word was for this one only: ${over.join(', ')}. For another ask the owner again.` : '';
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
        this.asking = null; // the question that is out, see _ask
        this.answer = null; // the order that was made of the last answer
        this.asked_about = null; // {kinds, count, health, job, at, last}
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
            this.asker?.warmUp();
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
        const orders = this.book.orders.get(driver.name)?.rows ?? [];
        this._hear(orders, creatures);
        const rows = this.answer ? [this.answer, ...orders] : orders;
        this._sort(rows, creatures, state);
        this._overrule(rows, creatures, state);
        if (this.asker) this._ask(creatures, state);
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
            if (entity.player) this.players.add(entity.player);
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

    // ---- the quick question ----

    /** Whom a question is about: those that attack or would. What else is there is no matter for a quick model. */
    _matters(creatures) {
        return creatures.filter(entity => !this.clear_of.has(entity.id) && !entity.unseen && !isKept(entity) && (entity.is.hit || isThreat(entity, entity.away)));
    }

    /** Asks when there is something new to decide, one question at a time. */
    _ask(creatures, state) {
        const now = Date.now();
        this.will_ask = false;
        const about = this._matters(creatures), unseen = creatures.some(entity => entity.unseen);
        const { asked_about: before, runner } = this;
        if (before && now - before.last > OVER_MS) {
            this.asked_about = this.answer = null;
            return;
        }
        if (!about.length && !unseen) return;
        if (before) before.last = now;
        if (this._areLetBe(about, unseen, state, now)) return;
        if (this.now?.choice.low) return; // it gets away, and that is no question
        // it takes a moment to see where they go, and where the player does
        if (about.some(({ id, is }) => is.coming === undefined && now - this.first_seen.get(id) < LOOKS_MS) || this.was_moving === undefined && runner.current && !this.busy_since) {
            this.will_ask = !before && this.asker.ready;
            return;
        }
        const kinds = new Set(about.map(kindOf));
        if (unseen) kinds.add('unseen');
        const job = runner.current && !runner.current.reflex ? runner.current : before?.job ?? null;
        const is_new = !before || [...kinds].some(kind => !before.kinds.has(kind));
        const changed = before && now - before.at >= AGAIN_MS && !this.asking &&
            (before.health - state.health >= HEALTH_LOST || about.length >= 2 * Math.max(before.count, 1) || before.job !== job || before.moving !== this.was_moving || this.answer?.asked.failed);
        if (!is_new && !changed || !this.asker.ready) return;
        this.asked_about = { kinds: new Set([...before?.kinds ?? [], ...kinds]), count: about.length, health: state.health, job, moving: this.was_moving, at: now, last: now };
        const { text, costs } = question(this._questionScene(about, unseen, state));
        // the creatures come at the player, and it goes towards them
        const pace = this._pace();
        const reaches = Math.min(...about.map(entity => (entity.away - ACTS_AT) / ((speedOf(entity) ?? Infinity) + pace) * 1000), unseen ? 0 : Infinity);
        this.asking = {
            question: this.asker.ask(text), text, costs, stop: this.stops, driver: runner.driver, job: runner.current?.reflex ? null : runner.current, has_job: !!job,
            ids: new Set(about.map(({ id }) => id).concat(unseen ? [null] : [])), who: about.map(({ type, baby }) => ({ type, ...baby !== undefined && { baby } })), until: now + Math.min(ANSWER_MS, Math.max(0, reaches || 0)),
        };
    }

    /**
     * Whether all of them were let be by an answer less than a minute ago, and do nothing they did not do then. That answer goes on, also in
     * the next job: a few short ones beside a zombie used up the questions of an hour.
     */
    _areLetBe(about, unseen, state, now) {
        const { let_be } = this;
        if (!let_be || now >= let_be.until || let_be.driver !== this.runner.driver || unseen || let_be.health - state.health >= HEALTH_LOST) return false;
        if (!about.every(({ id, is }) => let_be.did.has(id) && Object.keys(is).every(what => !is[what] || let_be.did.get(id).has(what)))) return false;
        if (this.answer !== let_be.answer) {
            this.answer = let_be.answer;
            this.asked_about = { kinds: new Set(about.map(kindOf)), count: about.length, health: let_be.health, job: this.runner.current, moving: this.was_moving, at: now, last: now };
        }
        return true;
    }

    _pace() {
        return this.track.length > 1 ? flatDistance(this.track[0], this.track.at(-1)) / (this.track.length - 1) * 20 : 0;
    }

    _questionScene(about, unseen, state) {
        const { runner } = this;
        const moving = this.was_moving ?? !!runner.current?.params?.target; // it was in a fight before that showed
        const { items = [], selected = 0 } = runner.reflexes;
        const way = this._heading(state) ?? state.yaw;
        const { current } = runner;
        const { params } = current ?? {};
        const at = params?.target?.block_loc;
        const { melee } = kitOf(items, selected);
        const weapon = items.find(({ slot }) => slot === melee.slot);
        const row = about.find(({ row: of_it }) => of_it?.why)?.row;
        const room = moving ? roomBeside(this.body.memory, state, way) : undefined;
        return {
            job: current && !current.reflex ? `${current.name} ${JSON.stringify(params)}` : '', to_go: at && moving ? flatDistance({ x: at[0] + 0.5, z: at[2] + 0.5 }, state) : undefined,
            said: this.said().slice(-SAID_LINES), reason: row?.asked ? undefined : row?.why,
            you: { health: state.health, food: state.food, wears: items.filter(({ slot }) => slot >= 36 && slot < 40).map(({ name }) => name), weapon: melee.name, uses: weapon?.uses, uses_left: weapon?.uses_left, moving: !!moving, pace: this._pace() || undefined, sprinting: this._pace() > 5 },
            creatures: about.toSorted((a, b) => a.away - b.away).map(entity => {
                const aside = wrap(yawTo(state, entity) - way) * Math.PI / 180, flat = flatDistance(entity, state);
                return { ...entity, moving, coming: entity.is.coming, ahead: flat * Math.cos(aside), aside: flat * Math.sin(aside) };
            }),
            unseen, room, offered: this.offered.filter(name => ['kill', 'away', 'ignore'].includes(name) || current && runner.tasks[current.name]?.passes?.includes(name)), earlier: this._earlier(about),
        };
    }

    /** What came of the same choices before, of the last meetings with this kind. */
    _earlier(about) {
        const kinds = new Set(about.map(kindOf));
        const same = this.earlier.filter(({ kind }) => kinds.has(kind));
        return Object.entries(Object.groupBy(same, ({ kind, do: what }) => `${what}, ${kind}`)).map(([what, all]) => {
            const last = all.slice(-EARLIER), mean = (key) => last.reduce((sum, one) => sum + one[key], 0) / last.length;
            return `${what}, ${all.length === 1 ? 'once' : `${all.length} times`}: ${Math.round(mean('seconds'))} s, ${Math.round(mean('lost'))} health lost${all.length > 1 ? ' on average' : ''}`;
        });
    }

    /** Takes the answer when it is there. A late one, and one to a question that is not open any more, is dropped. */
    _hear(orders, creatures) {
        const { asking } = this;
        if (!asking) return;
        const { question: { at, answer, failed, seconds } } = asking;
        const { runner } = this;
        const job = runner.current?.reflex ? asking.job : runner.current;
        // another job, or none any more: what was asked does not count for that
        if (asking.driver !== runner.driver || job !== asking.job) {
            this.asking = null;
            return;
        }
        const late = Date.now() - at > ANSWER_MS;
        if (answer === null && !failed && !late) return;
        this.asking = null;
        const read = answer === null || late ? null : readAnswer(answer, this.offered);
        this.asker.count(!!read);
        if (!read) return;
        const there = creatures.filter(({ id }) => asking.ids.has(id));
        if (!there.length) return;
        let { leave } = read, note = '';
        if (leave === undefined || read.do[0] === 'kill' && leave === null) {
            // the orders say it, those for the same creatures before all
            const ordered = orders.filter(row => row.leave !== null && row.who.some(who => there.some(entity => isMeant(who, entity)))).map(row => row.leave);
            const said = leave;
            leave = ordered.length ? Math.max(...ordered) : null;
            note = ` It ${said === null ? 'said never to leave' : 'gave no health to leave at'}${ordered.length ? `, so ${leave} counts, from your orders` : said === null ? ', and you have no order that says otherwise' : ', and neither do your orders'}.`;
        }
        const who = read.all ? asking.who : [...asking.ids].map(id => id === null ? { unseen: true } : { id });
        this.answer = { who, number: undefined, distance: [], health: [], is: {}, do: read.do, leave, why: read.why, asked: { at, seconds, costs: asking.costs, note, failed: false } };
        this.let_be = read.do[0] !== 'ignore' ? null : {
            answer: this.answer, until: Date.now() + LET_BE_MS, driver: runner.driver, health: this.health,
            did: new Map(there.map(({ id, is }) => [id, new Set(Object.keys(is).filter(what => is[what]))])),
        };
    }

    /** Whether an order waits for the answer to a question about the same creatures. To get away at a low health waits for nothing. */
    _waits(due) {
        const { asking } = this;
        if (due.low || due.row.asked) return false;
        if (this.will_ask) return due.creatures.every(({ away }) => away > ACTS_AT);
        return !!asking && Date.now() < asking.until && due.creatures.every(({ id }) => asking.ids.has(id));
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
        const key = due && `${due.row.asked ? `asked ${due.row.asked.at}` : rows.indexOf(due.row) - (this.answer ? 1 : 0)} ${due.do} ${due.low}`;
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
        // to leave another alone is no reason to stop fighting one that is out of view for a moment
        if (now?.choice.do === 'kill' && this.busy_since && due.do === 'ignore' && !due.creatures.some(({ id }) => now.choice.ids.includes(id))) return;
        // The answer says to do what is being done by an order already: that goes on. So does a fight when the line changes, as from one that
        // hit unseen to the zombie it was: begun anew each time, it stood there without a blow
        if (now && now.key !== key && (due.row.asked || due.do === 'kill') && this.busy_since && now.choice.do === due.do && !due.low && !now.choice.low) {
            now.key = key;
            now.choice.record = this._tell(due, state);
        }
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
        if (this._waits(due)) return;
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
        if (!ok && this.answer && choice.record?.who === 'asked') this.answer.asked.failed = true;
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
        const { asked } = due.row;
        const what = due.low ? `away, health ${Math.round(state.health)}` : due.do;
        meeting.choices.push({ what: due.do, low: due.low, who: asked ? 'asked' : 'order', order: orderText(due.row), ...asked && { answered_s: asked.seconds, expected: asked.costs[due.do] }, after_s: Math.round((Date.now() - meeting.began) / 100) / 10 });
        const way = this._heading(state) ?? state.yaw;
        const nearest = creatures.toSorted((a, b) => a.away - b.away)[0];
        this.show(`${listed(creatures)} ${whereabouts(nearest, state, way)}: ${what} (${asked ? `asked, ${asked.seconds.toFixed(1)} s` : 'order'})`);
        if (asked && !due.low && !same && asked.told !== due.do) this._report(`About ${listed(due.creatures)} a quick question was answered: ${due.row.do.join(', else ')}${due.row.why ? `, "${due.row.why}"` : ''}.${asked.note}`);
        if (asked && !due.low) asked.told = due.do;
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
        // when it broke off the job itself, for another, the order may have been written for that one
        const over = run.driver && run.by !== run.driver && this._wordsOver([run.driver.name]);
        if (over) run.log.push(over);
    }

    _stop(why) {
        this._over(why);
        this._reset();
        this.let_be = null;
        this.busy_since = null;
        this.driver = null;
        const over = this._wordsOver();
        if (over) this.runner.current?.log.push(over);
    }

    /** The owner switched the vision mode. What is known of creatures in one is not told or written down in the other. */
    _switchTo(see_all) {
        const { meeting } = this;
        if (meeting?.see_all) this.meeting = this.last = null;
        else if (meeting) this._over('the vision mode was switched', false);
        this.last_hit = null;
        this.earlier = [];
        this._stop();
        this.asker?.beginAnew();
        this.book.switchTo(see_all);
    }

    /** Names of other players stand in what a job was for, in orders, and in the reasons for those. */
    _withoutNames(text, key) {
        if (/^player(_name)?$/.test(key)) return 'a player';
        for (const name of this.players) text = text.replace(new RegExp(nameIn(name), 'giu'), 'a player');
        return text;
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
        for (const kind of new Set(scene.creatures.map(({ kind: name }) => name))) if (choices.length) this.earlier.push({ kind, do: choices[0].what, seconds: busy / 1000, lost });
        this.last = { at: new Date(began).toISOString(), driver: by, task, scene, choices, over: why, hits, seconds: Math.round((last - began) / 100) / 10, seconds_job_waited: Math.round(busy / 100) / 10, health_lost: Math.round(lost * 10) / 10 };
        if (!this.folder) return;
        const folder = meeting.see_all ? path.join(this.folder, SEE_ALL_FOLDER) : this.folder;
        const file = path.join(folder, 'meetings.jsonl');
        try {
            mkdirSync(folder, { recursive: true });
            if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > FILE_BYTES) renameSync(file, `${file}.old`);
            appendFileSync(file, JSON.stringify(this.last, (key, value) => typeof value === 'string' ? this._withoutNames(value, key) : value) + '\n');
        } catch (err) {
            console.error('Could not write down a meeting with creatures:', err.message);
        }
    }
}
