import { reach, search } from './container.js';
import { situation, threatsTo } from './danger.js';
import { HOTBAR, aim, middleOf, placeText, sameBlock, selectSlot } from './hands.js';
import { takeInHand } from './items.js';
import { distance, flatDistance, settle, yawTo } from './look.js';
import { digProblem } from './mine.js';
import { travelTo } from './walk.js';

// The night: in a bed, or in a hole in the ground with a lid on it.

const COLOURS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
export const BEDS = COLOURS.map(colour => `${colour}_bed`);
const DUSK = 12542; // from here on the game lets one sleep, in clear weather
const DAWN = 23460;
const SAFE_FROM = 200; // a while after sunrise, when what burns has burned
const SAFE_UNTIL = 11500;
const LIE_DOWN = 20; // states until the game has answered a click on a bed
const NO_CLOCK_STATES = 20 * 60 * 10; // to wait when the sky was not seen
const SLOW = 20 * 12; // ticks. A block that takes longer to dig by hand is no place for a hole
const BAG = 36; // slots, with the hotbar
const NO_BLOCK = /^clay$|_ore$|^snow|glowstone|ice$|glass|leaves|melon/; // what falls out of them is none, or nothing does
const DEEP = 3; // blocks. Room for the player, and the lid level with the ground
const SIDES = [['north', 0, -1], ['south', 0, 1], ['west', -1, 0], ['east', 1, 0]]; // as the game names them
const OPPOSITE = { north: 'south', south: 'north', west: 'east', east: 'west' };
const LOOSE = /sand$|gravel$|_concrete_powder$|anvil$|^dragon_egg$/;
const NO_LID = new RegExp(`${LOOSE.source}|chest|barrel|shulker|furnace|smoker|table|tnt|leaves|slab|stairs|door|fence|wall$|bed$|torch|sapling|glass|carpet|ice$|` +
    'button|lever|plate|rail|ladder|sign|banner|candle|flower|grass$|fern|bush|mushroom|coral|pot$|head$|skull|cake|web|vine|wool|spawner|beacon|dispenser|dropper|hopper|observer|piston');

const WHY = { // what the game says of a bed, by its key
    no_sleep: 'you can only sleep at night, or in a thunderstorm',
    not_safe: 'there are monsters near',
    obstructed: 'something is on top of the bed',
    occupied: 'somebody is in it',
    too_far_away: 'it is too far away',
};

const isNight = (time) => time >= DUSK && time < DAWN;
const memoryAt = (ctx, [x, y, z]) => ctx.body.memory.get(x, y, z);
const solid = (block) => block?.top === 1 && (block.bottom ?? 0) === 0 && !block.liquid;
const free = (block) => !!block && block.top === undefined && !block.liquid && !/fire|web|portal/.test(block.name);

const minutes = (ticks) => { const all = Math.max(1, Math.round((ticks % 24000 + 24000) % 24000 / 1200)); return `${all} ${all === 1 ? 'minute' : 'minutes'}`; };

/**
 * What one needs to know to choose between going to bed, hiding and going on: the time, how far a bed is, and who is near. It is for the
 * driver to choose, and nothing in the code does.
 */
export function nightTold(body) {
    const { time, state } = body;
    const lines = [];
    if (time === null) {
        lines.push('Time: not known, since you have not seen the sky here yet');
    } else {
        const clock = Math.floor(time * 60 / 1000 + 6 * 60) % (24 * 60);
        const shown = [clock / 60, clock % 60].map(part => String(Math.floor(part)).padStart(2, '0')).join(':');
        lines.push(`Time: ${shown}, ${isNight(time) ? `night, and light again in ${minutes(DAWN - time)}` : `day, and night in ${minutes(DUSK - time)}`}`);
    }
    if (state.dimension !== 'overworld') return lines.join('\n'); // where a bed blows up
    if (time !== null && time < SAFE_UNTIL && time >= SAFE_FROM) return lines.join('\n');
    const [bed] = BEDS.map(name => body.memory.nearest(name, state)).filter(Boolean).map(({ name, block, x, y, z }) => ({ name, away: distance(middleOf(block ?? [x, y, z]), state) })).sort((a, b) => a.away - b.away);
    lines.push(bed ? `Nearest bed you know of: ${bed.name}, ${Math.round(bed.away)} blocks away` : 'Nearest bed: you know of none');
    const near = threatsTo(body, state).map(({ type, away }) => `${type} ${Math.round(away)} blocks away`);
    lines.push(`Enemies in view: ${near.slice(0, 5).join(', ') || 'none'}${near.length > 5 ? `, ${near.length - 5} more` : ''}`);
    return lines.join('\n');
}

