import { readFileSync } from 'fs';
import { hitsAt, isShooter, weaponOf } from './skills/foes.js';

// What each choice about creatures would cost and bring, for a model that has to choose. It calculates with what was seen and with nothing
// else, and gives null where it does not know: that is told as "not known". It never says which choice is the better one.
//
// The numbers of a fight come from the simulated player of the unit tests (tests/make_fight_facts.js), those of a blow in passing from runs in
// the real client. All of it is for normal difficulty and for flat, open ground.

const FIGHTS = JSON.parse(readFileSync(new URL('./fight_facts.json', import.meta.url), 'utf8'));

const SPRINTS = 5.6; // blocks a second
const WAIT_S = 1; // between two blows of one creature
const RED_S = 0.5; // for so long after a blow another does nothing
const BESIDE = 4; // blocks a curve keeps from where one stands, unless told otherwise
const CLEAR = 18; // blocks at which one is got clear of
const STEP_S = 0.05;
const LONGEST_S = 60;
const FOLLOWS = 35; // blocks from which a zombie comes after a player

// blocks a second, health a blow costs without armour, own health and armour points, what is in it for the player
const ZOMBIE = { fights_as: 'zombie', speed: 2.3, blow: 3, health: 20, armour: 2, gain: '5 xp, 0 to 2 rotten flesh' };
const KINDS = {
    zombie: ZOMBIE, husk: ZOMBIE, zombie_villager: ZOMBIE, drowned: ZOMBIE,
    spider: { fights_as: 'spider', speed: 3.9, blow: 2, health: 16, armour: 0, gain: '5 xp, 0 to 2 string' },
    skeleton: { speed: 2.7, health: 20, armour: 0, gain: '5 xp, 0 to 2 bones, 0 to 2 arrows' },
    creeper: { speed: 2.7, health: 20, armour: 0, gain: '5 xp, 0 to 2 gunpowder' },
};
const BABY = { ...ZOMBIE, fights_as: null, speed: 5.1, gain: '12 xp, 0 to 2 rotten flesh' };

const PIECES = { helmet: 0, chestplate: 1, leggings: 2, boots: 3 };
const ARMOUR = { leather: [1, 3, 2, 1], golden: [2, 5, 3, 1], chainmail: [2, 5, 4, 1], iron: [2, 6, 5, 2], diamond: [3, 8, 6, 3, 2], netherite: [3, 8, 6, 3, 3] };

/** {points, tough} of worn armour, or null when a piece of it is not known. */
export function armourOf(names = []) {
    let points = 0, tough = 0;
    for (const name of names) {
        const [, material, piece] = name.match(/^(\w+)_(helmet|chestplate|leggings|boots)$/) ?? [];
        if (!piece) continue; // a pumpkin, or wings
        const of_it = ARMOUR[material];
        if (!of_it) return null;
        points += of_it[PIECES[piece]];
        tough += of_it[4] ?? 0;
    }
    return { points, tough };
}

/** What is left of a blow, by the game's formula. */
export const through = (damage, { points, tough }) => damage * (1 - Math.min(20, Math.max(points / 5, points - 4 * damage / (tough + 8))) / 25);

const kindOf = ({ type, baby }) => baby ? /^(zombie|husk|drowned|zombie_villager)$/.test(type) ? BABY : null : KINDS[type] ?? null;

/** How fast a creature comes, in blocks a second, or undefined. */
export const speedOf = (entity) => kindOf(entity)?.speed;

/** Which weapon of the simulated fights one is like, or null. */
function fightsLike(name) {
    if (!weaponOf(name)) return 'hand';
    const { damage, speed } = weaponOf(name);
    if (name.endsWith('_sword')) return { 4: 'wooden_sword', 5: 'stone_sword', 6: 'iron_sword', 7: 'diamond_sword', 8: 'diamond_sword' }[damage] ?? null;
    return damage === 9 && speed <= 1 ? 'stone_axe' : null;
}

/** How many blows it takes to kill one with full health, or null. */
export function blowsFor(entity, weapon) {
    const kind = kindOf(entity), worn = armourOf(entity.wears);
    if (!kind || !worn) return null;
    const { damage } = weaponOf(weapon) ?? { damage: 1 };
    return Math.ceil(kind.health / through(damage, { points: kind.armour + worn.points, tough: worn.tough }) - 1e-9);
}

const range = (from, to, digits = 0) => {
    const [a, b] = [from, to].map(number => Number(number.toFixed(digits)));
    return a === b ? `~${a}` : `~${a} to ${b}`;
};
const lost = (from, to) => Math.round(to) <= 0 ? '~0' : `~${Math.round(from) ? -Math.round(from) : 0}${Math.round(from) === Math.round(to) ? '' : ` to ${-Math.round(to)}`}`;

