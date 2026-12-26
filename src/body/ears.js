// What was heard lately. The mod tells a name, a rough side and a rough distance, and never where it was or whether it was
// ahead or behind. A sound is no creature that was seen, so nothing of this goes into the memory of what was.

const KEPT = 10; // sounds of each kind
const WALKED = 5; // blocks, after which the side it came from means nothing any more
const STEP = 5; // degrees between the directions that are tried
const CLEAR = 20; // degrees that one way round has to be shorter by, to be worth choosing

const SKELETONS = ['skeleton', 'stray', 'bogged', 'parched', 'wither_skeleton', 'illusioner'];
const HORSES = ['horse', 'donkey', 'mule', 'skeleton_horse', 'zombie_horse'];
// the creatures with sounds of their own. Any other name is dropped: a server can add sounds, and what it writes goes nowhere
const CREATURES = new Set(['allay', 'armadillo', 'axolotl', 'bat', 'bee', 'blaze', 'bogged', 'breeze', 'camel', 'camel_husk', 'cat', 'chicken', 'cod',
    'copper_golem', 'cow', 'creaking', 'creeper', 'dolphin', 'donkey', 'drowned', 'elder_guardian', 'ender_dragon', 'enderman', 'endermite', 'evoker',
    'fox', 'frog', 'ghast', 'glow_squid', 'goat', 'guardian', 'happy_ghast', 'hoglin', 'horse', 'husk', 'illusioner', 'iron_golem', 'llama', 'magma_cube',
    'mooshroom', 'mule', 'nautilus', 'ocelot', 'panda', 'parched', 'parrot', 'phantom', 'pig', 'piglin', 'piglin_brute', 'pillager', 'polar_bear',
    'pufferfish', 'rabbit', 'ravager', 'salmon', 'sheep', 'shulker', 'silverfish', 'skeleton', 'skeleton_horse', 'slime', 'sniffer', 'snow_golem', 'spider',
    'squid', 'stray', 'strider', 'tadpole', 'tropical_fish', 'turtle', 'vex', 'villager', 'vindicator', 'wandering_trader', 'warden', 'witch', 'wither',
    'wither_skeleton', 'wolf', 'zoglin', 'zombie', 'zombie_horse', 'zombie_nautilus', 'zombie_villager', 'zombified_piglin']);
const CALLED = { ghastling: 'happy_ghast', puffer_fish: 'pufferfish' };
// one sound that several creatures make
const SHARED = [
    [/^zombie(_villager)?\.step$/, ['zombie', 'zombie_villager', 'zombified_piglin']],
    [/^(silverfish|endermite)\.step$/, ['silverfish', 'endermite']],
    [/^skeleton\.shoot$/, SKELETONS],
    [/^horse\.(step|gallop)/, HORSES],
    [/^cow\./, ['cow', 'mooshroom']],
    [/^spider\./, ['spider', 'cave_spider']],
    [/^llama\./, ['llama', 'trader_llama']],
];

/** The types of creature that may have made a sound. None for what is no creature, and for one that is dead now. */
export function creaturesOf(sound) {
    const [, kind, what] = /^entity\.([a-z_]+)\.([a-z_.]+)$/.exec(sound) ?? [];
    if (!kind || /^death/.test(what)) return [];
    const plain = kind.replace(/^baby_/, '').replace(/^(cow|pig|chicken|cat|wolf|copper_golem)_.*/, '$1');
    const name = CALLED[plain] ?? plain;
    if (!CREATURES.has(name)) return [];
    return SHARED.find(([test]) => test.test(`${name}.${what}`))?.[1] ?? [name];
}

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

export class Ears {
    /** @param {function(): number} [clock] - ms, which a test can run faster. */
    constructor(clock = Date.now) {
        this.clock = clock;
        this.heard = new Map(); // by type of creature, the last sounds, the newest last
        this.place = null;
    }

