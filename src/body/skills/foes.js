import { REACTION_TICKS } from '../human.js';
import { HOTBAR } from './hands.js';

// Whom one fights, and with what. Judged by what a look at a creature tells, see Looks.java.

// enemies by the game's word that leave a player alone until something is done to them
const NEUTRAL = new Set(['enderman', 'zombified_piglin', 'spider', 'cave_spider', 'piglin']);
const SHOOTS = /^(skeleton|stray|bogged|parched|pillager|witch|blaze|ghast|breeze|shulker|illusioner)$/;
const NOTICED_AT = 5; // blocks at which a spider that comes near is taken for one that attacks

/** Why a creature is left alone unless exactly this one was asked for, or null. */
export function spared(entity) {
    if (entity.player !== undefined) return 'is a player';
    if (entity.name_tag !== undefined) return 'has a name';
    if (entity.tame) return 'is a pet';
    if (entity.leashed) return 'is on a lead';
    return null;
}

export const isShooter = (entity) => SHOOTS.test(entity.type) && !(entity.holds && /skeleton|stray|bogged|parched|pillager/.test(entity.type) && !/bow$/.test(entity.holds));

/** Whether a creature attacks the player, as far as one can tell. hurt_by is the id of who did so last. */
export function isThreat(entity, away, hurt_by) {
    if (entity.dying || entity.player !== undefined) return false;
    if (entity.id === hurt_by) return !!entity.enemy;
    if (!entity.enemy || spared(entity)) return false;
    if (!NEUTRAL.has(entity.type)) return true;
    return !!entity.angry || entity.type.endsWith('spider') && away < NOTICED_AT;
}

const FUSE = 30; // ticks
/** Whether a creeper is about to blow up, and has been for as long as it takes to see that. */
export const isLit = ({ swelling }) => swelling * FUSE >= REACTION_TICKS;

// what the right button opens, strips, rings or turns
const REACTS = /chest|barrel|shulker|furnace|smoker|table|anvil|door|gate|button|lever|bed$|sign|cake|bell|jukebox|note_block|repeater|comparator|hopper|dispenser|dropper|pot$|beacon|lectern|candle|frame|log$|wood$|stem$|hyphae$|copper/;
/** Whether the button that puts the shield up or draws the bow would do something to what is under the crosshair. */
export const wouldUse = ({ target }, foe, held) => !!target && (target.block ? REACTS.test(target.name) || /axe$/.test(held ?? '') : target.entity !== foe?.id);

/** The ids of what a blow at one creature must not reach: all that lives and is no threat. */
export function toSpare(entities, id, threats) {
    const fair = new Set([id, ...threats.map(threat => threat.id)]);
    return entities.filter(entity => entity.living && !fair.has(entity.id)).map(entity => entity.id);
}

/**
 * The orders for body.aimAtCreature that hit this one: the mod then clicks by itself, in the tick in which that hits and nothing to spare is
 * near. It needs neither the feet nor a wait, so it can also be asked for beside a walk, in every state.
 * @param {Object} foe - an entity with away, how far it is over the ground.
 * @param {Object[]} entities - all that are there.
 * @param {Object[]} threats - those of them that may be hit as well.
 */
export const blowAt = (foe, state, entities, threats, strike = true) =>
    // the click waits for the crosshair in any case
    ({ strike: strike && foe.away < reachTo(foe, state) + 1.5, spare: toSpare(entities, foe.id, threats) });

/** How far from its middle a creature hits, on level ground: its own width, the reach the game gives it, and the player's half. */
export const hitsAt = (entity) => (entity.width ?? 0.6) / 2 + 0.83 + 0.3;

/** How far from the player's middle to that of a creature a blow reaches. */
export function reachTo(entity, state) {
    const bottom = entity.y, top = entity.y + entity.height;
    const up = state.eye < bottom ? bottom - state.eye : state.eye > top ? state.eye - top : 0;
    return up >= 2.8 ? 0 : Math.sqrt(2.85 ** 2 - up ** 2) + (entity.width ?? 0.6) / 2;
}

// ---- weapons ----

const SWORD = { wooden: 4, golden: 4, stone: 5, copper: 5, iron: 6, diamond: 7, netherite: 8 };
const AXE = { wooden: [7, 0.8], golden: [7, 1], stone: [9, 0.8], copper: [9, 0.8], iron: [9, 0.9], diamond: [9, 1], netherite: [10, 1] };
const FIST = { damage: 1, speed: 4 };

/** {damage, speed}: of a blow, and how many a second. */
export function weaponOf(name) {
    const [, material, kind] = name?.match(/^(\w+?)_(sword|axe)$/) ?? [];
    if (kind === 'sword' && SWORD[material]) return { damage: SWORD[material], speed: 1.6 };
    if (kind === 'axe' && AXE[material]) return { damage: AXE[material][0], speed: AXE[material][1] };
    if (name === 'trident') return { damage: 9, speed: 1.1 };
    if (name === 'mace') return { damage: 6, speed: 0.6 };
    return null;
}

const perSecond = (name) => { const { damage, speed } = weaponOf(name) ?? FIST; return damage * Math.min(speed, 2); };

/**
 * What there is to fight with: {melee: {slot, name, ticks}, better, bow: {slot, name, loaded}, shield, shield_at, spares}.
 * @param {Object[]} items - as body.inventory() has them. melee.name is undefined for a bare hand. better is the name of a better weapon that
 *   is not in the hotbar, shield whether one is in the off hand, and shield_at the slot of one that is elsewhere.
 */
export function kitOf(items, selected) {
    const hotbar = items.filter(({ slot }) => slot < HOTBAR);
    const best = (list) => list.filter(({ name }) => weaponOf(name)).sort((a, b) => perSecond(b.name) - perSecond(a.name) || a.slot - b.slot)[0];
    let melee = best(hotbar);
    if (!melee) {
        // rather an empty hand than one that opens, places or eats something. A thing in hand hits as hard as the fist
        const empty = [selected, ...Array(HOTBAR).keys()].find(slot => !hotbar.some(item => item.slot === slot));
        melee = empty !== undefined ? { slot: empty } : hotbar.find(({ block, food, name }) => !block && !food && !/bow$|bucket|egg|pearl|snowball|potion|rod$/.test(name)) ?? { slot: selected };
    }
    const other = best(items.filter(({ slot }) => slot >= HOTBAR && slot < 36));
    const arrows = items.some(({ name }) => /^(arrow|spectral_arrow|tipped_arrow)$/.test(name));
    const bow = hotbar.filter(({ name, loaded }) => loaded || arrows && /^(bow|crossbow)$/.test(name)).sort((a, b) => !!b.loaded - !!a.loaded || (a.name === 'bow' ? -1 : 1))[0];
    return {
        melee: { slot: melee.slot, name: melee.name, ticks: 20 / (weaponOf(melee.name) ?? FIST).speed },
        better: other && perSecond(other.name) > perSecond(melee.name) ? other.name : null,
        bow: bow ? { slot: bow.slot, name: bow.name, loaded: !!bow.loaded } : null,
        shield: items.some(({ slot, name }) => slot === 40 && name === 'shield'),
        shield_at: items.find(({ slot, name }) => slot < 36 && name === 'shield')?.slot,
    };
}