function kill(creatures, { weapon, uses_left, armour }) {
    const [one] = creatures;
    if (!one) return { what: '', seconds: null, health: null }; // it was not seen
    const kind = kindOf(one);
    const what = blowsOf(creatures, weapon, uses_left);
    const same = kind?.fights_as && armour && creatures.every(other => kindOf(other) === kind);
    const fight = same ? FIGHTS[kind.fights_as]?.[fightsLike(weapon)]?.[creatures.length] : null;
    if (!fight || what.blows === null) return { what: what.text, seconds: null, health: null };
    // The simulated creatures have no armour, so the real ones take some blows more. Not measured by the blows of those fights: some of
    // them fall out of a jump, and count for more
    const bare = Math.ceil(kind.health / (weaponOf(fightsLike(weapon)) ?? { damage: 1 }).damage) * creatures.length;
    const longer = Math.max(1, what.blows / bare);
    const blow = through(kind.blow, armour), walk = Math.max(0, nearest(creatures) - 9) / SPRINTS;
    return {
        what: what.text,
        seconds: `${range(fight.seconds[0] * longer + walk, fight.seconds[2] * longer + walk)} s`,
        health: lost(fight.hits[0] * longer * blow, Math.max(fight.hits[2], 1) * longer * blow), // no fight is without risk
    };
}

/** How many blows it takes for all of them, and whether the weapon lasts as long. */
function blowsOf(creatures, weapon, uses_left) {
    const each = creatures.map(entity => blowsFor(entity, weapon));
    if (each.includes(null)) return { blows: null, text: 'blows not known' };
    const blows = each.reduce((sum, some) => sum + some, 0);
    const lasts = uses_left === undefined ? Infinity : Math.ceil(uses_left / (weapon.endsWith('_axe') ? 2 : 1)); // a blow wears an axe twice
    return { blows, text: `~${blows} blows${lasts < blows ? `, ${weapon.split('_').at(-1)} breaks after ${lasts} of them` : ''}` };
}

const nearest = (creatures) => Math.min(...creatures.map(({ away }) => away));

/**
 * Runs past creatures that come at the player, in small steps, and counts their blows.
 * @param {{ahead, aside, away, coming}[]} creatures - where they are, seen along the way.
 * @param {number} pace - of the player, in blocks a second.
 * @param {number} curve - blocks it keeps from where the nearest one was, to the side that is farther from it.
 * @returns {{hits: number[], later: number} | null} the health of each blow, and how much later it gets there. Null when one is not known.
 */
function pass(creatures, pace, curve, slower = 1) {
    const mobs = creatures.map(entity => ({ x: entity.aside, z: entity.ahead, kind: kindOf(entity), wait: 0, reach: hitsAt(entity), comes: entity.coming !== false }));
    if (mobs.some(({ kind }) => !kind?.blow)) return null;
    const first = mobs.toSorted((a, b) => Math.abs(a.z) - Math.abs(b.z))[0];
    const middle = first.z / (1 + first.kind.speed / pace), wide = Math.max(3, middle);
    const side = first.x > 0 ? -1 : 1;
    // out and back in a smooth curve, with its widest place where they would meet
    const at = (z) => curve && Math.abs(z - middle) < wide ? side * Math.max(0, curve - Math.abs(first.x)) * (1 + Math.cos((z - middle) / wide * Math.PI)) / 2 : 0;
    const end = Math.max(...mobs.map(({ z }) => z)) + 8;
    const hits = [];
    let z = 0, x = 0, seconds = 0, red = 0;
    while (z < end && seconds < LONGEST_S) {
        const slope = (at(z + 0.1) - at(z)) / 0.1;
        z += pace * STEP_S / Math.hypot(1, slope);
        x = at(z);
        seconds += STEP_S;
        red -= STEP_S;
        for (const mob of mobs) {
            const dx = x - mob.x, dz = z - mob.z, away = Math.hypot(dx, dz) || 1e-3;
            if (mob.comes) {
                mob.x += dx / away * Math.min(away, mob.kind.speed * slower * STEP_S);
                mob.z += dz / away * Math.min(away, mob.kind.speed * slower * STEP_S);
            }
            mob.wait -= STEP_S;
            if (away > mob.reach || mob.wait > 0) continue;
            mob.wait = WAIT_S;
            if (red <= 0) hits.push(mob.kind.blow);
            red = Math.max(red, RED_S);
        }
    }
    return { hits, later: seconds - end / pace };
}

/** The same for one that stays where it is, until it goes on. */
function stands(creatures, armour) {
    if (!creatures.length || creatures.some(entity => !kindOf(entity)?.blow || entity.coming === undefined)) return null;
    const coming = creatures.filter(entity => entity.coming);
    if (!coming.length) return { seconds: '0 s', health: '~0 as long as none comes nearer' };
    const comes = Math.min(...coming.map(entity => Math.max(0, entity.away - hitsAt(entity)) / kindOf(entity).speed));
    const each = Math.max(...coming.map(entity => through(kindOf(entity).blow, armour)));
    return { seconds: '0 s', health: `~-${Math.round(each * Math.min(coming.length, 2))} a second, from ~${Math.round(comes)} s from now on` };
}

