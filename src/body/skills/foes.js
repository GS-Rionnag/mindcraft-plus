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
    // that it has a name is known from afar, so that it is not hit. The one who asks is told of it only when the game shows it
    if (entity.name_tag !== undefined) return `is named "${entity.name_tag}"`;
    if (entity.named) return 'is one to leave alone';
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

// what is no enemy by the game's word, and shows when it is after somebody. A golem does so too, but mostly it is after an enemy
const BITES = new Set(['wolf', 'bee', 'polar_bear', 'panda', 'dolphin', 'llama', 'trader_llama', 'goat']);
/**
 * Whether to tell of a creature as one that attacks, and to get away from it. That is more than may be hit: also a player, a wolf or a golem.
 * @param {Set<number>} hurt_by - the ids of those who hurt the player lately.
 */
export const attacks = (entity, away, hurt_by) => !entity.dying && (hurt_by.has(entity.id) || isThreat(entity, away) || !!entity.angry && BITES.has(entity.type) && !spared(entity));

const BLOWS = new Set(['mob', 'player', 'sting']);
/** Whether it was hurt by one within reach, by the game's name for it, and not by an arrow or a fall. */
export const isBlow = ({ kind }) => BLOWS.has(kind);

const FUSE = 30; // ticks
/** Whether a creeper is about to blow up, and has been for as long as it takes to see that. */
export const isLit = ({ swelling }) => swelling * FUSE >= REACTION_TICKS;

// what the right button opens, strips, rings or turns
const REACTS = /chest|barrel|shulker|furnace|smoker|table|anvil|door|gate|button|lever|bed$|sign|cake|bell|jukebox|note_block|repeater|comparator|hopper|dispenser|dropper|pot$|beacon|lectern|candle|frame|log$|wood$|stem$|hyphae$|copper/;
/** Whether the button that puts the shield up or draws the bow would do something to what is under the crosshair. */
export const wouldUse = ({ target }, foe, held) => !!target && (target.block ? REACTS.test(target.name) || /axe$/.test(held ?? '') : target.entity !== foe?.id);

/** The ids of what a blow at one creature must not reach: all that lives and is neither a threat nor asked for. */
export function toSpare(entities, id, fair_game) {
    const fair = new Set([id, ...fair_game.map(entity => entity.id)]);
    return entities.filter(entity => entity.living && !fair.has(entity.id)).map(entity => entity.id);
}

/**
 * The orders for body.aimAtCreature that hit this one: the mod then clicks by itself, in the tick in which that hits and nothing to spare is
 * near. It needs neither the feet nor a wait, so it can also be asked for beside a walk, in every state.
 * @param {Object} foe - an entity with away, how far it is over the ground.
 * @param {Object[]} entities - all that are there.
 * @param {Object[]} fair - those of them that may be hit as well.
 */
export const blowAt = (foe, state, entities, fair, strike = true) =>
    // the click waits for the crosshair in any case
    ({ strike: strike && foe.away < reachTo(foe, state) + 1.5, spare: toSpare(entities, foe.id, fair), fair: [...new Set(fair.map(({ id }) => id))].sort((a, b) => a - b) });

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

// what the game's list of monsters says, which players know
const HEALTH = {
    zombie: 20, husk: 20, drowned: 20, zombie_villager: 20, zombified_piglin: 20, skeleton: 20, stray: 20, bogged: 16, parched: 16, wither_skeleton: 20, creeper: 20,
    spider: 16, cave_spider: 12, silverfish: 8, endermite: 8, enderman: 40, witch: 26, pillager: 24, vindicator: 24, evoker: 24, ravager: 100, blaze: 20, piglin: 16,
    piglin_brute: 50, hoglin: 40, zoglin: 40, phantom: 20, guardian: 30, vex: 14, breeze: 30, iron_golem: 100, warden: 500,
};
const HIDE = { zombie: 2, husk: 2, drowned: 2, zombie_villager: 2, zombified_piglin: 2 }; // armour they have without wearing any
const UNDEAD = /zomb|husk|drowned|skeleton|stray|bogged|parched|phantom|zoglin|^wither/;
const ARTHROPOD = /spider|silverfish|endermite|^bee$/;
const ARMOUR = { leather: [1, 3, 2, 1], golden: [2, 5, 3, 1], chainmail: [2, 5, 4, 1], copper: [2, 4, 3, 1], iron: [2, 6, 5, 2], diamond: [3, 8, 6, 3], netherite: [3, 8, 6, 3] };
const PARTS = ['helmet', 'chestplate', 'leggings', 'boots'];
const HURT = 10; // ticks after a blow in which another does nothing

