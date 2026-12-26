// Decides in place of a model what the bot does next, so that a day can be played again and again without asking one.
//
// It gets what a model would get, a prompt and the conversation, and keeps nothing between two of them. Beside that it is told how long it has
// played, as a player has a clock. It knows how the game is played and
// nothing about this land: every place it names is in the request, or lies 20 to 40 blocks away towards something that is.
// As a model does, it writes down what it wants to remember when the bot asks it to shorten the conversation.
// serve() answers in the format of src/models/lmstudio.js.

import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const TRIES = 3; // of one wish, after which it goes on without
const NEAR = 24; // blocks from where it was before, within which a place is not new
const FAR = [20, 40]; // blocks to a point it walks to when it knows no place

const ALOFT = /leaves|vine|cocoa|bee_nest/;
const CLIMB = 10; // blocks up or down that it goes without a reason

const LOGS = /^(?!stripped)(\w+)_log$/;
const FOOD = ['cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken', 'bread', 'baked_potato', 'carrot', 'apple', 'beef', 'porkchop', 'mutton'];
const GAME = ['cow', 'pig', 'sheep', 'chicken'];
const JUNK = ['dirt', 'gravel', 'andesite', 'diorite', 'granite', 'rotten_flesh', 'wheat_seeds'];
// what only people leave in a landscape, so that it is worth a look
const LEFT = ['lantern', 'rail', 'ladder', 'oak_fence', 'spruce_fence', 'cobweb', 'cobblestone_wall'];
// what stands in old mines and hardly anywhere else
const OF_MINES = ['rail', 'ladder', 'cobweb'];
const PATIENCE = 300; // seconds it has played without any iron, after which it follows the lanterns
const WORTH = new RegExp(`^(chest|crafting_table|furnace|coal_ore|iron_ore|${LEFT.join('|')})$`);
const WORK = ['craftRecipe', 'placeHere', 'smeltItem'];
const LOST = 'Lost'; // in its notes, wishes it gave up

const away = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const sum = (list) => list.reduce((all, one) => all + one, 0);
const numbers = (...texts) => texts.map(Number);