async function seenAt(ctx, at) {
    const [block] = await ctx.body.blocksAt([at]);
    ctx.check();
    return block;
}

// ---- in a bed ----

/** Task: sleep. Params: bed. */
export async function goToBed(ctx, { bed } = {}) {
    const { body } = ctx;
    const { dimension } = await ctx.nextState();
    if (dimension !== 'overworld') return ctx.fail('A bed blows up when one lies down in it here. You can only sleep in the Overworld.');
    let own = null;
    let place;
    if (bed) {
        const block = memoryAt(ctx, bed.block_loc);
        if (block && !block.name.endsWith('_bed')) return ctx.fail(`At ${placeText(bed.block_loc)} is ${block.name} and no bed.`);
        place = { name: block?.name ?? 'bed', block: bed.block_loc, point: middleOf(bed.block_loc) };
    } else {
        [place] = await search(ctx, BEDS);
    }
    if (!place) {
        const carried = (await body.inventory()).items.find(({ name }) => BEDS.includes(name));
        ctx.check();
        if (!carried) return ctx.fail('You looked around and see no bed, and carry none. takeShelter gets you through the night without one.');
        const { time } = body;
        if (time !== null && !isNight(time)) return ctx.fail(`You carry a ${carried.name}, but it is not night yet, so you did not put it down.`);
        own = await putBed(ctx, carried.name);
        if (!own) return ctx.fail(`There is no room to put down your ${carried.name}: it takes two free blocks of level ground.`);
        place = { name: carried.name, block: own, point: middleOf(own) };
        ctx.log(`You put your ${carried.name} down at ${placeText(own)}.`);
    }

    let result;
    try {
        result = await sleep(ctx, place);
    } finally {
        // nothing leaves the player lying there: the next thing to do would be done from the bed
        if (body.has_control && body.state?.sleeping) await body.leaveBed().catch(() => {});
    }
    if (result.problem) ctx.fail(`You could not sleep in the ${place.name} at ${placeText(place.block)}: ${result.problem}. ${await situation(ctx)}`);
    else if (result.woken) ctx.fail(`You lay in the ${place.name}, but were woken before the morning${result.hurt ? ', because something hurt you' : ''}. ${await situation(ctx)}`);
    else ctx.log(`You slept in the ${place.name} at ${placeText(place.block)}. It is morning, and you are out of bed.`);
    if (own) await takeBack(ctx, place);
}

async function sleep(ctx, place) {
    const { body } = ctx;
    for (let tries = 0; ; tries++) {
        const problem = await reach(ctx, place);
        if (problem) return { problem: problem.replace(/\.$/, '') };
        await body.hold(['use'], place.block);
        let state = await ctx.nextState();
        await body.hold([]);
        for (let i = 0; i < LIE_DOWN && !state.sleeping && !state.bed_says; i++) state = await ctx.nextState();
        if (!state.sleeping) {
            const key = state.bed_says?.split('.').at(-1);
            if (!key && tries < 1) continue;
            return { problem: WHY[key] ?? 'nothing happened when you clicked it' };
        }
        const { count } = state.hurt ?? {};
        while (state.sleeping) state = await ctx.nextState();
        for (let i = 0; i < 10 && state.time === undefined; i++) state = await ctx.nextState();
        if (body.time === null || !isNight(body.time)) return {};
        return { woken: true, hurt: state.hurt?.count !== count };
    }
}