    /** The player is in this dimension of this world now. What was heard in another one is gone. */
    enter(world, dimension) {
        const place = JSON.stringify([world, dimension]);
        if (place === this.place) return;
        this.place = place;
        this.heard.clear();
    }

    /** Takes in what the mod heard: {sound, side, away, yaw}, with the state of the player then. */
    hear({ sound, side, away, yaw }, state) {
        if (!state) return;
        for (const type of creaturesOf(sound)) {
            if (!this.heard.has(type)) this.heard.set(type, []);
            const sounds = this.heard.get(type);
            sounds.push({ side, away, yaw, x: state.x, z: state.z, at: this.clock() });
            if (sounds.length > KEPT) sounds.shift();
        }
    }

    /**
     * The newest sound of a type of creature that a person here would go by, or null: one they had the time to react to,
     * have not forgotten, and did not walk away from.
     * @param {Object} person - as human_limits.json has it.
     * @returns {{side, away, yaw, x, z, at} | null} side is as seen along yaw from x, z. secondsSince gives how long ago at is.
     */
    last(type, state, person, random = Math.random) {
        const now = this.clock();
        const reaction = person.hear_reaction_ms + (random() * 2 - 1) * person.hear_reaction_varies_ms;
        const sound = this.heard.get(type)?.findLast(({ at }) => now - at >= reaction);
        if (!sound || now - sound.at > person.hear_remember_s * 1000 || Math.hypot(sound.x - state.x, sound.z - state.z) > WALKED) return null;
        return sound;
    }

    secondsSince(at) {
        return Math.round((this.clock() - at) / 1000);
    }
}

// where a sound can be, in degrees to the right of the heading then. Ahead and behind sound alike
const DIRECTIONS = { middle: [[-10, 10], [170, 190]], bit: [[10, 45], [135, 170]], aside: [[45, 135]] };

/**
 * The shorter way round to what was heard: 1 to the right, -1 to the left, 0 when that does not tell. What is on the
 * screen already is left out, since it would have been seen.
 */
export function wayToHeard({ side, yaw }, state) {
    const mirrored = side.endsWith('left') ? -1 : 1;
    const right = [], left = [];
    for (const [from, to] of side === 'middle' ? DIRECTIONS.middle : side.startsWith('bit') ? DIRECTIONS.bit : DIRECTIONS.aside) {
        for (let way = from; way <= to; way += STEP) {
            const off = wrap(yaw + mirrored * way - state.yaw);
            if (Math.abs(off) <= state.half_view) continue;
            right.push((off + 360) % 360 - state.half_view);
            left.push((360 - off) % 360 - state.half_view);
        }
    }
    if (!right.length) return 0;
    const mean = (list) => list.reduce((sum, degrees) => sum + degrees, 0) / list.length;
    const longer = mean(left) - mean(right);
    return Math.abs(longer) < CLEAR ? 0 : Math.sign(longer);
}

// what the middle of each class is
const BLOCKS = { near: 3, mid: 8, far: 13 };
const ASIDE = { middle: 0, bit: 27, aside: 90 };
const AT_MOST = { near: 5, mid: 11, far: 16 }; // blocks

/** Whether what was heard is surely nearer than a place so many blocks away. */
export const surelyNearer = ({ away }, blocks) => blocks > (AT_MOST[away] ?? Infinity);

/** How far away it was by ear, in blocks, and the places that would be: [{x, z}], one ahead and one behind. None when the ear cannot tell. */
export function placesOf({ side, away, yaw, x, z }) {
    const blocks = BLOCKS[away];
    if (!blocks) return { blocks: null, places: [] };
    const off = ASIDE[side === 'middle' ? 'middle' : side.startsWith('bit') ? 'bit' : 'aside'] * (side.endsWith('left') ? -1 : 1);
    const places = (Math.abs(off) === 90 ? [off] : [off, 180 - off]).map(way => {
        const angle = (yaw + way) * Math.PI / 180;
        return { x: x - Math.sin(angle) * blocks, z: z + Math.cos(angle) * blocks };
    });
    return { blocks, places };
}
