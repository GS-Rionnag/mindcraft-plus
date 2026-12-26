import { isOpaque } from './ground.js';
import { flatDistance, settle } from './look.js';
import { lookAround } from './look_around.js';
import { HOTBAR, aim, placeText, plain, sameBlock, selectSlot } from './hands.js';
import { turnTo } from './mine.js';
import { meant } from './names.js';

// Clicking these with something in hand opens or changes them, and does not place or eat
const REACTS = new RegExp('chest|barrel|shulker|furnace|smoker|crafting|table|anvil|grindstone|stonecutter|loom|beacon|brewing|enchant|' +
    'hopper|dispenser|dropper|crafter|door|gate|button|lever|bed$|sign|cake|bell|jukebox|note_block|repeater|comparator|daylight|lectern|' +
    'respawn_anchor|command_block|structure_block|jigsaw|pot$|campfire|composter|cauldron|berry_bush|cave_vines|beehive|bee_nest|bookshelf|shelf$|dragon_egg|candle|redstone_wire|frame|spawner|vault');
const SOIL = new RegExp('^(grass_block|dirt|coarse_dirt|rooted_dirt|podzol|mycelium|(pale_)?moss_block|mud|muddy_mangrove_roots|farmland|' +
    '(short|tall)_(dry_)?grass|(large_)?fern|(dead_)?bush|leaf_litter|snow)$'); // for sweet berries. The plants make way for them
const EATING = 90; // states. The slowest food takes 32 ticks

/** The slot of the hotbar with an item, or why there is none. fits tells which items can be meant. */
async function inHotbar(ctx, wanted, fits, what) {
    const { items } = await ctx.body.inventory();
    ctx.check();
    const name = plain(wanted);
    const alike = meant(name);
    const named = [item => item.name === name, item => alike(item.name)].map(test => items.filter(test)).find(found => found.length) ?? [];
    if (!named.length) return { problem: `You have no ${wanted}.` };
    const usable = named.filter(fits);
    if (!usable.length) return { problem: `${named[0].name} is nothing you can ${what}.` };
    const here = usable.filter(({ slot }) => slot < HOTBAR);
    const item = here.find(({ plain: ordinary }) => ordinary) ?? here[0]; // one with a name is kept while there is another
    if (!item) return { problem: `The ${usable[0].name} is in your inventory and not in your hotbar. Take it in hand with equip first.` };
    return { item };
}

const countOf = async (ctx, name) => {
    const { items } = await ctx.body.inventory();
    ctx.check();
    return items.filter(item => item.name === name).reduce((sum, { count }) => sum + count, 0);
};

// They poison, make hungry, send one somewhere, or nobody can tell what they do
const HARMS = new Set(['rotten_flesh', 'spider_eye', 'poisonous_potato', 'pufferfish', 'chicken', 'suspicious_stew', 'chorus_fruit']);
const DRINKS = /potion$|^(ominous_bottle|milk_bucket)$/;
const PRECIOUS = new Set(['golden_apple', 'enchanted_golden_apple', 'golden_carrot']);

/** What to eat when no food is named: {name}, or {problem}. hunger is how much of the bar is empty. */
export function pickFood(items, hunger) {
    // a mod from before it told nutrition says only what can be eaten or drunk
    const told = items.some(({ nutrition }) => nutrition !== undefined);
    const foods = told ? items.filter(({ nutrition }) => nutrition > 0) : items.filter(({ food, name }) => food && !DRINKS.test(name)).map(item => ({ ...item, nutrition: 1 }));
    const good = foods.filter(({ name }) => !HARMS.has(name));
    const at_hand = good.filter(({ slot }) => slot < HOTBAR);
    const only_precious = at_hand.length > 0 && at_hand.every(({ name }) => PRECIOUS.has(name));
    const elsewhere = good.find(({ name, slot }) => slot >= HOTBAR && !PRECIOUS.has(name)) ?? good.find(({ slot }) => slot >= HOTBAR);
    if (only_precious && hunger <= 0) return { problem: `You are not hungry, and ${at_hand[0].name} is worth keeping. Name it if you want to eat it all the same.` };
    if (at_hand.length && !(only_precious && elsewhere && !PRECIOUS.has(elsewhere.name))) {
        // as much as fits, and nothing precious while there is something else
        const wasted = ({ nutrition }) => Math.max(0, nutrition - hunger);
        const rank = (a, b) => PRECIOUS.has(a.name) - PRECIOUS.has(b.name) || wasted(a) - wasted(b) || b.nutrition - a.nutrition || a.slot - b.slot;
        return { name: at_hand.toSorted(rank)[0].name };
    }
    if (elsewhere) return { problem: `The ${elsewhere.name} is in your inventory and not in your hotbar. Take it in hand with equip first.` };
    if (foods.length) return { problem: `All you have to eat is ${[...new Set(foods.map(({ name }) => name))].join(' and ')}, which can harm you. Name it if you want to eat it all the same.` };
    return { problem: 'You have no food.' };
}