/** Puts a bed on the ground two blocks away, along an axis, so that both halves have room. @returns where its foot is, or null */
async function putBed(ctx, name) {
    const { body } = ctx;
    const why = await takeInHand(ctx, name);
    if (why) throw new Error(why);
    for (let turn = 0; turn < 5; turn++) {
        const state = await ctx.nextState();
        const [x, y, z] = [state.x, state.y + 0.01, state.z].map(Math.floor);
        const ways = SIDES.map(([side, dx, dz]) => ({ side, dx, dz, yaw: Math.atan2(-dx, dz) * 180 / Math.PI }))
            .filter(({ dx, dz }) => [1, 2, 3].every(n => free(memoryAt(ctx, [x + n * dx, y, z + n * dz])) && free(memoryAt(ctx, [x + n * dx, y + 1, z + n * dz])))
                && [2, 3].every(n => solid(memoryAt(ctx, [x + n * dx, y - 1, z + n * dz]))));
        const [way] = ways.sort((a, b) => Math.abs(turnOf(state, a.yaw)) - Math.abs(turnOf(state, b.yaw)));
        if (way) {
            const at = [x + 2 * way.dx, y, z + 2 * way.dz];
            if (await put(ctx, [at[0], y - 1, at[2]], 'up', at)) return at;
        }
        await body.aimAlong(state.yaw + 80, 40);
        await settle(ctx);
        for (let i = 0; i < 4; i++) await ctx.nextState();
    }
    return null;
}

const turnOf = (state, yaw) => ((yaw - state.yaw + 540) % 360 + 360) % 360 - 180;

async function takeBack(ctx, { name, block }) {
    const had = await count(ctx, name);
    const broke = await breakBlock(ctx, block);
    if (!broke) return ctx.log(`Your ${name} is still at ${placeText(block)}: you could not take it up again.`);
    for (let i = 0; i < 20; i++) await ctx.nextState();
    if (await count(ctx, name) <= had) {
        const drop = ctx.body.memory.entities.filter(({ item, seen_at }) => item === name && Date.now() - seen_at < 3000).at(-1);
        await travelTo(ctx, { name, point: drop ?? middleOf(block), entity: drop }, 0.5);
        await ctx.body.hold([]);
        for (let i = 0; i < 40 && await count(ctx, name) <= had; i++) await ctx.nextState();
    }
    if (await count(ctx, name) > had) ctx.log(`You took your ${name} with you again, and left nothing behind.`);
    else ctx.log(`You broke your ${name} to take it with you, but did not get it: it lies near ${placeText(block)}.`);
}

// ---- in a hole ----

/** Task: wait for the morning in a hole. */
export async function takeShelter(ctx) {
    const { body } = ctx;
    await ctx.nextState();
    if (body.time !== null && body.time >= SAFE_FROM && body.time < SAFE_UNTIL) return ctx.fail('It is day, so there is nothing to shelter from.');
    const tried = [];
    let hole = null;
    for (let i = 0; i < 4 && !hole; i++) {
        const top = await chooseSpot(ctx, tried);
        if (!top) break;
        tried.push(top);
        hole = await digHole(ctx, top);
        if (top.everywhere) break; // another hole would end in the same way, and an open one is a trap
    }
    if (!hole) {
        const why = tried.map(({ why, at }) => `at ${placeText(at)} ${why}`).join('; ');
        return ctx.fail(`You found no place to dig a shelter here${why ? `: ${why}` : ', on level ground beside you that you can dig'}. Try it somewhere else, on grass, dirt or stone.`);
    }
    const [x, y, z] = hole.at;
    ctx.log(`You dug a hole ${DEEP} deep at ${placeText(hole.at)}, out of ${[...new Set(hole.names)].join(' and ')}.`);
    await stepIn(ctx, hole.at);
    const lid = await close(ctx, hole.at);
    if (lid) ctx.log(`You are in it, with ${lid} over your head.`);
    const { ended, hurt } = lid ? await wait(ctx) : { ended: 'open' };
    if (ended === 'open') ctx.fail('You could not close it over your head, so you got out again.');
    else if (hurt) ctx.log('Something hurt you while you waited.');
    if (lid && !await breakBlock(ctx, [x, y, z])) return ctx.fail('You could not open the shelter again and are still in it.');
    const out = await climbOut(ctx, hole.at);
    if (!out.up) return ctx.fail(`You could not get out of the hole: ${out.why}.`);
    ctx.log(`${lid ? 'It is morning. You opened it' : 'You'} and climbed out by filling the hole with ${out.names.join(' and ')}. ${out.left ? `It is still ${out.left} deep.` : 'The ground is level again.'}`);
}

