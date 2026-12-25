import { isLit, isShooter, isThreat, kitOf } from './foes.js';
import { distance } from './look.js';

// What there is to know in a danger, in one short line, for a model that decides what to do about it. No advice is in it.

const FRESH_MS = 1500;
const FAR = 24; // blocks
const OVER_MS = 400; // creatures are reported five times a second, and stand for a moment while they walk
const COMES = 0.5; // blocks a second
const LISTED = 5;

/** Tells which creatures come nearer by themselves, and not only because the player walks up to them. */
export class Approach {
    constructor(body) {
        this.body = body;
        this.were = new Map(); // id: {x, z, at, pace}
        body.on('state', state => { this._notice(state); });
    }

    _notice(state) {
        for (const { id, living, seen_at, x, z } of this.body.memory.entities) {
            if (!living) continue;
            const was = this.were.get(id);
            if (was && seen_at - was.at < OVER_MS) continue;
            const pace = was && seen_at - was.at < 3 * OVER_MS ? (Math.hypot(was.x - state.x, was.z - state.z) - Math.hypot(x - state.x, z - state.z)) / (seen_at - was.at) * 1000 : null;
            this.were.set(id, { x, z, at: seen_at, pace });
        }
        if (this.were.size > 200) for (const id of this.were.keys()) if (!this.body.memory.entity(id)) this.were.delete(id);
    }

    /** true, false, or undefined when it was not watched for long enough. */
    comes(id) {
        const pace = this.were.get(id)?.pace;
        return typeof pace === 'number' ? pace > COMES : undefined;
    }
}

const watched = new WeakMap();
/** The one that watches for this body, from the first time it is asked for. */
export function approachOf(body) {
    if (!watched.has(body)) watched.set(body, new Approach(body));
    return watched.get(body);
}

/** Those that attack or would, as far as one can tell, nearest first and with away. */
export function threatsTo(body, state, { hurt_by, fresh = FRESH_MS, far = FAR } = {}) {
    return body.memory.entities.filter(({ living, seen_at }) => living && Date.now() - seen_at < fresh)
        .map(entity => ({ ...entity, away: distance(entity, state) }))
        .filter(entity => entity.away < far && isThreat(entity, entity.away, hurt_by))
        .sort((a, b) => a.away - b.away);
}

function told(entity, approach) {
    const comes = approach.comes(entity.id);
    const does = isLit(entity) ? 'about to blow up' : isShooter(entity) && entity.using ? 'drawing its bow' : comes ? 'coming' : comes === false ? 'not coming' : null;
    const looks = [does, entity.burning && 'burning', entity.holds && `holds ${entity.holds}`, entity.wears && `wears ${entity.wears.join(' and ')}`].filter(Boolean);
    return `${entity.type} (entity ${entity.id}) ${[`${Math.round(entity.away)} blocks away`, ...looks].join(', ')}`;
}

/** How much a tool lasts yet. */
function worn(items, slot) {
    const { uses, uses_left } = items.find(item => item.slot === slot) ?? {};
    return uses ? ` (${uses_left} of ${uses} uses left)` : '';
}

/** What the player has for a fight: "iron_sword, bow with 12 arrows, shield". */
function armed(items, selected) {
    const { melee, better, bow, shield, shield_at } = kitOf(items, selected);
    const arrows = items.filter(({ name }) => /^(arrow|spectral_arrow|tipped_arrow)$/.test(name)).reduce((sum, { count }) => sum + count, 0);
    return [
        melee.name ? `${melee.name}${worn(items, melee.slot)}` : 'bare hands',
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
    const threats = threatsTo(body, state, { hurt_by: state.hurt?.by });
    const approach = approachOf(body);
    const more = threats.length - LISTED;
    return `Enemies in view: ${threats.slice(0, LISTED).map(entity => told(entity, approach)).join('; ') || 'none'}${more > 0 ? `; ${more} more` : ''}. ` +
        `You have ${Math.round(state.health)} of 20 health, ${state.food} of 20 hunger, ${armed(items, selected)}.`;
}