/** Its wishes in this order. is(k) tells whether one is fulfilled, and next(k) what to do for it: {say, name, params}. */
const WISHES = [
    { id: 'chest', says: 'There may be something useful in the chest.', is: k => !k.near('chest', 12) || k.done('takeFromChest') || k.done('viewChest') && !k.wanted(),
        next: k => k.done('viewChest') ? { name: 'takeFromChest', params: { items: k.wanted() } } : { name: 'viewChest' } },
    { id: 'wood', says: 'I need wood.', is: k => k.logs >= 8, next: k => ({ name: 'collectBlocks', params: { type: k.others('wood', name => LOGS.test(name)), num: 8 - k.logs } }) },
    { id: 'tools', says: 'I make a pickaxe.', is: k => k.has(/_pickaxe$/), next: k => k.craft('wooden_pickaxe') },
    { id: 'stone', says: 'I need stone.', is: k => k.count('cobblestone') >= 16, next: k => ({ name: 'collectBlocks', params: { type: 'stone', num: 16 - k.count('cobblestone') } }) },
    { id: 'better', says: 'I make better tools from stone.', is: k => k.has(/^(stone|iron)_pickaxe$/), next: k => k.craft('stone_pickaxe') },
    { id: 'food', says: 'I look for something to eat.', is: k => sum(FOOD.map(k.count)) >= 3 || !k.can('attack'),
        next: k => ({ name: 'attack', params: { target: { entity_type: GAME.find(kind => k.kinds.has(kind)) ?? 'cow' }, ...k.asks('attack', 'min_health') ? { min_health: 8 } : {} } }) },
    { id: 'light', says: 'I need coal for torches.', is: k => k.count('torch') >= 4 || k.count('coal') >= 6, next: () => ({ name: 'collectBlocks', params: { type: 'coal', num: 6 } }) },
    { id: 'torches', says: 'I make torches.', is: k => k.count('torch') >= 4 || !k.count('coal'), next: k => k.craft('torch', 2) },
    { id: 'iron', says: 'I need iron for a sword.', is: k => k.count('raw_iron') + k.count('iron_ingot') >= 5, next: k => ({ name: 'collectBlocks', params: { type: 'iron_ore', num: 5 - k.count('raw_iron') - k.count('iron_ingot') } }) },
    // only when it did not find enough on the way
    { id: 'deeper', says: 'I dig down to find more.', is: k => !k.can('digDown') || k.count('raw_iron') + k.count('iron_ingot') >= 5,
        next: k => k.done('digDown') ? { name: 'collectBlocks', params: { type: 'iron_ore', num: 5 - k.count('raw_iron') - k.count('iron_ingot') } } : { name: 'digDown', params: { distance: 12 } } },
    { id: 'surface', says: 'I go back up.', is: k => !k.can('goToSurface') || !k.done('digDown') || k.done('goToSurface'), next: () => ({ name: 'goToSurface' }) },
    { id: 'furnace', says: 'I smelt the iron.', is: k => k.has(/^iron_sword$/) || k.count('iron_ingot') >= 2 || !k.count('raw_iron'), next: k => k.smelt() },
    { id: 'sword', says: 'I make a sword for the night.', is: k => k.has(/^(iron|stone)_sword$/), next: k => k.craft(k.count('iron_ingot') >= 2 ? 'iron_sword' : 'stone_sword') },
    { id: 'eat', says: 'I eat something.', is: k => k.hunger >= 18 || !FOOD.some(k.count) || k.did.filter(({ name }) => name === 'consume').length >= 3, next: k => ({ name: 'consume', params: { item_name: FOOD.find(k.count) } }) },
    { id: 'junk', says: 'I throw away what I do not need.', is: k => !JUNK.some(k.count), next: k => ({ name: 'discard', params: { items: k.only(JUNK) } }) },
    { id: 'home', says: 'I go home before the night.', is: k => !k.home || away(k.at, k.home) <= 6, next: k => ({ name: 'goTo', params: { target: { block_loc: k.home }, closeness: 2 } }) },
    { id: 'tidy', says: 'I put things away.', is: k => k.done('putInChest') || !k.count('cobblestone') && !k.count('coal'), next: k => ({ name: 'putInChest', params: { items: k.only(['cobblestone', 'coal', 'raw_iron', 'stick']) } }) },
];
const ORDER = WISHES.map(({ id }) => id);

/** What it wrote down when the conversation was shortened. */
function readNotes(memory) {
    const place = (name) => { const found = memory.match(new RegExp(`${name} at \\((-?\\d+), (-?\\d+), (-?\\d+)\\)`)); return found ? numbers(...found.slice(1)) : null; };
    const listed = (name) => memory.match(new RegExp(`${name}: ([^.\\n]*)`))?.[1].split(', ').filter(one => one && one !== 'nothing') ?? [];
    return { home: place('Home'), now: listed('Now')[0] ?? null, lost: listed(LOST), did: listed('Did'), tries: Object.fromEntries(listed('Tried').map(one => { const [id, count] = one.split(' '); return [id, Number(count)]; })),
        seen: [...memory.matchAll(/^- (\w+) at \((-?\d+), (-?\d+), (-?\d+)\)/gm)].map(([, name, ...at]) => ({ name, at: numbers(...at) })), been: [...memory.matchAll(/^- was at \((-?\d+), (-?\d+), (-?\d+)\)/gm)].map(([, ...at]) => numbers(...at)) };
}

// a line of a list of blocks in view, in what lookAt tells
const LISTED = /^- (\w+): \d+ seen, nearest at \((-?\d+), (-?\d+), (-?\d+)\), [\d.]+ away/gm;
const NOW = 'NOW (newer than all above)'; // begins how things stand, at the end of a question
/** The conversation, and how things stand. */
const split = (turns) => { const at = turns.lastIndexOf(NOW); return at < 0 ? [turns, ''] : [turns.slice(0, at).replace(/\s*(SYSTEM: )?$/, ''), turns.slice(at)]; };

