import { distance, find, seenAgo, settle, yawTo } from './look.js';
import { travelTo } from './walk.js';
import { aim, itemCounts, middleOf, placeText, plain } from './hands.js';
import { freeHand, takeInHand } from './items.js';
import { isOn, visit } from './creature.js';
import { spared } from './foes.js';

// One click with something in hand: on a creature, on a block, on a liquid, or on nothing.

const CLICK = 3; // states with the button down, fewer than the 4 ticks after which the game clicks again
const COMES = 24; // states in which something can come of it
const REACH = 4.2;
const LIQUIDS = ['water', 'lava'];
const ROUND = 6; // blocks around the nearest liquid to look for a source
const SOURCES = 3; // tried
const OPENS = /^(trapped_|ender_)?chest$|copper_chest$|^barrel$|shulker_box$|furnace$|^smoker$|^crafting_table$|anvil$|^(grindstone|stonecutter|loom|beacon|brewing_stand|enchanting_table|hopper|dispenser|dropper|crafter|cartography_table|smithing_table|lectern)$|_sign$|(command|structure|test)_block$|^jigsaw$/;
const TRADERS = ['villager', 'wandering_trader'];
const ON_TOP = /_(hoe|shovel|seeds|sapling|propagule|bucket)$|^(bone_meal|carrot|potato|nether_wart|sweet_berries|flint_and_steel)$/;
const HURTS = /^(lava_bucket|pufferfish_bucket|powder_snow_bucket|flint_and_steel|fire_charge|snowball|egg|blue_egg|brown_egg|splash_potion|lingering_potion|trident|bow|crossbow|wind_charge|tnt|fishing_rod|end_crystal)$/;
const IN_LINE = 15; // degrees
const BESIDE = 3; // blocks
const LATELY = 3000; // ms
const HAS_SCREEN = /^(chest|hopper|command_block)_minecart$|_chest_(boat|raft)$/; // creatures and things that open one
const OPENS_ITSELF = /^(written|writable)_book$/;

