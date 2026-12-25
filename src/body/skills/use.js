import { settle } from './look.js';
import { HOTBAR, aim, middleOf, placeText, plain, sameBlock, selectSlot } from './hands.js';
import { meant } from './names.js';

// Clicking these with something in hand opens or changes them, and does not place or eat
const REACTS = new RegExp('chest|barrel|shulker|furnace|smoker|crafting|table|anvil|grindstone|stonecutter|loom|beacon|brewing|enchant|' +
    'hopper|dispenser|dropper|crafter|door|gate|button|lever|bed$|sign|cake|bell|jukebox|note_block|repeater|comparator|daylight|lectern|' +
    'respawn_anchor|command_block|structure_block|jigsaw|pot$|campfire|composter|cauldron|berry_bush|cave_vines|beehive|bee_nest|bookshelf|shelf$|dragon_egg|candle|redstone_wire|frame|spawner|vault');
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
    const item = usable.find(({ slot }) => slot < HOTBAR);
    if (!item) return { problem: `The ${usable[0].name} is in your inventory and not in your hotbar, so you cannot take it in hand yet.` };
    return { item };
}

const countOf = async (ctx, name) => {
    const { items } = await ctx.body.inventory();
    ctx.check();
    return items.filter(item => item.name === name).reduce((sum, { count }) => sum + count, 0);
};

/** Task: eat or drink something from the hotbar. Params: item_name. */
export async function consume(ctx, { item_name }) {
    const { body } = ctx;
    const any = ['food', 'something', 'anything'].includes(plain(item_name));
    if (any) item_name = (await body.inventory()).items.find(item => item.food && item.slot < HOTBAR)?.name ?? item_name;
    const { item, problem } = await inHotbar(ctx, item_name, ({ food }) => food, 'eat or drink');
    if (problem) return ctx.fail(any ? 'You have nothing to eat in your hotbar.' : problem);
    await selectSlot(ctx, item.slot);

    // the same button opens a chest or feeds an animal, so look at nothing of the kind
    let state = await ctx.nextState();
    const { yaw } = state;
    const inTheWay = () => state.target && (state.target.entity !== undefined || REACTS.test(state.target.name));
    for (const [turn, pitch] of [[0, -35], [90, -35], [180, -35], [270, -35], [0, -80], [0, 60]]) {
        if (!inTheWay()) break;
        await body.aimAlong(yaw + turn, pitch);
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
    if (eaten) ctx.log(`You consumed 1 ${item.name}. Your hunger bar went from ${food} to ${state.food} of 20.`);
    else ctx.fail(`The ${item.name} did not get eaten.${food >= 20 ? ' You are not hungry.' : ''}`);
}

/** Task: place a block from the hotbar on the ground nearby. Params: type. */
export async function placeHere(ctx, { type }) {
    const { body } = ctx;
    const { item, problem } = await inHotbar(ctx, type, ({ block }) => block, 'place');
    if (problem) return ctx.fail(problem);
    await selectSlot(ctx, item.slot);
    const start = await ctx.nextState();
    let tries = 0;
    for (let turn = 0; turn < 4 && tries < 5; turn++) {
        await body.aimAlong(start.yaw + turn * 90, 45);
        await settle(ctx);
        const state = await ctx.nextState();
        for (const { spot, ground } of await spots(ctx, state)) {
            if (++tries > 5) break;
            await aim(ctx, { x: ground[0] + 0.5, y: spot[1], z: ground[2] + 0.5 });
            const part = await body.partOf(ground, 'up');
            ctx.check();
            if (part.x === undefined) continue;
            const { target } = await aim(ctx, part);
            if (!sameBlock(target?.block, ground)) continue;
            const before = await countOf(ctx, item.name);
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
            if (placed && now?.name === placed.name && (left < before || state.gamemode === 'creative'))
                return ctx.log(`You placed ${placed.name} at ${placeText(spot)}. You have ${left} ${item.name} left.`);
        }
    }
    ctx.fail(tries ? `The ${item.name} did not get placed. You tried ${Math.min(tries, 5)} places around you.`
        : 'There is no free, level ground in view around you to place it on.');
}

/** Free places on the ground in front of the player, the best first: [{spot, ground}]. */
async function spots(ctx, state) {
    const feet = Math.floor(state.y + 0.01);
    const cells = [];
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) cells.push([Math.floor(state.x) + dx, feet, Math.floor(state.z) + dz]);
    const seen = new Map((await ctx.body.blocksAt(cells.flatMap(([x, y, z]) => [[x, y, z], [x, y - 1, z]]))).map(b => [`${b.x},${b.y},${b.z}`, b]));
    ctx.check();
    const free = ([x, y, z]) => {
        const ground = seen.get(`${x},${y - 1},${z}`);
        return seen.get(`${x},${y},${z}`)?.name === 'air' && ground?.top === 1 && ground.bottom === 0 && !REACTS.test(ground.name);
    };
    const ahead = { x: state.x - Math.sin(state.yaw * Math.PI / 180) * 2, z: state.z + Math.cos(state.yaw * Math.PI / 180) * 2 };
    const off = (at) => { const { x, z } = middleOf(at); return Math.hypot(x - ahead.x, z - ahead.z); };
    // not where the player stands, nor right against them
    const apart = (at) => { const { x, z } = middleOf(at); return Math.max(Math.abs(x - state.x), Math.abs(z - state.z)) > 0.9; };
    return cells.filter(at => apart(at) && free(at) && off(at) < 1.8).sort((a, b) => off(a) - off(b))
        .map(([x, y, z]) => ({ spot: [x, y, z], ground: [x, y - 1, z] }));
}