/** Task: eat or drink something from the hotbar. Params: item_name. */
export async function consume(ctx, { item_name }) {
    const { body } = ctx;
    const any = ['food', 'something', 'anything'].includes(plain(item_name));
    if (any) {
        const { food } = await ctx.nextState();
        const picked = pickFood((await body.inventory()).items, 20 - food);
        ctx.check();
        if (picked.problem) return ctx.fail(picked.problem);
        item_name = picked.name;
    }
    const { item, problem } = await inHotbar(ctx, item_name, ({ food }) => food, 'eat or drink');
    if (problem) return ctx.fail(problem);
    await selectSlot(ctx, item.slot);

    // the same button opens a chest or feeds an animal, so look at nothing of the kind
    let state = await ctx.nextState();
    const { yaw, pitch } = state;
    // some food is planted when it is clicked on the right ground, and eaten on any other block
    const soil = item.name === 'sweet_berries' ? SOIL : item.block ? /^farmland$/ : null;
    const inTheWay = () => state.target && (state.target.entity !== undefined || REACTS.test(state.target.name) || soil?.test(state.target.name));
    // as little as will do
    for (const [side, up] of [[0, 25], [30, 0], [-30, 0], [0, 50], [70, 20], [-70, 20], [180, 20], [0, 90]]) {
        if (!inTheWay()) break;
        await body.aimAlong(yaw + side, Math.max(-90, pitch - up));
        await settle(ctx);
        state = await ctx.nextState();
    }
    if (inTheWay()) return ctx.fail('There is something to click on wherever you look, so you cannot eat here.');

    const before = await countOf(ctx, item.name);
    const { food } = state;
    await body.hold(['use']);
    let eaten = false;
    for (let i = 0; i < EATING && !eaten; i++) {
        await ctx.nextState();
        eaten = await countOf(ctx, item.name) < before;
    }
    await body.hold([]);
    state = await ctx.nextState();
    if (eaten && item.block) {
        for (let i = 0; i < 10 && state.food <= food; i++) state = await ctx.nextState();
        if (state.food <= food) return ctx.fail(`1 ${item.name} is gone, but your hunger bar did not rise. It may have been planted.`);
    }
    if (eaten) ctx.log(`You consumed 1 ${item.name}. Your hunger bar went from ${food} to ${state.food} of 20.`);
    else ctx.fail(`The ${item.name} did not get eaten.${food >= 20 ? ' You are not hungry.' : ''}`);
}

// ---- placing ----

const PLACE_REACH = 3.2; // blocks along the ground
const MOST_AIMS = 5;

const nameAt = ({ name, block }) => `the ${name} at ${placeText(block)}`;

/** Task: place a block from the hotbar on the ground nearby. Params: type. */
export async function placeHere(ctx, { type }) {
    const { item, problem: none } = await inHotbar(ctx, type, ({ block }) => block, 'place');
    if (none) return ctx.fail(none);
    const { spot, name, left, problem } = await placeOnGround(ctx, item.name);
    if (problem) return ctx.fail(problem);
    const state = await ctx.nextState();
    const lower = state.y - spot[1]; // on a slab, a path or farmland the feet are not level with a block
    const height = lower < 0.1 ? 'level with your feet' : `${lower.toFixed(1)} blocks lower than your feet`;
    ctx.log(`You placed ${name} on the ground at ${placeText(spot)}, ${height}. You have ${left} ${item.name} left.`);
}