/** What the enchantments of a weapon add to a blow at a kind of creature. Without a kind, what they add at any. */
function added({ sharpness = 0, smite = 0, bane_of_arthropods = 0 } = {}, type = '') {
    return (sharpness ? 0.5 * sharpness + 0.5 : 0) + (UNDEAD.test(type) ? 2.5 * smite : 0) + (ARTHROPOD.test(type) ? 2.5 * bane_of_arthropods : 0);
}

/** What a full blow does to a creature, with the armour it is seen to wear. */
function blowOf(item, foe, critical = false) {
    const { type, wears = [] } = foe ?? {};
    const damage = (weaponOf(item?.name) ?? FIST).damage * (critical ? 1.5 : 1) + added(item?.enchants, type);
    const armour = (HIDE[type] ?? 0) + wears.reduce((sum, name) => {
        const [, material, part] = name.match(/^(\w+?)_(\w+)$/) ?? [];
        return sum + (name === 'turtle_helmet' ? 2 : ARMOUR[material]?.[PARTS.indexOf(part)] ?? 0);
    }, 0);
    return damage * (1 - Math.min(20, Math.max(armour / 5, armour - damage / 2)) / 25);
}

/** {plain, critical}: how many blows kill a creature that is unhurt, or null when that is not known. */
export function blowsFor(item, entity) {
    const health = HEALTH[entity.type];
    if (!health) return null;
    const blows = (critical) => Math.ceil(health / blowOf(item, entity, critical) - 1e-6);
    return { plain: blows(false), critical: blows(true) };
}

/** How good a weapon is: the damage a second, at one kind of creature if that is known. */
const perSecond = (item, foe) => blowOf(item, foe) * 20 / Math.max(HURT, 20 / (weaponOf(item?.name) ?? FIST).speed);

/**
 * What there is to fight with: {melee: {slot, name, ticks}, better, bow: {slot, name, loaded}, shield, shield_at}.
 * @param {Object} [foe] - whom it is for. Enchantments and armour can make another weapon the best.
 * @param {Object[]} items - as body.inventory() has them. melee.name is undefined for a bare hand. better is the name of a better weapon that
 *   is not in the hotbar, shield whether one is in the off hand, and shield_at the slot of one that is elsewhere.
 */
export function kitOf(items, selected, foe) {
    const hotbar = items.filter(({ slot }) => slot < HOTBAR);
    const shield = items.some(({ slot, name }) => slot === 40 && name === 'shield');
    // the button that raises the shield would draw a trident in the other hand, and throw it
    const best = (list) => list.filter(({ name }) => weaponOf(name) && !(shield && name === 'trident')).sort((a, b) => perSecond(b, foe) - perSecond(a, foe) || a.slot - b.slot)[0];
    // rather an empty hand than one that opens, places, eats or throws something. A thing in hand hits as hard as the fist
    const empty = [selected, ...Array(HOTBAR).keys()].find(slot => !hotbar.some(item => item.slot === slot));
    const plain = empty !== undefined ? { slot: empty } : hotbar.find(({ block, food, name }) => !block && !food && !/bow$|bucket|egg|pearl|snowball|potion|rod$|trident|_sword$/.test(name)) ?? { slot: selected };
    const melee = best(hotbar) ?? plain;
    const other = best(items.filter(({ slot }) => slot >= HOTBAR && slot < 36));
    const arrows = items.some(({ name }) => /^(arrow|spectral_arrow|tipped_arrow)$/.test(name));
    const bow = hotbar.filter(({ name, loaded }) => loaded || arrows && /^(bow|crossbow)$/.test(name)).sort((a, b) => !!b.loaded - !!a.loaded || (a.name === 'bow' ? -1 : 1))[0];
    return {
        melee: { slot: melee.slot, name: melee.name, enchants: melee.enchants, ticks: 20 / (weaponOf(melee.name) ?? FIST).speed },
        better: other && perSecond(other, foe) > perSecond(melee, foe) ? other.name : null,
        bow: bow ? { slot: bow.slot, name: bow.name, loaded: !!bow.loaded } : null,
        shield,
        shield_at: items.find(({ slot, name }) => slot < 36 && name === 'shield')?.slot,
    };
}
