import { approachOf, situation, threatsTo } from './danger.js';
import { isShooter, isThreat, kitOf, spared, wouldUse } from './foes.js';
import { along, step, wayOut } from './footwork.js';
import { distance, settle, yawTo } from './look.js';
import { Stance } from './stance.js';

// Keeping out of a fight: away from it, or behind a shield. When to do which is for the model to say.

const RUN_FRESH_MS = 6000; // where one who chases was seen counts for so long
const SAFE = 18; // blocks
const BLIND = 20; // states for a look the other way

/**
 * Gets away from whatever attacks, running, and looks back once it is some way off.
 * @param {function(Object, number): boolean} from - whom to get away from, by entity and distance.
 * @returns {Promise<{away: boolean, cornered?: boolean, nearest: number}>} whether it got clear of them, and whether it was because there is no way out. nearest is where the nearest is that is known of.
 */
export async function getAway(ctx, from = (entity, away) => isThreat(entity, away), { far = SAFE, states = 400 } = {}) {
    const { memory } = ctx.body;
    const stance = new Stance(ctx);
    const start = await stance.next();
    let state = start, heading, hurts = state.hurt?.count, side_from = null, quiet = 0, looks = 0, blind = 0;
    const others = () => memory.entities.filter(entity => entity.living && Date.now() - entity.seen_at < RUN_FRESH_MS && from(entity, distance(entity, state)));
    const nearest = () => Math.min(Infinity, ...others().map(entity => distance(entity, state)));
    try {
        for (let i = 0; i < states; i++) {
            if (state.hurt && state.hurt.count !== hurts) {
                hurts = state.hurt.count;
                quiet = 0;
                if (state.hurt.from !== undefined) { // from behind, by one not seen
                    const way = along(state.hurt.from);
                    side_from = { x: state.x + way.x * 3, z: state.z + way.z * 3 };
                }
            }
            quiet++;
            const list = others();
            if (!list.length && side_from) list.push(side_from);
            const ran = distance(start, state);
            if ((!list.length || nearest() > far) && quiet > 40 && (ran > 8 || !list.length)) {
                if (looks >= 2 || !list.length && ran < 1) return { away: true, nearest: nearest() };
                looks++; // a look back, where they would come from
                stance.hold([]);
                const back = list[0] ?? start;
                await ctx.body.aimAlong(yawTo(state, back), 5);
                stance.forget();
                await settle(ctx, 25);
                for (let n = 0; n < 5; n++) state = await stance.next();
                if (nearest() > far * 0.7) return { away: true, nearest: nearest() };
                continue;
            }
            const out = wayOut(memory, state, list.length ? list : [start], heading);
            if (!out) { // nothing free is known: one look the other way
                if (++blind > BLIND) return { away: false, cornered: true, nearest: nearest() };
                stance.hold([]);
                if (blind === 1) stance.along(yawTo(list[0] ?? start, state), 25);
                state = await stance.next();
                continue;
            }
            blind = 0;
            heading = out.yaw;
            stance.along(out.yaw, Math.min(Math.max(state.pitch, 5), 25));
            const steps = step(memory, state, along(out.yaw), { last: stance.keys, look: Math.min(out.room, 1.6) });
            const keys = steps ? [...steps.keys] : [];
            if (steps?.jump || state.in_water) keys.push('jump');
            if (keys.includes('forward') && keys.length === 1 + !!steps?.jump && state.food > 6) keys.push('sprint');
            stance.hold(keys);
            state = await stance.next();
        }
        return { away: nearest() > far * 0.7, nearest: nearest() };
    } finally {
        if (ctx.body.has_control) await ctx.body.hold([]).catch(() => {});
    }
}

export const LEAST = { far: 10, states: 160 };

/** The least that keeps the player alive when something ended a fight: out of reach, and no further. In words. */
export async function backOut(ctx, from) {
    const { away, cornered, nearest } = await getAway(ctx, from, LEAST);
    if (away) return 'You backed off.';
    if (cornered) return 'You tried to back off, but know no way out.';
    return `You ran, but one is still ${Number.isFinite(nearest) ? `${Math.round(nearest)} blocks away` : 'near'}.`;
}