/** What stands in NOW. */
function readNow(now) {
    const line = (start) => now.match(new RegExp(`^${start}: (.*)\\.$`, 'm'))?.[1] ?? '';
    const seen = [...`${line('In view, few of a kind \\([^)]*\\)')}, ${line('In view, many of a kind')}`.matchAll(/(\w+) \((-?\d+),(-?\d+),(-?\d+)\) (\d+)/g)];
    return {
        memory: now.match(/^Your notes: ([\s\S]*?)\nYou: health/m)?.[1] ?? '',
        at: numbers(...now.match(/^You: health .*?, at \((-?\d+),(-?\d+),(-?\d+)\)/m)?.slice(1) ?? [NaN, NaN, NaN]),
        hunger: Number(now.match(/^You: .*?hunger (\d+) of 20/m)?.[1] ?? 20),
        inventory: Object.fromEntries([...(now.match(/^You carry: (.*?)\. In hand/m)?.[1] ?? '').matchAll(/(\d+) (\w+)/g)].map(([, count, name]) => [name, Number(count)])),
        view: seen.sort((a, b) => a[5] - b[5]),
        kinds: new Set([...line('Creatures in view').matchAll(/(?:^|; )(\w+)[^;]*?, id \d+/g)].map(([, kind]) => kind)),
    };
}

/** Everything it said, did and was told, in order. */
function readTalk(text) {
    const events = [];
    const patterns = [
        ['said', /I start at \((-?\d+), (-?\d+), (-?\d+)\)/g], ['command', /```command\s*(\{.*?\})\s*```/gs], ['wish', new RegExp(WISHES.map(({ says }) => says.replaceAll('.', '\\.')).join('|'), 'g')],
        ['seen', LISTED], ['seen', /You placed (\w+) at \((-?\d+), (-?\d+), (-?\d+)\)/g], ['seen', /I see an? (\w+) at \((-?\d+), (-?\d+), (-?\d+)\)/g],
        ['hand', /The (\w+) is in your inventory and not in your hotbar\. Take it in hand with equip first/g],
        ['chest', /contains:((?:\n- \d+ \w+)+)/g],
    ];
    for (const [kind, pattern] of patterns) for (const found of text.matchAll(pattern)) events.push({ kind, index: found.index, found });
    return events.sort((a, b) => a.index - b.index);
}

/** What can be known from a request. */
export function knowledge(system, turns) {
    const [talk, now_text] = split(turns);
    const { memory, at, hunger, inventory, view: in_view, kinds } = readNow(now_text);
    const notes = readNotes(memory);
    const docs = system.match(/\*COMMAND DOCS([\s\S]*?)\n\*\n/)?.[1] ?? '';

    const seen = new Map(notes.seen.map(({ name, at: spot }) => [`${name} ${spot}`, { name, at: spot }]));
    const been = [...notes.been];
    const did = notes.did.map(name => ({ name, wish: null }));
    const tries = { ...notes.tries };
    let [home, now, last, chest, to_hand] = [notes.home, notes.now, null, {}, null];
    const see = (found) => {
        const spot = { name: found[1], at: numbers(...found.slice(2, 5)) };
        seen.set(`${spot.name} ${spot.at}`, spot);
        return spot;
    };
    for (const { kind, found } of readTalk(talk)) {
        if (kind === 'said') home ??= numbers(...found.slice(1));
        else if (kind === 'wish') now = WISHES.find(({ says }) => says === found[0]).id;
        else if (kind === 'seen') see(found);
        else if (kind === 'hand') to_hand = found[1];
        else if (kind === 'chest') chest = Object.fromEntries([...found[1].matchAll(/- (\d+) (\w+)/g)].map(([, much, name]) => [name, Number(much)]));
        else if (kind === 'command') {
            let command;
            try { command = JSON.parse(found[1]); } catch { continue; }
            to_hand = null;
            const search = command.name === 'goTo' && now !== 'home';
            last = { ...command, wish: now, search };
            did.push(last);
            if (search && command.params?.target?.block_loc) been.push(command.params.target.block_loc);
            // a walk to where a thing may be is no try of it
            if (!search && now) tries[now] = (tries[now] ?? 0) + 1;
        }
    }
    const told = new Set(seen.keys());
    // what is in view at this moment is told anew each time, and only what it says itself stays in the conversation
    const view = in_view.map(see);
    const known = [...seen.values()];
    const count = (name) => inventory[name] ?? 0;
    const k = {
        at, inventory, seen: known, view, been, did, tries, home, now, last, to_hand, lost: new Set(notes.lost), kinds, count,
        fresh: view.filter(one => WORTH.test(one.name) && !told.has(`${one.name} ${one.at}`)),
        done: (name) => did.some(one => one.name === name),
        /** What it takes out of the chest it looked into, or null. */
        wanted: () => { const take = Object.entries(chest).filter(([name]) => FOOD.includes(name) || /^torch$|_(pickaxe|sword|axe)$/.test(name)); return take.length ? Object.fromEntries(take) : null; },
        hunger,
        logs: sum(Object.entries(inventory).map(([name, much]) => LOGS.test(name) ? much : 0)),
        planks: sum(Object.entries(inventory).map(([name, much]) => name.endsWith('_planks') ? much : 0)),
        has: (pattern) => Object.keys(inventory).some(name => pattern.test(name)),
        can: (name) => new RegExp(`^${name}: `, 'm').test(docs),
        asks: (name, param) => new RegExp(`^${name}: [^\\n]*\\nParams:\\n(?:\\w+: \\([^\\n]*\\n)*?${param}: `, 'm').test(docs),
        near: (name, within) => known.filter(one => one.name === name && away(one.at, at) <= within).sort((a, b) => away(a.at, at) - away(b.at, at))[0] ?? null,
        only: (names) => Object.fromEntries(names.filter(count).map(name => [name, count(name)])),
        /** The usual word at first, and after a try that did not do, the name of a kind it has seen. */
        others: (usual, test) => (tries[now] ?? 0) > 0 ? known.filter(one => test(one.name)).sort((a, b) => away(a.at, at) - away(b.at, at))[(tries[now] - 1) % 2]?.name ?? usual : usual,
    };
    /** How often it asked for exactly this in a wish. */
    k.asked = (wish, { name, params }) => did.filter(one => one.wish === wish && one.name === name && JSON.stringify(one.params) === JSON.stringify(params)).length;
    // what it made or placed would be there: asked for so often, it does not work
    k.stuck = (wish) => did.some(one => one.wish === wish && WORK.includes(one.name) && k.asked(wish, one) >= TRIES);
    k.craft = (what, times = 1) => craft(k, what, times);
    k.smelt = () => smelt(k);
    return k;
}

