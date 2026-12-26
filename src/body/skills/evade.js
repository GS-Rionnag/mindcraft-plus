import { approachOf, hurters, situation, threatsTo } from './danger.js';
import { attacks, isBlow, isShooter, isThreat, kitOf, spared, wouldUse } from './foes.js';
import { along, inWater, step, wayOut } from './footwork.js';
import { distance, settle, yawTo } from './look.js';
import { Stance, wrap } from './stance.js';

// Keeping out of a fight: away from it, or behind a shield. When to do which is for the model to say.

const RUN_FRESH_MS = 6000; // where one who chases was seen counts for so long
const SAFE = 18; // blocks
const BLIND = 20; // states for a look the other way
const CAUGHT = 6; // blocks it has to gain between two blows, or it is not getting away
const LOOK = 22; // states at most, for half a turn
const TELLS = 5; // states in which all that is in view has been told of
const SIDE = 45; // degrees
const REACHES = 5; // blocks at which one may be by now that hit
const LATELY_MS = 5000;
const ROOM = 12; // blocks
const BLOWS = 3; // after which it is not either
const SURE_MS = 2500; // for so long one is about where it was seen
const HIDDEN_MS = 500; // out of view for longer than this, one is looked for where it was
const UNSEEN = 1.3; // blocks at which one is that hits and was not seen

/** Where one stands that hit from this side and is not in view. */
export function unseenAt(state, from) {
    const way = along(from);
    return { x: state.x + way.x * UNSEEN, z: state.z + way.z * UNSEEN };
}

/** Whether it was hurt by somebody, near or far, and not by poison, hunger or fire. */
const isAttack = (hurt) => !!hurt && (isBlow(hurt) || hurt.from !== undefined);

/** A look at who hit it, so that one can tell. When it was not seen, whoever stands there is taken for it. */
async function lookAtBlow(stance, state, from = state.hurt.from) {
    if (from === undefined) return state;
    stance.along(from, 15);
    for (let i = 0, there = 0; i < LOOK && there < TELLS; i++) {
        // away from it meanwhile: the turn takes about as long as it needs for the next blow
        const off = step(stance.body.memory, state, along(from + 180), { last: stance.keys });
        stance.hold(off ? off.keys : []);
        state = await stance.next();
        if (Math.abs(wrap(state.yaw - from)) < 10) there++;
    }
    const approach = approachOf(stance.body);
    approach.sawHurt(state);
    const blow = approach.unseenBlow();
    if (!blow) return state;
    const there = stance.body.memory.entities.filter(entity => entity.living && !entity.dying && Date.now() - entity.seen_at < HIDDEN_MS)
        .map(entity => ({ ...entity, away: distance(entity, state) }))
        .filter(entity => entity.away < REACHES && Math.abs(wrap(yawTo(state, entity) - blow.from)) < SIDE).sort((a, b) => a.away - b.away);
    // an enemy by its kind, before a friend who stands beside it
    const it = there.find(entity => isThreat(entity, entity.away)) ?? there[0];
    if (it) approach.guess(it.id);
    return state;
}

/**
 * Gets away from whatever attacks, running, and looks back once it is some way off.
 * @param {function(Object, number): boolean} [from] - whom to get away from, by entity and distance. Whatever attacks, when not given.
 * @param {Object} [options]
 * @param {number} [options.far] - how far away is enough.
 * @param {boolean} [options.till_hurt] - it ends with the first blow.
 * @returns {Promise<{away: boolean, cornered?: boolean, caught?: boolean, nearest: number}>} whether it got clear of them, and when not, whether
 *   there is no way out, or it was hit and gained no ground. nearest is where the nearest is that is known of.
 */