/** A block of ground beside the player, all of whose surroundings are level and solid. */
async function chooseSpot(ctx, tried) {
    const { body } = ctx;
    for (let turn = 0; turn < 5; turn++) {
        const state = await ctx.nextState();
        const [cx, y, cz] = [state.x, state.y - 0.99, state.z].map(Math.floor);
        const spots = [];
        for (let x = cx - 4; x <= cx + 4; x++) for (let z = cz - 4; z <= cz + 4; z++) {
            if (x === cx && z === cz || tried.some(({ at }) => at[0] === x && at[2] === z)) continue;
            const ground = memoryAt(ctx, [x, y, z]);
            if (!solid(ground) || NO_LID.test(ground.name) && !LOOSE.test(ground.name) || /planks|brick|polished|farmland|path$/.test(ground.name)) continue; // that is what somebody built
            const clear = SIDES.every(([, dx, dz]) => solid(memoryAt(ctx, [x + dx, y, z + dz]))) && [1, 2].every(up => free(memoryAt(ctx, [x, y + up, z])));
            if (clear) spots.push({ at: [x, y, z], cost: Math.abs(Math.hypot(x + 0.5 - state.x, z + 0.5 - state.z) - 1) + (LOOSE.test(ground.name) ? 3 : 0) });
        }
        if (spots.length) return spots.sort((a, b) => a.cost - b.cost)[0];
        await body.aimAlong(state.yaw + 72, 45);
        await settle(ctx);
        for (let i = 0; i < 4; i++) await ctx.nextState();
    }
    return null;
}

/** Digs it from beside. @returns {Promise<{at, names} | null>} null, with why in the spot, when it is not safe or cannot be done. */
async function digHole(ctx, spot) {
    const { body } = ctx;
    const [x, y, z] = spot.at;
    const no = (why) => { spot.why = why; return null; };
    // from the middle of a block beside it one sees down to its floor
    const state = await ctx.nextState();
    const beside = SIDES.map(([, dx, dz]) => ({ x: x + dx + 0.5, y: y + 1, z: z + dz + 0.5, at: [x + dx, y + 1, z + dz] })).filter(({ at }) => free(memoryAt(ctx, at)))
        .sort((a, b) => distance(a, state) - distance(b, state))[0];
    if (!beside) return no('there is no room beside it');
    if (flatDistance(beside, state) > 0.25) {
        const why = await travelTo(ctx, { name: 'the place to dig from', point: beside }, 0.25);
        await body.hold([]);
        if (why) return no(why);
    }
    const began = Date.now(), names = [];
    let gives = 0; // blocks
    for (let deep = 0; deep < DEEP; deep++) {
        const at = [x, y - deep, z];
        await aim(ctx, middleOf(at));
        // what is under the last one comes into view a moment later
        for (let i = 0; i < 3 || i < 20 && !memoryAt(ctx, at); i++) await ctx.nextState();
        const block = memoryAt(ctx, at);
        if (!block) return no(`you cannot see what is ${deep} down`);
        if (!solid(block)) return no(`the ground is hollow ${deep} down`);
        const here = await ctx.nextState();
        const problem = digProblem(here, block.name, at, (...where) => memoryAt(ctx, where));
        if (problem) return no(problem);
        const { needs_tool, tools = [] } = await body.digging(at);
        ctx.check();
        const broke = await breakBlock(ctx, at, SLOW);
        if (!broke) return no(`you cannot dig the ${block.name}`);
        if (!NO_BLOCK.test(block.name) && (!needs_tool || tools.some(({ slot, correct }) => slot < HOTBAR && correct))) gives++;
        names.push(block.name);
    }
    // what it would stand on, looked at over the edge
    const floor = [x, y - DEEP, z];
    await body.aimAt({ x: x + 0.5, y: y - DEEP + 1, z: z + 0.5 });
    await body.hold(['sneak', 'forward']);
    for (let i = 0; i < 16 && !memoryAt(ctx, floor); i++) await ctx.nextState();
    await body.hold([]);
    if (!solid(memoryAt(ctx, floor))) return no('there is no solid floor under it');
    for (let i = 0; i < 20 && !lyingIn(ctx, spot.at, began).length; i++) await ctx.nextState();
    // most of what came out lies at the bottom, out of reach until it is in there, and often hidden by the edge
    if (await blocksFor(ctx, lyingIn(ctx, spot.at, began), gives) < DEEP) {
        spot.everywhere = true;
        return no('it gave you too few blocks to close it and climb out with');
    }
    return { at: spot.at, names };
}