/** What each thing takes: planks, sticks and others, and whether it needs a table. */
const RECIPES = { wooden_pickaxe: { planks: 3, stick: 2 }, stone_pickaxe: { cobblestone: 3, stick: 2 }, stone_sword: { cobblestone: 2, stick: 1 }, iron_sword: { iron_ingot: 2, stick: 1 }, furnace: { cobblestone: 8 },
    torch: { coal: 1, stick: 1, hand: true } };

/** The next step to have something: planks, sticks, a table, and then the thing. */
function craft(k, what, times) {
    const recipe = RECIPES[what];
    const table = recipe.hand || k.near('crafting_table', 16);
    const planks = (recipe.planks ?? 0) * times + (table || k.count('crafting_table') ? 0 : 4) + (k.count('stick') < (recipe.stick ?? 0) * times ? 2 : 0);
    if (k.planks < planks && k.logs) {
        const [log] = Object.keys(k.inventory).filter(name => LOGS.test(name));
        return { name: 'craftRecipe', params: { recipe_name: log.replace('_log', '_planks'), num: Math.min(k.count(log), 3) } };
    }
    if (k.count('stick') < (recipe.stick ?? 0) * times) return { name: 'craftRecipe', params: { recipe_name: 'stick', num: 1 } };
    if (!table) return k.count('crafting_table') ? { name: 'placeHere', params: { type: 'crafting_table' } } : { name: 'craftRecipe', params: { recipe_name: 'crafting_table' } };
    return { name: 'craftRecipe', params: { recipe_name: what, num: times } };
}

function smelt(k) {
    if (k.near('furnace', 16)) return { name: 'smeltItem', params: { item_name: 'raw_iron', num: k.count('raw_iron') } };
    return k.count('furnace') ? { name: 'placeHere', params: { type: 'furnace' } } : craft(k, 'furnace', 1);
}