export async function getAway(ctx, from, { far = SAFE, states = 400, till_hurt = false } = {}) {
    const { memory } = ctx.body;
    const stance = new Stance(ctx);
    const start = await stance.next();
    let state = start, heading, hurts = state.hurt?.count, side_from = null, quiet = 0, looks = 0, last = null, blind = 0, hit_at = null, blows = 0;
    from ??= (entity, away) => attacks(entity, away, hurters(ctx.body, state));
    const others = () => memory.entities.filter(entity => entity.living && !entity.dying && Date.now() - entity.seen_at < RUN_FRESH_MS && from(entity, distance(entity, state)));
    const nearest = () => Math.min(Infinity, ...others().map(entity => distance(entity, state)));
    // with nobody known to run from, first a look at who hit it, or it might run right into that one
    const lookFirst = async () => {
        const blow = approachOf(ctx.body).unseenBlow(LATELY_MS);
        if (!blow || others().length) return;
        state = await lookAtBlow(stance, state, blow.from);
        if (!others().length) side_from = unseenAt(state, blow.from);
    };
    try {
        hurters(ctx.body, state);
        await lookFirst();
        for (let i = 0; i < states; i++) {
            if (state.hurt?.count !== hurts && !isAttack(state.hurt)) hurts = state.hurt?.count;
            if (state.hurt && state.hurt.count !== hurts) {
                hurts = state.hurt.count;
                quiet = 0;
                if (isBlow(state.hurt)) blows++;
                if (till_hurt || blows >= BLOWS || hit_at && distance(hit_at, state) < CAUGHT) {
                    await lookAtBlow(stance, state);
                    return { away: false, caught: true, nearest: nearest() };
                }
                if (isBlow(state.hurt)) hit_at = state;
                side_from = state.hurt.from === undefined || state.hurt.by !== undefined ? null : unseenAt(state, state.hurt.from); // by one not seen
                hurters(ctx.body, state);
                await lookFirst();
            }
            quiet++;
            const list = others();
            last = list[0] ?? last;
            if (side_from && (!list.length || quiet < 40)) list.push(side_from);
            const ran = distance(start, state);
            if ((!list.length || nearest() > far) && quiet > 40 && (ran > 8 || !list.length)) {
                // one that was seen some time ago may be right behind by now
                const sure = last && looks >= 2 && Date.now() - last.seen_at < SURE_MS;
                if (sure || !list.length && ran < 1) return { away: true, nearest: nearest() };
                looks++; // a look back, where they would come from
                stance.hold([]);
                await ctx.body.aimAlong(last ? yawTo(state, last) : heading === undefined ? yawTo(state, start) : heading + 180, 5);
                stance.forget();
                await settle(ctx, 25);
                for (let n = 0; n < 5; n++) state = await stance.next();
                if (nearest() > far * 0.7) return { away: true, nearest: nearest() };
                continue;
            }
            const out = wayOut(memory, state, list.length ? list : [start], heading);
            if (!out) { // nothing free is known: one look the other way
                if (++blind > BLIND) return { away: false, cornered: true, nearest: nearest() };
                stance.hold(inWater(memory, state).deep ? ['jump'] : []);
                if (blind === 1) stance.along(yawTo(list[0] ?? start, state), 25);
                state = await stance.next();
                continue;
            }
            blind = 0;
            heading = out.yaw;
            stance.along(out.yaw, Math.min(Math.max(state.pitch, 5), 25));
            const steps = step(memory, state, along(out.yaw), { last: stance.keys, look: Math.min(out.room, 1.6) });
            const keys = steps ? [...steps.keys] : [];
            if (steps?.jump) keys.push('jump');
            if (keys.includes('forward') && keys.length === 1 + !!steps?.jump && state.food > 6) keys.push('sprint');
            stance.hold(keys);
            state = await stance.next();
        }
        // it ran all the time: one that is not seen any more may be right behind it
        return { away: Number.isFinite(nearest()) && nearest() > far * 0.7 && quiet > 40, nearest: nearest() };
    } finally {
        if (ctx.body.has_control) await ctx.body.hold([]).catch(() => {});
    }
}

export const LEAST = { far: 10, states: 160 };

/** The least that keeps the player alive when something ended a fight: out of reach, and no further. In words. */
export async function backOut(ctx, from, { till_hurt } = {}) {
    const { away, cornered, caught, nearest } = await getAway(ctx, from, { ...LEAST, till_hurt });
    if (away) return 'You backed off.';
    if (cornered) return 'You tried to back off, but know no way out.';
    if (caught) return 'You tried to back off, but were hit on the way and did not get clear of it.';
    return `You ran, but one is still ${Number.isFinite(nearest) ? `${Math.round(nearest)} blocks away` : 'near'}.`;
}

/** Whom a target means, or every threat when there is none. */
function meant(ctx, target) {
    if (!target) return (entity, away) => attacks(entity, away, approachOf(ctx.body).hurters());
    if (target.entity_id !== undefined) return ({ id }) => id === target.entity_id;
    if (target.player) return ({ player }) => player?.toLowerCase() === target.player.toLowerCase();
    return (entity) => entity.type === target.entity_type && !spared(entity);
}

const knownOf = (body, state, from) => body.memory.entities.filter(entity => entity.living && !entity.dying && Date.now() - entity.seen_at < RUN_FRESH_MS)
    .map(entity => ({ ...entity, away: distance(entity, state) })).filter(entity => from(entity, entity.away)).sort((a, b) => a.away - b.away);

/** Task: turn round and run. Params: target, distance. */
export async function flee(ctx, { target, distance: far = SAFE }) {
    const from = meant(ctx, target);
    const start = await ctx.nextState();
    hurters(ctx.body, start);
    if (!knownOf(ctx.body, start, from).length && !(start.hurt?.count && start.hurt.from !== undefined)) return ctx.fail(`You have not seen anything to flee from in the last seconds, so you stayed. ${await situation(ctx)}`);
    const { away, cornered, caught, nearest } = await getAway(ctx, from, { far, states: 20 * 30 });
    const ran = Math.round(distance(start, await ctx.nextState()));
    if (away) ctx.log(`You ran ${ran} blocks and got away. ${await situation(ctx)}`);
    else ctx.fail(`You ran ${ran} blocks and did not get away${cornered ? ', because you know no way out from there' : caught ? ', because you were hit and gained no ground' : Number.isFinite(nearest) ? `: one is ${Math.round(nearest)} blocks behind` : ''}. ${await situation(ctx)}`);
}