async function stepIn(ctx, [x, y, z]) {
    const { body } = ctx;
    const middle = { x: x + 0.5, y, z: z + 0.5 };
    let state = await ctx.nextState();
    await body.aimAlong(yawTo(state, middle), 50);
    await settle(ctx, 20);
    for (let i = 0; i < 60 && !(state.on_ground && state.y < y - 1); i++) {
        await body.hold(flatDistance(middle, state) > 0.12 && state.y > y - 1 ? ['forward'] : []);
        state = await ctx.nextState();
    }
    await body.hold([]);
    if (state.y > y - 1) throw new Error('You did not get into the hole.');
    for (let i = 0; i < 12 || i < 40 && lyingIn(ctx, [x, y, z], Date.now() - 1000).length; i++) await ctx.nextState(); // what was dug out is picked up
}

/** Puts a block over the head. @returns its name, or null. */
async function close(ctx, [x, y, z]) {
    for (let i = 0; i < 2; i++) for (const [side, dx, dz] of SIDES) {
        if (!solid(memoryAt(ctx, [x + dx, y, z + dz]))) continue;
        const item = await material(ctx);
        if (!item) return null;
        await takeOut(ctx, item);
        if (await put(ctx, [x + dx, y, z + dz], OPPOSITE[side], [x, y, z])) return item.name;
    }
    return null;
}

async function wait(ctx) {
    const { body } = ctx;
    let state = await ctx.nextState();
    const { count } = state.hurt ?? {};
    await body.aimAlong(state.yaw, 20);
    for (let waited = 0; ; waited++) {
        const { time } = body;
        if (time === null ? waited > NO_CLOCK_STATES : time >= SAFE_FROM && time < SAFE_UNTIL) break;
        state = await ctx.nextState();
    }
    return { ended: 'morning', hurt: state.hurt?.count !== count };
}

/** Jumps and puts a block under the feet, until it stands level with the ground. */
async function climbOut(ctx, [, y]) {
    const { body } = ctx;
    const ground = y + 1;
    const names = new Set();
    let state = await ctx.nextState();
    await body.aimAlong(state.yaw, 90);
    await settle(ctx);
    for (let i = 0; i < 12; i++) await ctx.nextState(); // the lid comes down
    for (let tries = 0; tries < DEEP * 3; tries++) {
        state = await ctx.nextState();
        const base = Math.round(state.y);
        if (base >= ground) break;
        const item = await material(ctx, true);
        if (!item) return { up: false, why: 'you have no more blocks to stand on' };
        await takeOut(ctx, item);
        await body.hold(['jump']);
        for (let i = 0; i < 12 && state.y < base + 1.02; i++) state = await ctx.nextState();
        await body.hold(['use']); // and no jump, so that it is one block and not two
        for (let i = 0; i < 3; i++) state = await ctx.nextState();
        await body.hold([]);
        for (let i = 0; i < 14 && !state.on_ground; i++) state = await ctx.nextState();
        if (Math.round(state.y) > base) names.add(item.name);
    }
    const left = Math.max(0, ground - Math.round(state.y));
    await body.aimAlong(state.yaw, 10);
    await settle(ctx, 20);
    return left > 1 ? { up: false, why: 'the blocks do not stay under your feet' } : { up: true, names: [...names], left };
}

// ---- hands ----

const count = async (ctx, name) => {
    const { items } = await ctx.body.inventory();
    ctx.check();
    return items.filter(item => item.name === name).reduce((sum, item) => sum + item.count, 0);
};

/** Has it in hand, also when the hotbar was full and it went into the bag. */
async function takeOut(ctx, { slot, name }) {
    if (slot < HOTBAR) return selectSlot(ctx, slot);
    const why = await takeInHand(ctx, name);
    if (why) throw new Error(why);
}