/** Somewhere it has not been: to what people left, or else a walk towards the furthest thing it sees. */
function elsewhere(k, wish) {
    const known = (spot) => Math.min(...[...k.been, ...k.home ? [k.home] : []].map(old => away(old, spot))); // blocks from the nearest place it knows
    const fresh = (spot) => known(spot) >= NEAR;
    // people leave no trees and no cows
    const left = !['wood', 'food'].includes(wish.id) && k.seen.filter(({ name, at }) => LEFT.includes(name) && known(at) >= (k.home && away(at, k.home) < NEAR ? NEAR : 6)).sort((a, b) => away(a.at, k.at) - away(b.at, k.at))[0];
    if (left) return { say: `Somebody left a ${left.name.replaceAll('_', ' ')} there. I go and see.`, name: 'goTo', params: { target: { block_loc: left.at }, closeness: 3 } };
    // with nothing new in view, on past what is least known, and not to and fro
    const all = k.view.length ? k.view : k.seen;
    // nobody walks to the top of a tree or up a cliff when there is anything else
    const level = all.filter(({ name, at }) => !ALOFT.test(name) && Math.abs(at[1] - k.at[1]) <= CLIMB);
    const things = level.length ? level : all;
    const [far] = things.some(({ at }) => fresh(at)) ? things.filter(({ at }) => fresh(at)).sort((a, b) => away(b.at, k.at) - away(a.at, k.at)) : things.toSorted((a, b) => known(b.at) - known(a.at));
    if (!far) return { say: 'I look around.', name: 'lookAt', params: { target: { block_loc: [k.at[0] - 30, k.at[1] + 1, k.at[2]] } } };
    const flat = Math.hypot(far.at[0] - k.at[0], far.at[2] - k.at[2]) || 1;
    const go = Math.min(FAR[1], Math.max(FAR[0], flat));
    // on the way there the ground is about in between
    const height = k.at[1] + Math.round((far.at[1] + 1 - k.at[1]) * Math.min(1, go / flat));
    const point = [k.at[0] + Math.round((far.at[0] - k.at[0]) * go / flat), height, k.at[2] + Math.round((far.at[2] - k.at[2]) * go / flat)];
    return { say: 'I try somewhere else.', name: 'goTo', params: { target: { block_loc: point }, closeness: 4 } };
}

/**
 * Along the lanterns it has seen away from its house, and on past the last one, until it stands at what is left of a mine: nobody lights a
 * path for nothing. Null when it saw none, or was there. Only the nearest lantern is ever told, so the next one shows up on the way.
 */
function followLanterns(k) {
    const was = (spot, within) => [...k.been, k.at].some(old => away(old, spot) <= within);
    const mine = k.seen.filter(({ name }) => OF_MINES.includes(name)).sort((a, b) => away(a.at, k.at) - away(b.at, k.at));
    if (mine.some(({ at }) => was(at, 4))) return null;
    const lanterns = k.seen.filter(({ name }) => name === 'lantern').sort((a, b) => away(b.at, k.home) - away(a.at, k.home));
    const [last] = lanterns;
    if (!last || away(last.at, k.home) < NEAR) return null;
    const say = 'Somebody lit a path with lanterns. It may lead to an old mine.';
    if (mine.length) return { say: `${say} There is a ${mine[0].name}.`, name: 'goTo', params: { target: { block_loc: mine[0].at }, closeness: 3 } };
    if (!was(last.at, 6)) return { say: `${say} I follow it.`, name: 'goTo', params: { target: { block_loc: last.at }, closeness: 3 } };
    const before = lanterns.find(({ at }) => away(at, last.at) >= 6)?.at ?? k.home;
    const flat = Math.hypot(last.at[0] - before[0], last.at[2] - before[2]) || 1;
    const on = (i) => Math.round(last.at[i] + (last.at[i] - before[i]) * 24 / flat);
    const point = [on(0), last.at[1], on(2)];
    // it went on from there once and saw no other
    if (k.been.some(old => Math.hypot(old[0] - point[0], old[2] - point[2]) <= 10)) return null;
    return { say: `${say} I go on past the last one.`, name: 'goTo', params: { target: { block_loc: point }, closeness: 4 } };
}