const SIDES = [[0, 0, 0], [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];

/** What can be seen to have come of a click: what one has, the blocks about the place, and what lies on the ground. */
class Watch {
    constructor(ctx, block) {
        this.ctx = ctx;
        this.cells = block ? SIDES.map(side => side.map((d, axis) => block[axis] + d)) : [];
    }

    async _look() {
        const { body } = this.ctx;
        const blocks = this.cells.length ? await body.blocksAt(this.cells) : [];
        this.ctx.check();
        return {
            has: await itemCounts(this.ctx),
            blocks: new Map(blocks.map(block => [[block.x, block.y, block.z].join(), block])),
            lying: body.memory.entities.filter(({ type }) => type === 'item'),
        };
    }

    async begin() {
        this.before = await this._look();
    }

    /** What is other than it was, in words, or '' when nothing is. */
    async changes() {
        const { before } = this;
        const now = await this._look();
        const texts = [];
        const names = new Set([...Object.keys(before.has), ...Object.keys(now.has)]);
        const more = (sign) => [...names].map(name => [name, sign * ((now.has[name] ?? 0) - (before.has[name] ?? 0))]).filter(([, count]) => count > 0)
            .map(([name, count]) => `${count} ${name}`).join(', ');
        if (more(1)) texts.push(`you got ${more(1)}`);
        if (more(-1)) texts.push(`${more(-1)} is gone from your inventory`);
        for (const [at, block] of now.blocks) {
            const was = before.blocks.get(at);
            if (was && (was.name !== block.name || was.open !== block.open))
                texts.push(`${was.name} at ${placeText(at.split(','))} is ${was.name !== block.name ? `${block.name} now` : block.open ? 'open now' : 'closed now'}`);
        }
        const known = new Set(before.lying.map(({ id }) => id));
        const dropped = [...new Set(now.lying.filter(({ id }) => !known.has(id)).map(({ item }) => item))];
        if (dropped.length) texts.push(`${dropped.join(' and ')} dropped to the ground`);
        return texts.join(', ');
    }
}

/** The next state after a click. A screen that this opened stays until the owner closes it, so there is no use in waiting. */
async function afterClick(ctx) {
    const { waiting_for } = await ctx.body.nextState();
    ctx.check();
    if (waiting_for === 'menu') throw new Error('The click opened a screen, which you can neither use nor close. The owner has to close it.');
    if (waiting_for) await ctx.nextState();
}

/** Clicks once with the right button, where the crosshair is. @param {number[]} [block] - what it has to be on. */
async function click(ctx, block) {
    await ctx.body.hold(['use'], block);
    for (let i = 0; i < CLICK; i++) await afterClick(ctx);
    await ctx.body.hold([]);
}

/** Clicks and waits for what comes of it. */
async function clickAndSee(ctx, watch, block) {
    await watch.begin();
    await click(ctx, block);
    let seen = '';
    for (let i = 0, settled = 0; i < COMES && settled < 2; i += 4) {
        for (let n = 0; n < 4; n++) await afterClick(ctx);
        const now = await watch.changes();
        settled = now && now === seen ? settled + 1 : 0;
        seen = now;
    }
    return seen;
}

/** Tells what came of it. With something in hand that ought to be something, and with the bare hand it need not show. */
function report(ctx, what, seen, hand) {
    if (seen) ctx.log(`${what}: ${seen}.`);
    else if (hand) ctx.log(`${what}. You saw nothing change.`);
    else ctx.fail(`${what}, but nothing that you can see came of it.`);
}

/** Task: use something on a target, or on nothing. Params: tool_name, target. */
export async function useOn(ctx, { tool_name, target }) {
    const tool = plain(tool_name);
    const hand = tool === 'hand';
    const refusal = refuses(tool, target);
    if (refusal) return ctx.fail(refusal);
    if (!hand && !(await itemCounts(ctx))[tool]) return ctx.fail(`You have no ${tool}.`);
    const problem = hand ? await freeHand(ctx) : await takeInHand(ctx, tool);
    if (problem) return ctx.fail(problem);
    const with_it = hand ? 'You clicked' : `You used ${tool}`;
    if (!target) return onNothing(ctx, tool, with_it, hand);
    if (LIQUIDS.includes(target.block_type) && tool === 'bucket') return fill(ctx, target);
    if (target.block_type || target.block_loc) return onBlock(ctx, tool, target, with_it, hand);

    const visitor = await visit(ctx, target);
    if (!visitor) return;
    const { type, player } = visitor.track.at;
    const late = refuses(tool, player ? { player } : { entity_type: type }); // an id did not tell what it is
    if (late) return ctx.fail(late);
    const { track } = visitor;
    const why = HURTS.test(tool) && target.entity_id === undefined && spared(track.at);
    if (why) return ctx.fail(`${track.name} ${why}, and ${tool} can hurt it. Give its id if exactly that one is meant.`);
    const beside = endangers(ctx, tool, track.at, track.id);
    if (beside) return ctx.fail(beside);
    const seen = await clickAndSee(visitor.ctx, new Watch(visitor.ctx), undefined);
    report(ctx, `${with_it} on ${visitor.track.name}`, seen, hand);
}

/** Players, traders and what somebody has tamed, named or put on a lead. */
const isDear = (entity) => !!spared(entity) || TRADERS.includes(entity.type);
const isRecent = ({ seen_at }) => Date.now() - seen_at < LATELY;

/** Why a tool is not used at a place, when it can hurt somebody there who is not to be hurt. @param {number} [but] - the id of who it is meant for. */
function endangers(ctx, tool, at, but) {
    const one = HURTS.test(tool) && ctx.body.memory.entities.find(entity => entity.id !== but && isDear(entity) && isRecent(entity) && distance(entity, at) < BESIDE);
    return one ? `${one.player ?? `A ${one.type}`} is right beside it, and ${tool} could hurt them.` : null;
}

function refuses(tool, target) {
    if (OPENS_ITSELF.test(tool)) return `Using a ${tool} opens a screen, which useOn cannot use.`;
    if (HAS_SCREEN.test(target?.entity_type)) return `Clicking on a ${target.entity_type} opens a screen, which useOn cannot use.`;
    if (target?.player && HURTS.test(tool)) return `You do not use ${tool} on a player: it can hurt them.`;
    if (TRADERS.includes(target?.entity_type)) return 'To trade, use showVillagerTrades and tradeWithVillager. Clicking on a trader opens a screen.';
    return blockRefuses(target?.block_type);
}

function blockRefuses(name) {
    if (!name) return null;
    if (OPENS.test(name)) return `Clicking on ${name} opens a screen, which useOn cannot use. Chests, crafting tables and furnaces have commands of their own.`;
    return name.endsWith('_bed') ? 'A bed is for sleeping in, which useOn does not do.' : null;
}

async function onBlock(ctx, tool, target, with_it, hand) {
    const found = await find(ctx, target, 64, true);
    if (!found) return;
    if (!found.known) return ctx.fail(`You cannot see what is at ${placeText(found.block)}.`);
    const refusal = blockRefuses(found.name);
    if (refusal) return ctx.fail(refusal);
    const where = `${found.name} at ${placeText(found.block)}`;
    const problem = await toBlock(ctx, found, ON_TOP.test(tool) ? 'up' : null);
    if (problem) return ctx.fail(`You cannot click on ${where}: ${problem}.`);
    const beside = endangers(ctx, tool, { ...middleOf(found.block), y: found.block[1] + 1 });
    if (beside) return ctx.fail(beside);
    const seen = await clickAndSee(ctx, new Watch(ctx, found.block), found.block);
    report(ctx, `${with_it} on ${where}`, seen, hand);
}

/** Gets the crosshair on a block, on a side if there is a way to. @returns {Promise<string | null>} why not. */
async function toBlock(ctx, place, side) {
    const { body } = ctx;
    const partOf = async () => {
        let part = side ? await body.partOf(place.block, side) : {};
        if (part.x === undefined) part = await body.partOf(place.block);
        ctx.check();
        return part;
    };
    let problem = null, part = {};
    for (const near of [null, 2.5, 1.5]) {
        const state = await ctx.nextState();
        if (near) {
            problem = await travelTo(ctx, place, near);
            await body.hold([]);
        } else if (distance(place.point, { ...state, y: state.eye }) > REACH) {
            continue;
        }
        part = await partOf();
        if (part.x === undefined) {
            await aim(ctx, place.point);
            part = await partOf();
        }
        if (part.x !== undefined && isOn(await aim(ctx, part), place.block)) return null;
    }
    if (part.behind) return `${part.name} is in the way`;
    return problem ?? 'no side of it is in view and within reach';
}

/** Fills a bucket, which takes a source: what flows gives nothing. */
async function fill(ctx, target) {
    const name = target.block_type;
    const found = await find(ctx, target, 64, true);
    if (!found) return;
    const { memory } = ctx.body;
    const sources = (state) => {
        const list = [];
        const [cx, cy, cz] = found.block;
        for (let x = cx - ROUND; x <= cx + ROUND; x++) {
            for (let y = cy - ROUND; y <= cy + ROUND; y++) {
                for (let z = cz - ROUND; z <= cz + ROUND; z++) {
                    const block = memory.get(x, y, z);
                    // only what is open above can be reached from the shore
                    if (block?.name === name && block.source && memory.get(x, y + 1, z)?.name === 'air') list.push([x, y, z]);
                }
            }
        }
        const eye = { ...state, y: state.eye };
        return list.map(block => ({ name, block, point: { ...middleOf(block), y: block[1] + 0.85 } })).sort((a, b) => distance(a.point, eye) - distance(b.point, eye));
    };
    let problem = null;
    const tried = new Set();
    for (let tries = 0; tries < SOURCES; tries++) {
        let state = await ctx.nextState();
        const next = () => sources(state).find(({ block }) => !tried.has(block.join()));
        let place = next();
        if (!place && !tried.size) { // it may have seen only the edge of it, from afar
            problem = await travelTo(ctx, found, 3);
            await ctx.body.hold([]);
            state = await ctx.nextState();
            place = next();
        }
        if (!place) break;
        if (distance(place.point, { ...state, y: state.eye }) > REACH - 0.4) {
            problem = await travelTo(ctx, place, 2.5);
            await ctx.body.hold([]);
            state = await ctx.nextState();
            place = next() ?? place; // another one is nearer from here
        }
        tried.add(place.block.join());
        if (distance(place.point, { ...state, y: state.eye }) > REACH) continue;
        await aim(ctx, place.point);
        const seen = await clickAndSee(ctx, new Watch(ctx), undefined);
        if (seen) return ctx.log(`You used bucket on ${name} at ${placeText(place.block)}: ${seen}.`);
    }
    ctx.fail(tried.size ? `You could not fill the bucket with ${name}${problem ? `: ${problem}` : ', though you clicked on it'}.` : `You see no source of ${name} that you could get to: what flows does not fill a bucket.`);
}

async function onNothing(ctx, tool, with_it, hand) {
    let state = await ctx.nextState();
    const { yaw, pitch } = state;
    // what is within reach would get the click
    for (const [side, up] of [[0, 25], [0, 50], [70, 20], [-70, 20], [180, 20]]) {
        if (!state.target) break;
        await ctx.body.aimAlong(yaw + side, Math.max(-90, pitch - up));
        await settle(ctx);
        state = await ctx.nextState();
    }
    if (state.target) return ctx.fail('There is something within reach wherever you look, which would get the click.');
    const somebody = HURTS.test(tool) && ctx.body.memory.entities.find(entity => isDear(entity) && isRecent(entity) &&
        Math.abs(((yawTo(state, entity) - state.yaw + 540) % 360 + 360) % 360 - 180) < IN_LINE);
    if (somebody) return ctx.fail(`${somebody.player ?? `A ${somebody.type}`} is where you look, seen ${seenAgo(somebody.seen_at)}, and ${tool} could hurt them.`);
    report(ctx, `${with_it} on nothing`, await clickAndSee(ctx, new Watch(ctx), undefined), true);
    if (hand) ctx.log('An empty hand does nothing in the air.');
}