/** Something to build with: {slot, name}, or null. What is in the hotbar comes first. The most plentiful, and earth and stone before the rest. */
async function material(ctx, loose = false) {
    const { items } = await ctx.body.inventory();
    ctx.check();
    const good = items.filter(({ slot, block, name }) => slot < BAG && block && (!NO_LID.test(name) || loose && LOOSE.test(name)));
    const worth = ({ name, count }) => (/dirt|cobble|stone$|deepslate$|andesite|diorite|granite|tuff|netherrack/.test(name) ? 100 : 0) + count;
    const [best] = good.sort((a, b) => (b.slot < HOTBAR) - (a.slot < HOTBAR) || worth(b) - worth(a));
    return best ?? null;
}

/** What was seen in a hole since then and can be built with. */
const lyingIn = (ctx, [x, y, z], since) => ctx.body.memory.entities.filter(({ item, seen_at, ...at }) => item && !NO_LID.test(item) && seen_at >= since
    && Math.floor(at.x) === x && Math.floor(at.z) === z && at.y < y + 1 && at.y > y - DEEP);

/** How many blocks it will have to build with once it is in the hole. gives: how many of those it dug give one. */
async function blocksFor(ctx, lying, gives) {
    const { items } = await ctx.body.inventory();
    ctx.check();
    const carried = items.filter(({ block, name, slot }) => slot < BAG && block && !NO_LID.test(name));
    const fits = ({ item }) => items.filter(({ slot }) => slot < BAG).length < BAG || carried.some(({ name, count }) => name === item && count <= 64 - DEEP);
    return carried.reduce((sum, { count }) => sum + count, 0) + (lying.some(fits) ? gives : 0);
}

/** Puts what is in hand against a side of a block. @returns whether something is there now. */
async function put(ctx, against, side, at) {
    const { body } = ctx;
    let part = await body.partOf(against, side);
    ctx.check();
    if (part.x === undefined) {
        const [x, y, z] = [0, 1, 2].map(i => against[i] + 0.5 + (at[i] - against[i]) * 0.5);
        await aim(ctx, { x, y, z });
        part = await body.partOf(against, side);
        ctx.check();
    }
    if (part.x === undefined) return false;
    const { target } = await aim(ctx, part);
    if (!sameBlock(target?.block, against)) return false;
    await body.hold(['use'], against);
    let there = false;
    for (let i = 0; i < 12 && !there; i++) {
        await ctx.nextState();
        const now = await seenAt(ctx, at);
        there = !!now && !free(now);
        if (i === 2 || there) await body.hold([]);
    }
    await body.hold([]);
    for (let i = 0; i < 4; i++) await ctx.nextState(); // the server can take it back
    const now = await seenAt(ctx, at) ?? memoryAt(ctx, at);
    return !!now && !free(now);
}

/** Breaks a block within reach with whatever is quickest, also when that yields nothing. @returns {Promise<boolean>} */
async function breakBlock(ctx, at, most = 20 * 60) {
    const { body } = ctx;
    let part = await body.partOf(at);
    if (part.x === undefined) {
        await aim(ctx, middleOf(at));
        part = await body.partOf(at);
        ctx.check();
        if (part.x === undefined) return false;
    }
    const { tools = [] } = await body.digging(at);
    ctx.check();
    const [best] = tools.filter(({ slot }) => slot < HOTBAR).sort((a, b) => b.correct - a.correct || b.speed - a.speed);
    if (best) await selectSlot(ctx, best.slot);
    const { ticks } = await body.digging(at);
    ctx.check();
    if (ticks === undefined || ticks > most) return false;
    const name = (await seenAt(ctx, at))?.name;
    await aim(ctx, part);
    await body.hold(['attack'], at);
    try {
        for (let left = ticks * 1.5 + 40; left > 0; left--) {
            const state = await ctx.nextState();
            if (sameBlock(state.target?.block, at)) continue;
            const now = await seenAt(ctx, at);
            if (now && now.name !== name) return true;
            part = await body.partOf(at);
            ctx.check();
            if (!now && part.x === undefined) return true;
            if (part.x !== undefined && left % 5 === 0) await aim(ctx, part);
        }
    } finally {
        if (body.has_control) await body.hold([]);
    }
    return false;
}