/** Where to stand for another try of what did not work: next to the table or the furnace, or on other ground. */
function closer(k, wish, { name, params }) {
    const station = name === 'smeltItem' ? 'furnace' : name === 'craftRecipe' && RECIPES[params.recipe_name] && !RECIPES[params.recipe_name].hand ? 'crafting_table' : null;
    const spot = station && k.near(station, 16);
    if (spot) return { say: `I go closer to the ${station.replace('_', ' ')}.`, name: 'goTo', params: { target: { block_loc: spot.at }, closeness: 2 } };
    if (name !== 'placeHere') return null;
    const [other] = k.view.filter(({ at }) => away(at, k.at) >= 6 && away(at, k.at) <= FAR[0]).sort((a, b) => away(a.at, k.at) - away(b.at, k.at));
    return other ? { say: 'There is no room here.', name: 'goTo', params: { target: { block_loc: other.at }, closeness: 3 } } : elsewhere(k, wish);
}

const FOUND_OUTSIDE = ['wood', 'stone', 'food', 'light', 'iron'];

/** The first wish that is open, from the one it is at. */
function wishOf(k) {
    const from = Math.max(0, ORDER.indexOf(k.now));
    return WISHES.slice(from).find(wish => !k.lost.has(wish.id) && !k.stuck(wish.id) && (k.tries[wish.id] ?? 0) < limitOf(wish.id) && !wish.is(k)) ?? null;
}
// a thing to craft takes a step for each of its parts
const limitOf = (id) => ['tools', 'better', 'torches', 'furnace', 'sword'].includes(id) ? 10 : id === 'eat' ? 5 : TRIES;

const block = ({ name, params }) => '```command\n' + JSON.stringify(params ? { name, params } : { name }) + '\n```';

/** The answer to a request of the bot, which has played for so many seconds. */
export function answer(system, turns, seconds = 0) {
    const k = knowledge(system, turns);
    const goal = split(turns)[1].match(/^Goal: "([^"]*)"/m)?.[1] ?? turns.match(/You are self-prompting with the goal: '([^']*)'/)?.[1];
    if (!goal) return 'I have nothing to do.';
    const start = k.home ? '' : `I start at (${k.at.join(', ')}). That is home. `;
    k.home ??= k.at;
    const wish = wishOf(k);
    if (!wish) return `${start}I am ready for the night. ${block({ name: 'endGoal' })}`;
    const notes = k.fresh.slice(0, 2).map(({ name, at }) => `I see ${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name} at (${at.join(', ')}). `).join('');
    // what did not do here is tried elsewhere
    const { last } = k;
    const tries_it = last?.wish === wish.id && !last.search;
    if (wish.id === 'iron' && seconds >= PATIENCE && !k.count('raw_iron') && !k.count('iron_ingot') && (tries_it || !k.view.some(({ name }) => name === 'iron_ore'))) {
        const path = followLanterns(k);
        if (path) return `${start}${wish.says} ${path.say} ${notes}${block({ name: path.name, params: path.params })}`;
    }
    if (FOUND_OUTSIDE.includes(wish.id) && tries_it) {
        const { say, ...command } = elsewhere(k, wish);
        return `${start}${wish.says} ${say} ${notes}${block(command)}`;
    }
    if (k.to_hand && k.can('equip')) return `${start}${wish.says} ${notes}${block({ name: 'equip', params: { item_name: k.to_hand } })}`;
    const next = wish.next(k);
    const other = WORK.includes(next.name) && !last?.search && last?.name !== 'equip' && k.asked(wish.id, next) ? closer(k, wish, next) : null;
    return other ? `${start}${wish.says} ${other.say} ${notes}${block({ name: other.name, params: other.params })}` : `${start}${wish.says} ${notes}${block(next)}`;
}

