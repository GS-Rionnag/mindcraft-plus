import { attacks, blowsFor, isBlow, isLit, isShooter, kitOf } from './foes.js';
import { distance } from './look.js';

// What there is to know in a danger, in one short line, for a model that decides what to do about it. No advice is in it.

const FRESH_MS = 1500;
const FAR = 24; // blocks
const OVER_MS = 400; // creatures are reported five times a second, and stand for a moment while they walk
const COMES = 0.5; // blocks a second
const LISTED = 5;
const HURT_MS = 10_000; // after which one that hurt the player, and has not come at it since, is not taken to be at it any more
const STAYS_MS = 3000; // for which one that is out of view is taken to be there yet
const TICK_MS = 50;

/** Tells which creatures come nearer by themselves, and not only because the player walks up to them. */
export class Approach {
    constructor(body) {
        this.body = body;
        this.were = new Map(); // id: {x, z, at, pace}
        this.hurt_at = new Map(); // id: when it hurt the player last
        this.at_it = new Map(); // id: when one of these came at the player last
        // The last blow, when it was not seen who gave it: {at, from: yaw, stood: id}. Who stood there when it looked is only a guess. It is
        // for getting away and for telling, and nobody may be hit because of it.
        this.unseen = null;
        this.hurts = undefined;
        body.on('state', state => { this._notice(state); });
    }

    _notice(state) {
        this.sawHurt(state);
        for (const { id, living, seen_at, x, z } of this.body.memory.entities) {
            if (!living) continue;
            const was = this.were.get(id);
            if (was && seen_at - was.at < OVER_MS) continue;
            const pace = was && seen_at - was.at < 3 * OVER_MS ? (Math.hypot(was.x - state.x, was.z - state.z) - Math.hypot(x - state.x, z - state.z)) / (seen_at - was.at) * 1000 : null;
            this.were.set(id, { x, z, at: seen_at, pace });
            if (pace > COMES && this.hurters().has(id)) this.at_it.set(id, Date.now());
        }
        if (this.were.size > 200) for (const id of this.were.keys()) if (!this.body.memory.entity(id)) this.were.delete(id);
    }

    sawHurt({ hurt }) {
        if (!hurt) return;
        const at = Date.now() - (hurt.ago ?? 0) * TICK_MS;
        if (hurt.by !== undefined) this.hurt_at.set(hurt.by, at);
        if (hurt.count === this.hurts) return;
        this.hurts = hurt.count;
        this.hurters(); // forgets a guess of long ago
        if (hurt.by !== undefined) {
            if (isBlow(hurt)) this.unseen = null;
        } else if (isBlow(hurt) && hurt.from !== undefined) {
            // most likely the same again, if it is there yet
            const before = this.body.memory.entity(this.unseen?.stood);
            this.unseen = { at, from: hurt.from, stood: before && !before.dying && Date.now() - before.seen_at < STAYS_MS ? before.id : undefined };
        }
    }

    /** The last blow, when it is not long ago and it was not seen who gave it. */
    unseenBlow(within = HURT_MS) {
        return this.unseen && Date.now() - this.unseen.at < within ? this.unseen : null;
    }

    /** Takes one for whoever gave that blow. */
    guess(id) {
        this.unseen.stood = id;
        this.at_it.set(id, Date.now());
    }

    _since(id, at) {
        return Date.now() - Math.max(at, this.at_it.get(id) ?? 0);
    }

    /** The ids of those who hurt the player and have been at it in the last seconds, with whom it takes for one of them. */
    hurters() {
        for (const [id, at] of this.hurt_at) if (this._since(id, at) > HURT_MS) this.hurt_at.delete(id);
        if (this.unseen && this._since(this.unseen.stood, this.unseen.at) > HURT_MS) this.unseen = null;
        const ids = new Set(this.hurt_at.keys());
        for (const id of this.at_it.keys()) if (!ids.has(id) && id !== this.unseen?.stood) this.at_it.delete(id);
        if (this.unseen?.stood !== undefined) ids.add(this.unseen.stood);
        return ids;
    }

    /** Whether it saw this one hurt the player. */
    saw(id) {
        return this.hurt_at.has(id);
    }

    /** Seconds since it did. */
    hitAgo(id) {
        return Math.round((Date.now() - this.hurt_at.get(id)) / 1000);
    }

    /** true, false, or undefined when it was not watched for long enough. */
    comes(id) {
        const pace = this.were.get(id)?.pace;
        return typeof pace === 'number' ? pace > COMES : undefined;
    }
}