/** Task: keep a distance with the eyes on it, for a while. Params: target, distance, seconds. */
export async function keepAway(ctx, { target, distance: far = 6, seconds = 10 }) {
    const { body } = ctx;
    const from = meant(ctx, target);
    const stance = new Stance(ctx);
    let state = await stance.next(), quiet = 0, nearest = Infinity;
    hurters(body, state);
    let hurts = state.hurt?.count;
    // hit from behind just now, it looks who is there, or it would stand until the next blow
    const blow = approachOf(body).unseenBlow(LATELY_MS);
    if (blow && !knownOf(body, state, from).length) state = await lookAtBlow(stance, state, blow.from);
    const wasHit = () => {
        if (state.hurt?.count === hurts) return false;
        hurts = state.hurt?.count;
        return isAttack(state.hurt);
    };
    // whoever asked has to choose anew, and there is little time for that. Meanwhile it is not to stand beside the enemy, if there is room to go
    const hit = async (look = true) => {
        let backed = '';
        const yaw = state.hurt.from;
        if (look && wayOut(body.memory, state, yaw === undefined ? knownOf(body, state, from) : [unseenAt(state, yaw)], undefined, ROOM)?.room >= ROOM - 0.5) {
            backed = `${await backOut(ctx, (entity, away) => from(entity, away) || attacks(entity, away, hurters(body, state)), { till_hurt: true })} `;
        } else if (look) {
            await lookAtBlow(stance, state);
        }
        await body.hold([]);
        ctx.fail(`You could not keep away: you were hit. ${backed}${await situation(ctx)}`);
    };
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) {
        if (wasHit()) return hit();
        const near = knownOf(body, state, from);
        const [foe] = near;
        if (foe) nearest = Math.min(nearest, foe.away);
        quiet = foe ? 0 : quiet + 1;
        if (quiet > 40) break; // it is out of view, or gone
        const wish = { x: 0, z: 0 };
        for (const { x, z, away } of near) {
            const weight = Math.max(far - away, 0) / (away || 1);
            wish.x += (state.x - x) * weight;
            wish.z += (state.z - z) * weight;
        }
        const pressed = !!foe && foe.away < far;
        const back = pressed && step(body.memory, state, wish, { last: stance.keys });
        if (pressed && !back) { // the ground behind is not known, or there is none
            stance.forget();
            const { cornered, caught } = await getAway(ctx, from, { far, states: 100, till_hurt: true });
            if (cornered) return ctx.fail(`You could not keep away: you know no way out from there. ${await situation(ctx)}`);
            state = await stance.next();
            if (caught) return hit(false);
            stance.forget();
        } else {
            // the mod does not turn to one that is out of view
            if (foe && Date.now() - foe.seen_at > HIDDEN_MS) stance.along(yawTo(state, foe), 10);
            else if (foe && foe.type !== 'enderman') stance.face(foe.id);
            stance.hold(back ? [...back.keys, ...back.jump ? ['jump'] : []] : inWater(body.memory, state).deep ? ['jump'] : []);
        }
        state = await stance.next();
    }
    if (wasHit()) return hit();
    await body.hold([]);
    if (!Number.isFinite(nearest)) return ctx.fail(`You have not seen anything to keep away from. ${await situation(ctx)}`);
    ctx.log(`You kept away${quiet > 40 ? ' until it was out of view' : ''}. The nearest came to ${Math.round(nearest)} blocks. ${await situation(ctx)}`);
}

/** Task: stand behind the shield, towards whatever attacks. Params: seconds, min_health. */
export async function raiseShield(ctx, { seconds = 5, min_health }) {
    const { body } = ctx;
    approachOf(body);
    const { items, selected } = await body.inventory();
    const kit = kitOf(items, selected);
    if (!kit.shield && !(kit.shield_at < 9)) return ctx.fail(kit.shield_at === undefined ? 'You have no shield.' : 'Your shield is in your backpack. Equip it first.');
    // the thing in the main hand is used first, and food would be eaten
    const slot = kit.shield ? kit.melee.slot : kit.shield_at;
    if (slot !== selected) await body.select(slot);
    const stance = new Stance(ctx);
    let state = await stance.next(), quiet = 0;
    const start = state;
    for (let i = 0; i < seconds * 20 && quiet < 40 && state.health > min_health; i++) {
        const threats = threatsTo(body, state);
        const foe = threats.find(entity => isShooter(entity) && entity.using) ?? threats[0];
        quiet = foe ? 0 : quiet + 1;
        if (foe) stance.face(foe.id);
        const up = inWater(body.memory, state).deep ? ['jump'] : [];
        stance.hold(!state.using && wouldUse(state, foe, kit.shield ? kit.melee.name : 'shield') ? up : [...up, 'use']);
        state = await stance.next();
    }
    await body.hold([]);
    const hits = (state.hurt?.count ?? 0) - (start.hurt?.count ?? 0);
    const text = `You held your shield up${hits ? ` and were hurt ${hits === 1 ? 'once' : `${hits} times`}` : ' and were not hurt'}. ${await situation(ctx)}`;
    if (state.health <= min_health) ctx.fail(`Your health was down to ${Math.round(state.health)}, so you stopped. ${text}`);
    else ctx.log(text);
}