/** Its notes, when the bot asks for a shorter conversation. */
export function shorten(prompt) {
    const old = prompt.match(/Old Memory: '([\s\S]*?)'\nRecent conversation:/)?.[1] ?? '';
    const recent = prompt.match(/Recent conversation: ?\n([\s\S]*)\nSummarize your old memory/)?.[1] ?? '';
    const k = knowledge('', `${recent}\n${NOW}\nYour notes: ${old}\nYou: health`);
    const spot = (at) => `(${at.join(', ')})`;
    const nearest = new Map();
    // of each kind the last two: more would push out what matters
    for (const one of k.seen) if (WORTH.test(one.name)) nearest.set(one.name, [...nearest.get(one.name) ?? [], one].slice(-2));
    // but of lanterns the furthest, which show where a path leads
    if (k.home && nearest.has('lantern')) nearest.set('lantern', k.seen.filter(({ name }) => name === 'lantern').sort((a, b) => away(a.at, k.home) - away(b.at, k.home)).slice(-2));
    const tried = Object.entries(k.tries);
    const lost = [...new Set([...k.lost, ...ORDER.filter(k.stuck), ...tried.filter(([id, count]) => count >= limitOf(id) && id !== k.now).map(([id]) => id)])];
    const did = [...new Set(k.did.map(({ name }) => name).filter(name => ['viewChest', 'takeFromChest', 'putInChest', 'digDown', 'goToSurface'].includes(name)))];
    return [`${k.home ? `Home at ${spot(k.home)}. ` : ''}Now: ${k.now ?? 'nothing'}. ${LOST}: ${lost.join(', ') || 'nothing'}. Tried: ${tried.map(([id, count]) => `${id} ${count}`).join(', ') || 'nothing'}. Did: ${did.join(', ') || 'nothing'}.`,
        ...[...nearest.values()].flat().map(({ name, at }) => `- ${name} at ${spot(at)}`), ...k.been.slice(-6).map(at => `- was at ${spot(at)}`)].join('\n');
}

const text = (content) => typeof content === 'string' ? content : (content ?? []).map(part => part.text ?? '').join('');
/** The conversation as one text. */
export const talkOf = (messages) => messages.map(({ content }) => text(content)).join('\n');

/** An answer to {messages}, as a model gets them, after so many seconds of play. */
export function decide(messages, seconds = 0) {
    const [first, ...turns] = messages;
    const system = text(first.content);
    return system.includes('Update your memory by compacting') ? shorten(system) : answer(system, talkOf(turns), seconds);
}

// seconds it takes to think, one after the other. Made up: only quick questions about creatures were ever measured
const PAUSES = [4.1, 3.2, 5.4, 3.7, 4.8, 3.0, 5.9, 4.4, 3.5, 5.1];

/**
 * Answers on 127.0.0.1 as LM Studio would.
 * @param {(event: {kind, wall, text, data}) => void} tell - is told of every question and answer.
 * @param {number} [faster] - divides the pauses, for tests.
 * @param {(messages: Object[]) => Promise<{text, by, failed, times}>} [think] - the real model in place of the stand-in, see claude.js.
 * @returns {Promise<{url, close}>}
 */
export async function serve(tell, { port = 0, faster = 1, think = null } = {}) {
    let asked = 0;
    let first = null; // when it was asked for the first time
    const server = createServer((request, response) => {
        const parts = [];
        request.on('data', part => parts.push(part));
        const answer = async () => {
            const { messages, model } = JSON.parse(Buffer.concat(parts).toString());
            const kept = text(messages[0].content).includes('Update your memory by compacting');
            const pause = PAUSES[asked++ % PAUSES.length] / faster;
            const n = asked;
            const began = Date.now();
            first ??= began;
            // how the last task ended, which is why it is asked
            const [report] = split(text(messages.at(-1).content));
            if (!kept && messages.length > 2 && report) tell({ kind: 'report', wall: began, text: report, data: { n } });
            tell({ kind: 'question', wall: began, text: kept ? 'shorten the conversation' : 'what next', data: { n, messages: messages.length } });
            const { text: content, by, failed = null, times } = think ? await think(messages) : await sleep(pause * 1000, { text: decide(messages, (began - first) / 1000), by: 'stand-in' });
            const now = Date.now();
            // the bot hears that its brain is gone, and the film says why
            const said = failed ? `Claude gave no answer: ${failed}. Nobody decided in its place` : content.replace(/```command\n([\s\S]*?)\n```/, '$1');
            tell({ kind: 'answer', wall: now, text: said, data: { n, by, ...failed && { failed }, ...times && { times }, made_up: !think, seconds: think ? (now - began) / 1000 : pause }, raw: content });
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ id: String(n), object: 'chat.completion', model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }] }));
        };
        // nothing that goes wrong with one answer may end the day, and with it what was asked before
        request.on('end', () => {
            answer().catch(error => {
                console.error(error);
                if (!response.headersSent) response.writeHead(500);
                response.end();
            });
        });
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
    });
    return { url: `http://127.0.0.1:${server.address().port}/v1`, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}