const watched = new WeakMap();
/** What a stand-in for a body has the body itself under, so that one watcher does for all of them. */
export const REAL = Symbol('the body itself');
/** The one that watches for this body, from the first time it is asked for. */
export function approachOf(body) {
    body = body[REAL] ?? body;
    if (!watched.has(body)) watched.set(body, new Approach(body));
    return watched.get(body);
}

/** The ids of those who hurt the player lately. */
export function hurters(body, state) {
    const approach = approachOf(body);
    approach.sawHurt(state); // of this state it may not have heard yet
    return approach.hurters();
}

/** Those that attack or would, as far as one can tell, nearest first and with away: also those that are not to be hit, such as a player. */
export function threatsTo(body, state, { fresh = FRESH_MS, far = FAR } = {}) {
    const by = hurters(body, state);
    return body.memory.entities.filter(({ living, seen_at }) => living && Date.now() - seen_at < fresh)
        .map(entity => ({ ...entity, away: distance(entity, state) }))
        .filter(entity => entity.away < far && attacks(entity, entity.away, by))
        .sort((a, b) => a.away - b.away);
}

/** A friend who hit once by mistake and then walks along is told of for long, and the age of the blow tells that apart. */
const hitTold = (seconds) => seconds < 5 ? 'hit you' : `hit you ${seconds} seconds ago`;

/** How long a fight with it would be. How hurt it is does not show, so this is for one that is not. */
function blowsTold(entity, melee) {
    const blows = entity.player === undefined && blowsFor(melee, entity);
    if (!blows) return null;
    return `takes ${blows.plain} ${blows.plain === 1 ? 'blow' : 'blows'} when unhurt${blows.critical < blows.plain ? `, ${blows.critical} if all are critical` : ''}`;
}

function told(entity, approach, by, melee) {
    const comes = approach.comes(entity.id);
    const does = isLit(entity) ? 'about to blow up' : isShooter(entity) && entity.using ? 'drawing its bow' : comes ? 'coming' : comes === false ? 'not coming' : null;
    const looks = [entity.baby && 'baby', does, by.has(entity.id) && (approach.saw(entity.id) ? hitTold(approach.hitAgo(entity.id)) : 'stood where the blow came from'), entity.burning && 'burning', entity.holds && `holds ${entity.holds}`, entity.wears && `wears ${entity.wears.join(' and ')}`, blowsTold(entity, melee)].filter(Boolean);
    return `${entity.player === undefined ? entity.type : `player ${entity.player}`} (entity ${entity.id}) ${[`${Math.round(entity.away)} blocks away`, ...looks].join(', ')}`;
}

/** How much a tool lasts yet. */
function worn(items, slot) {
    const { uses, uses_left } = items.find(item => item.slot === slot) ?? {};
    return uses ? ` (${uses_left} of ${uses} uses left)` : '';
}

const enchanted = ({ enchants }) => enchants ? ` with ${Object.entries(enchants).map(([name, level]) => `${name} ${level}`).join(' and ')}` : '';

/** What the player has for a fight: "iron_sword, bow with 12 arrows, shield". */
function armed(items, selected) {
    const { melee, better, bow, shield, shield_at } = kitOf(items, selected);
    const arrows = items.filter(({ name }) => /^(arrow|spectral_arrow|tipped_arrow)$/.test(name)).reduce((sum, { count }) => sum + count, 0);
    return [
        melee.name ? `${melee.name}${enchanted(melee)}${worn(items, melee.slot)}` : 'bare hands',
        better && `a better ${better} outside your hotbar`,
        bow && `${bow.name} with ${arrows} arrows`,
        shield ? 'shield' : shield_at !== undefined && 'a shield that is not in your off hand',
    ].filter(Boolean).join(', ');
}

/** The facts in one line. */
export async function situation(ctx) {
    const inventory = await ctx.body.inventory();
    return facts(ctx.body, await ctx.nextState(), inventory);
}

/** The same at once, with the inventory as it was last seen. */
export function facts(body, state, { items, selected }) {
    const threats = threatsTo(body, state);
    const approach = approachOf(body), by = hurters(body, state);
    const more = threats.length - LISTED;
    const { melee } = kitOf(items, selected);
    return `${approach.unseen ? 'You did not see who hit you. ' : ''}Enemies in view: ${threats.slice(0, LISTED).map(entity => told(entity, approach, by, melee)).join('; ') || 'none'}${more > 0 ? `; ${more} more` : ''}. ` +
        `You have ${Math.round(state.health)} of 20 health, ${state.food} of 20 hunger, ${armed(items, selected)}.`;
}