/** Whom a target means, or every threat when there is none. */
function meant(target) {
    if (!target) return (entity, away) => isThreat(entity, away);
    if (target.entity_id !== undefined) return ({ id }) => id === target.entity_id;
    if (target.player) return ({ player }) => player?.toLowerCase() === target.player.toLowerCase();
    return (entity) => entity.type === target.entity_type && !spared(entity);
}

const known = (body, state, from) => body.memory.entities.filter(entity => entity.living && !entity.dying && Date.now() - entity.seen_at < RUN_FRESH_MS)
    .map(entity => ({ ...entity, away: distance(entity, state) })).filter(entity => from(entity, entity.away)).sort((a, b) => a.away - b.away);

/** Task: turn round and run. Params: target, distance. */
export async function flee(ctx, { target, distance: far = SAFE }) {
    approachOf(ctx.body);
    const from = meant(target);
    const start = await ctx.nextState();
    if (!known(ctx.body, start, from).length && !(start.hurt?.count && start.hurt.from !== undefined)) return ctx.fail(`You have not seen anything to flee from in the last seconds, so you stayed. ${await situation(ctx)}`);
    const { away, cornered, nearest } = await getAway(ctx, from, { far, states: 20 * 30 });
    const ran = Math.round(distance(start, await ctx.nextState()));
    if (away) ctx.log(`You ran ${ran} blocks and got away. ${await situation(ctx)}`);
    else ctx.fail(`You ran ${ran} blocks and did not get away${cornered ? ', because you know no way out from there' : Number.isFinite(nearest) ? `: one is ${Math.round(nearest)} blocks behind` : ''}. ${await situation(ctx)}`);
}

/** Task: keep a distance with the eyes on it, for a while. Params: target, distance, seconds. */
export async function keepAway(ctx, { target, distance: far = 6, seconds = 10 }) {
    const { body } = ctx;
    approachOf(body);
    const from = meant(target);
    const stance = new Stance(ctx);
    let state = await stance.next(), quiet = 0, nearest = Infinity;
    const { health } = state;
    for (let i = 0; i < seconds * 20; i++) {
        const near = known(body, state, from);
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
            const { cornered } = await getAway(ctx, from, { far, states: 100 });
            if (cornered) return ctx.fail(`You could not keep away: you know no way out from there. ${await situation(ctx)}`);
            stance.forget();
        } else {
            if (foe && foe.type !== 'enderman') stance.face(foe.id);
            stance.hold(back ? [...back.keys, ...back.jump ? ['jump'] : []] : []);
        }
        state = await stance.next();
    }
    await body.hold([]);
    if (!Number.isFinite(nearest)) return ctx.fail(`You have not seen anything to keep away from. ${await situation(ctx)}`);
    ctx.log(`You kept away${quiet > 40 ? ' until it was out of view' : ''}. The nearest came to ${Math.round(nearest)} blocks${state.health < health ? `, and you were hurt: ${Math.round(health)} health before` : ''}. ${await situation(ctx)}`);
}

/** Task: stand behind the shield, towards whatever attacks. Params: seconds, min_health. */
export async function raiseShield(ctx, { seconds = 5, min_health = 4 }) {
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
        const threats = threatsTo(body, state, { hurt_by: state.hurt?.by });
        const foe = threats.find(entity => isShooter(entity) && entity.using) ?? threats[0];
        quiet = foe ? 0 : quiet + 1;
        if (foe) stance.face(foe.id);
        stance.hold(!state.using && wouldUse(state, foe, kit.shield ? kit.melee.name : 'shield') ? [] : ['use']);
        state = await stance.next();
    }
    await body.hold([]);
    const hits = (state.hurt?.count ?? 0) - (start.hurt?.count ?? 0);
    const text = `You held your shield up${hits ? ` and were hurt ${hits === 1 ? 'once' : `${hits} times`}` : ' and were not hurt'}. ${await situation(ctx)}`;
    if (state.health <= min_health) ctx.fail(`Your health was down to ${Math.round(state.health)}, so you stopped. ${text}`);
    else ctx.log(text);
}