/**
 * Places a block from the hotbar on level ground nearby, where that takes the least turning, and at another place when that
 * does not work.
 * @param {function(number[])} [trying] - told each spot before it clicks there, for who has to know when a stop comes in between.
 * @returns {Promise<{spot, name, left} | {problem}>}
 */
export async function placeOnGround(ctx, item_name, trying = () => {}) {
    const { body } = ctx;
    const since = Date.now();
    const { item, problem } = await inHotbar(ctx, item_name, ({ block }) => block, 'place');
    if (problem) return { problem };
    await selectSlot(ctx, item.slot);
    const tried = new Set();
    const hidden = new Map(); // places it cannot click on: the spot and what is in the way
    const clicked = [];
    /** Those it can click on, as far as it knows. */
    const untried = async (state) => (await spots(ctx, state)).filter(({ spot, ground }) => {
        if (tried.has(spot.join())) return false;
        const by = inFront(body.memory, state, ground);
        if (by) hidden.set(spot.join(), { spot, by }); // no look will show it
        else hidden.delete(spot.join());
        return !by;
    });
    // as it stands, then with a look down in front, and then round once, as long as there is ground that it has not seen now
    const looks = [async state => {
        await body.aimAlong(state.yaw, 45);
        await settle(ctx);
    }, () => lookAround(ctx, { height: [45, 45], notice: async now => {
        const [first] = await untried(now);
        return first ? { point: { x: first.spot[0] + 0.5, y: first.spot[1], z: first.spot[2] + 0.5 } } : null;
    } })];
    while (tried.size < MOST_AIMS) {
        let state = await ctx.nextState();
        let free = await untried(state);
        while (!free.length && looks.length && unseen(ctx, state, since)) {
            await looks.shift()(state);
            state = await ctx.nextState();
            free = await untried(state);
        }
        if (!free.length) break;
        const [{ spot, ground }] = free;
        tried.add(spot.join());
        const done = await placeOn(ctx, item, spot, ground, trying);
        if (done.left !== undefined) return done;
        if (done.clicked) clicked.push(spot);
        else hidden.set(spot.join(), { spot, by: done.by });
    }
    const start_of = `The ${item.name} did not get placed`;
    const where = [...hidden.values()].map(({ spot, by }) => `${placeText(spot)}, where ${by ? `${nameAt(by)} is in the way` : 'you cannot click on the ground'}`);
    if (clicked.length) return { problem: `${start_of}: you clicked on the ground at ${clicked.map(placeText).join(' and ')}, and it did not stay there.${where.length ? ` There is also ${where.join(', and ')}.` : ''}` };
    if (where.length) return { problem: `${start_of}. The only free ground within 3 blocks is ${where.join(', and ')}. Go a few steps to one side, or take what is in the way.` };
    return { problem: `${start_of}: there is no free, level ground in view around you at the height of your feet, within 3 blocks.` };
}

/** Clicks on the ground under a spot. @returns {Promise<{spot, name, left} | {clicked: true} | {by}>} by: what is in the way of the crosshair. */
async function placeOn(ctx, item, spot, ground, trying) {
    const { body } = ctx;
    let part = await body.partOf(ground, 'up');
    if (part.x === undefined && !part.behind) {
        await aim(ctx, { x: ground[0] + 0.5, y: spot[1], z: ground[2] + 0.5 });
        part = await body.partOf(ground, 'up');
    }
    ctx.check();
    if (part.x === undefined) return { by: part.behind && { name: part.name, block: part.behind } };
    const { target, gamemode } = await aim(ctx, part);
    if (!sameBlock(target?.block, ground)) return { by: target?.block && target };
    const before = await countOf(ctx, item.name);
    trying(spot);
    await body.hold(['use'], ground);
    let placed = null;
    for (let i = 0; i < 12 && !placed; i++) {
        await ctx.nextState();
        const [now] = await body.blocksAt([spot]);
        ctx.check();
        if (now && now.name !== 'air') placed = now;
        // it was pressed long enough, and must not go on for good
        if (i === 3 || placed) await body.hold([]);
    }
    // the server can take it back
    for (let i = 0; i < 5; i++) await ctx.nextState();
    const [now] = await body.blocksAt([spot]);
    const left = await countOf(ctx, item.name);
    // some more of it can have been picked up meanwhile, and then the count tells nothing
    const its_own = now?.name === item.name || left < before || gamemode === 'creative';
    return placed && now?.name === placed.name && its_own ? { spot, name: placed.name, left } : { clicked: true };
}