function passing(creatures, { armour, pace }, curve) {
    if (!armour || !creatures.length || creatures.some(({ coming }) => coming === undefined)) return null;
    const ways = [1, 0.7].map(slower => pass(creatures, pace, curve, slower));
    if (ways.includes(null)) return null;
    const costs = ways.map(({ hits }) => hits.reduce((sum, blow) => sum + through(blow, armour), 0));
    return { seconds: curve ? `${range(0, ways[0].later, 1)} s` : '0 s', health: lost(Math.min(...costs), Math.max(...costs)) };
}

/** What becomes of those that are left alive. */
function follows(creatures, { pace, to_go, moving }) {
    const kinds = creatures.map(kindOf);
    if (!kinds.length || kinds.includes(null)) return null;
    const coming = creatures.filter(({ coming: comes }) => comes !== false);
    if (!coming.length) return 'nothing follows as long as none has noticed you';
    const it = coming.length > 1 ? 'they follow' : 'it follows';
    if (!moving || !to_go) return it;
    const speed = Math.max(...coming.map(entity => kindOf(entity).speed));
    if (speed >= pace) return `${it}, as quick as you`;
    const behind = to_go * (1 - speed / pace);
    return behind > FOLLOWS ? 'out of its sight when you get there' : `${it}, there ~${Math.round(behind / speed)} s after you`;
}

// 39 runs of a sprint past one grown husk that came at the player, with an iron sword and no armour: no blow back in 23, one in 14, more in 2
const IN_PASSING = { health: 'mostly 0, in 16 of 39 test runs ~-3', seconds: '~0 to 0.5 s' };

function hitOnce(creatures, scene) {
    const [one] = creatures;
    if (!one) return { what: '', seconds: null, health: null, after: null, gain: null };
    const blows = blowsFor(one, scene.weapon), health = kindOf(one)?.health;
    const what = blows === null ? 'blow not known' : `takes ~${Math.round(health / blows)} of its ${health} health`;
    const tried = creatures.length === 1 && kindOf(one) === ZOMBIE && one.coming && scene.moving && armourOf(scene.wears)?.points === 0;
    return { what, seconds: tried ? IN_PASSING.seconds : null, health: tried ? IN_PASSING.health : null, after: follows(creatures, scene), gain: 'none' };
}

/**
 * What the choices would cost and bring.
 * @param {Object[]} creatures - those it is about, as entities with away, ahead and aside (blocks, seen along the way), and coming (true, false, or
 *   undefined for not known).
 * @param {Object} scene
 * @param {string} [scene.weapon] - what it would fight with. None for the bare hand.
 * @param {number} [scene.uses_left] - of the weapon.
 * @param {string[]} scene.wears - by the player.
 * @param {boolean} scene.moving - whether the player is on its way somewhere.
 * @param {number} [scene.pace] - how fast, in blocks a second.
 * @param {number} [scene.to_go] - blocks.
 * @param {number} [scene.beside] - how far from them the way round leads.
 * @returns {Object<string, {what: string, seconds: string | null, health: string | null, after: string | null, gain: string | null}>} by choice.
 *   null where it is not known.
 */
export function estimate(creatures, { wears = [], pace = SPRINTS, beside = BESIDE, ...rest }) {
    const armour = armourOf(wears), scene = { ...rest, wears, pace: Math.max(pace, 1), armour };
    const kinds = creatures.map(kindOf), archers = creatures.some(isShooter), hissing = creatures.some(({ type }) => type === 'creeper');
    const past = scene.moving ? passing(creatures, scene, 0) : armour && stands(creatures, armour);
    const round = scene.moving ? passing(creatures, scene, beside) : null;
    const quicker = kinds.some(kind => !kind || kind.speed >= SPRINTS);
    const after = follows(creatures, scene);
    const gains = [...new Set(kinds.map(kind => kind?.gain ?? null))];
    return {
        kill: { ...kill(creatures, scene), after: 'nothing follows', gain: gains.length === 1 ? gains[0] && `${gains[0]}${creatures.length > 1 ? ' each' : ''}` : null },
        away: { what: `${CLEAR} blocks clear`, seconds: 'job not done', health: archers || quicker || !kinds.length ? null : hissing ? '~0 unless it hisses' : '~0', after: 'you plan anew', gain: 'none' },
        ignore: { what: '', seconds: past?.seconds ?? null, health: past?.health ?? null, after, gain: 'none' },
        round: { what: `${beside} blocks beside ${creatures.length > 1 ? 'them' : 'it'}`, seconds: round?.seconds ?? null, health: round?.health ?? null, after, gain: 'none' },
        hit: hitOnce(creatures, scene),
    };
}