/** The known block that hides the whole top of another from the eye: {name, block}, or null. */
function inFront(memory, state, ground) {
    const eye = [state.x, state.eye, state.z];
    let first = null;
    for (const [ax, az] of [[0.5, 0.5], [0.1, 0.1], [0.1, 0.9], [0.9, 0.1], [0.9, 0.9], [0.1, 0.5], [0.9, 0.5], [0.5, 0.1], [0.5, 0.9]]) {
        const way = [ground[0] + ax - eye[0], ground[1] + 1.01 - eye[1], ground[2] + az - eye[2]];
        const steps = Math.ceil(Math.hypot(...way) / 0.05);
        let by = null;
        for (let i = 1; i < steps && !by; i++) {
            const cell = way.map((v, axis) => Math.floor(eye[axis] + v * i / steps));
            const block = memory.get(...cell);
            if (isOpaque(block)) by = { name: block.name, block: cell };
        }
        if (!by) return null;
        first ??= by;
    }
    return first;
}

/** The columns in reach of placing, and not where the player stands nor right against them: there a block does not fit. */
function columnsAround(state) {
    const [cx, cz] = [Math.floor(state.x), Math.floor(state.z)];
    const found = [];
    for (let x = cx - 3; x <= cx + 3; x++) {
        for (let z = cz - 3; z <= cz + 3; z++) {
            const beside = Math.max(Math.abs(x + 0.5 - state.x), Math.abs(z + 0.5 - state.z));
            if (beside > 0.9 && flatDistance({ x: x + 0.5, z: z + 0.5 }, state) < PLACE_REACH) found.push([x, z]);
        }
    }
    return found;
}

const feet = (state) => Math.floor(state.y + 0.01);

/**
 * Whether there is ground around that was not seen since a time and that a look can show. What was seen before that can have
 * changed: it said that there was no place, by water that it remembered where stone lay by now.
 */
function unseen(ctx, state, since) {
    const { memory } = ctx.body;
    const y = feet(state);
    return columnsAround(state).some(([x, z]) => {
        const [spot, ground] = [y, y - 1].map(height => memory.get(x, height, z)).map(block => block?.seen_at < since ? undefined : block);
        return !(spot && spot.name !== 'air' || spot && ground) && !inFront(memory, state, [x, y - 1, z]);
    });
}

/** Free places on the ground around the player that were seen, those that take the least turning first: [{spot, ground}]. */
async function spots(ctx, state) {
    const { memory } = ctx.body;
    const y = feet(state);
    const found = [];
    for (const [x, z] of columnsAround(state)) {
        const ground = memory.get(x, y - 1, z);
        if (memory.get(x, y, z)?.name !== 'air' || ground?.top !== 1 || ground.bottom !== 0 || REACTS.test(ground.name)) continue;
        found.push({ spot: [x, y, z], ground: [x, y - 1, z], turn: turnTo(state, { x: x + 0.5, y, z: z + 0.5 }) });
    }
    // the memory can be behind what is there
    const seen = await ctx.body.blocksAt(found.map(({ spot }) => spot));
    ctx.check();
    const taken = new Set(seen.filter(({ name }) => name !== 'air').map(block => `${block.x},${block.y},${block.z}`));
    return found.filter(({ spot }) => !taken.has(spot.join())).sort((a, b) => a.turn - b.turn);
}
