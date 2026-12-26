// Says in plain words what a test is about and what the bot does, for someone who does not read code.

import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const own_root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

// topics of branches that do not say it themselves yet. What a test says always comes first
const TOPICS = {
    afloat: 'The bot swims, dives and gets out of the water without drowning',
    orders: 'The bot does what the owner says about creatures: attack, leave alone, keep away',
    passing: 'The bot looks around and hits things while it runs past them',
    players: 'The bot follows, waits for, gives things to and trades with other players',
    see_all: 'The bot plays with the setting in which it may see through walls',
    tunnel: 'The bot runs through low tunnels as fast as a skilled player',
    use: 'The bot uses things in the world: buttons, levers, animals',
};

const SCRIPTS = {
    'fights.js': 'The bot fights creatures, or gets away from them, and has to stay alive',
    'screens.js': 'The bot works in inventory screens, chests and furnaces, and no item may be lost',
    'terrain.js': 'The bot walks 100 blocks over hills and rivers it has never seen',
    'look_around.js': 'The bot looks around, and its head should move like a person\'s',
    'digging.js': 'The bot digs, and its hand and view should move like a person\'s',
    'film_passing.js': 'A film of the bot looking and hitting while it runs past',
    'film_tunnel.js': 'A film of the bot running through a low tunnel',
    'ten_trips.js': 'The bot goes the same way ten times, to see how much it differs',
    'ground_race.js': 'The bot runs the same way in different styles, to find the fastest',
};

const FIGHTS = {
    three_zombies: 'three zombies at once', zombie_skeleton: 'a zombie and a skeleton together', zombie_creeper: 'a zombie and a creeper together',
    flee: 'half dead against four zombies, it has to run', hit_once: 'one blow and no more', looks: 'what it can tell about a creature by looking',
    run_away: 'running from three zombies', keep_away: 'holding a zombie off without a blow', bow_held: 'not shooting when a villager is in the way',
    lake_bow: 'with a bow in deep water', from_behind: 'hit from behind', own_slot: 'the owner takes over while the bow is drawn', beside: 'a villager stands right beside the fight',
    river_creeper: 'a creeper in a river', river_flee: 'out of a river, away from two zombies', behind: 'one in front and one from behind', room: 'in a closed room with no way out',
    fenced: 'cows behind fences', pen: 'one cow out of a pen', too_many: 'asked for three where there is one', named: 'reading a creature\'s name', behind_shield: 'behind a shield while a skeleton shoots',
    spare: 'pets, villagers and golems must not be hit', enderman: 'an enderman nearby must stay calm', owner: 'the owner takes over in the middle of a fight',
};
const KIT = { sword: 'with a sword', shield: 'with sword and shield', bow: 'with a bow', crossbow: 'with a crossbow', fists: 'with bare hands' };

const spaced = (name) => String(name).replace(/\.\d+$/, '').replaceAll(/[_-]+/g, ' ').trim(); // "trunk.1" is one way to build the course "trunk"
const capital = (text) => text ? text[0].toUpperCase() + text.slice(1) : text;
const list = (parts) => parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;

export function fightWords(name) {
    const [kind, when, kit] = name.split(':');
    if (kit) return `a ${kind} ${when === 'day' ? 'by day' : 'at night'} ${KIT[kit] ?? spaced(kit)}`;
    return FIGHTS[name] ?? spaced(name);
}

// what checks the tools the tests are made with, and says nothing about how the bot plays
const TOOLS = new Set(['measure.js', 'pretend.js', 'crowd.js']);

const topic_files = new Map(); // file: {at, about, tool}

/** What a topic says of itself, {about, tool}, in the branch that runs it or in ours. */
function topicWords(name, root) {
    if (!/^\w+$/.test(name)) return {};
    for (const folder of [root, own_root]) {
        if (!folder) continue;
        const file = path.join(folder, 'tests/client/topics', `${name}.js`);
        try {
            if (!existsSync(file)) continue;
            const at = statSync(file).mtimeMs;
            if (topic_files.get(file)?.at !== at) {
                const text = readFileSync(file, 'utf8');
                const found = text.match(/^export const about = (['"`])(.*)\1;/m);
                topic_files.set(file, { at, about: found ? found[2].replaceAll(/\\(.)/g, '$1') : null, tool: /^export const tool = true/m.test(text) });
            }
            if (topic_files.get(file).about) return topic_files.get(file);
        } catch { /* another computer's folder */ }
    }
    return { about: TOPICS[name] };
}

/** What a command tests: {about, parts, each}, parts being the names of what it goes through, if that can be
 * told, and each what puts such a name in words when there is one check for each. vague is set when the command says nothing,
 * tool when it checks the tools and not the bot, and every when it goes through all there is. */
export function commandWords(command = [], root = null) {
    const words = command.join(' ').split(/\s+/).filter(word => word);
    const at = words.findIndex(word => /\.m?js$/.test(word) && !/node_modules/.test(word));
    const script = at < 0 ? null : words[at].replaceAll('\\', '/');
    const is_client = words.includes('test:client') || /client\/run\.js$/.test(script ?? '');
    const rest = is_client ? words.slice((words.indexOf('test:client') >= 0 ? words.indexOf('test:client') : at) + 1) : words.slice(at + 1);
    // the values of options are no names
    const names = rest.filter((word, i) => !word.startsWith('-') && !(rest[i - 1]?.startsWith('--') && rest[i - 1] !== '--'));
    if (is_client) {
        if (!names.length) return { about: 'The bot plays in the real game, on every subject one after the other', parts: [], every: true };
        const all = names.map(name => ({ name, ...topicWords(name, root) }));
        const tool = all.every(topic => topic.tool);
        // of several, the first that is about the bot
        const first = all.find(topic => topic.about && !topic.tool) ?? all[0];
        const more = names.length - 1;
        return { about: `${first.about ?? `The bot in the real game: ${spaced(first.name)}`}${more ? `. And ${more} other subject${more > 1 ? 's' : ''}` : ''}`, parts: names, tool };
    }
    if (/courses\/run\.js$/.test(script ?? '')) {
        const courses = (rest[rest.indexOf('--courses') + 1] ?? '').split(',');
        const against = rest.includes('--candidates') && rest[rest.indexOf('--candidates') + 1]?.split(',').length;
        const which = rest.includes('--courses') ? `: ${list(courses.map(spaced))}` : '';
        return { about: against > 1 ? `${against} versions of the bot play the same practice courses, to see which is better${which}` : `The bot plays practice courses, and gets a score for each${which}`, parts: rest.includes('--courses') ? courses : [] };
    }
    if (withoutGame(command)) return { about: 'Many small checks of how the bot thinks, without a game', parts: [], tool: true };
    const base = script?.split('/').at(-1);
    if (TOOLS.has(base)) return { about: 'The tools for the tests are checked', parts: [], tool: true };
    if (base === 'fights.js') return { about: names.length && names.length < 4 ? `The bot fights: ${list(names.map(fightWords))}` : SCRIPTS[base], parts: names, each: fightWords };
    if (base === 'screens.js') return { about: SCRIPTS[base], parts: names, each: spaced };
    if (SCRIPTS[base]) return { about: SCRIPTS[base], parts: names };
    return { about: base ? `Runs "${spaced(base.replace(/\.m?js$/, ''))}"` : words.length ? 'Runs a command of its own' : 'What it runs is not known yet', parts: [], vague: true };
}

/** Whether a command starts no game, so that there is nothing to see. */
export function withoutGame(command = []) {
    const text = command.join(' ').replaceAll('\\', '/');
    if (/test:client|tests\/client|client-mod|gradlew/.test(text)) return false;
    if (/\bnpm (run )?test\b(?!:)|--test\b|\beslint\b|tests\/(unit|sim)/.test(text)) return true;
    return false;
}

const thing = (target) => typeof target === 'string' ? spaced(target) : !target ? 'something'
    : target.block_type ? `the ${spaced(target.block_type)}` : target.entity_type ? `the ${spaced(target.entity_type)}` : target.player ? target.player
        : target.block_loc ? 'a place' : 'a creature';

const TASKS = {
    goTo: ({ target }) => `goes to ${thing(target)}`,
    goToCoordinates: () => 'goes to a place',
    lookAt: ({ target }) => `looks at ${thing(target)}`,
    collectBlocks: ({ type, num }) => `collects ${num > 1 ? `${num} ` : ''}${spaced(type)}`,
    consume: ({ item_name }) => `eats or drinks ${spaced(item_name)}`,
    placeHere: ({ type }) => `places ${spaced(type)}`,
    equip: ({ item_name }) => `takes ${spaced(item_name)}`,
    discard: () => 'throws things away',
    craftRecipe: ({ recipe_name, num }) => `crafts ${num > 1 ? `${num} times ` : ''}${spaced(recipe_name)}`,
    viewChest: () => 'looks into a chest',
    takeFromChest: () => 'takes things out of a chest',
    putInChest: () => 'puts things in a chest',
    smeltItem: ({ item_name }) => `smelts ${spaced(item_name)}`,
    clearFurnace: () => 'empties a furnace',
    attack: ({ target }) => `fights ${thing(target)}`,
    attackPlayer: () => 'fights a player',
    hitOnce: ({ target }) => `hits ${thing(target)} once`,
    shoot: ({ target }) => `shoots at ${thing(target)}`,
    raiseShield: () => 'holds up its shield',
    keepAway: ({ target }) => `keeps away from ${thing(target)}`,
    flee: () => 'runs away',
    moveAway: () => 'moves away',
    follow: ({ player, target }) => `follows ${player ?? thing(target)}`,
    stay: () => 'stays where it is',
    givePlayer: ({ player }) => `gives something to ${player ?? 'a player'}`,
};

/** What a task is, as "goes to the gold block". */
export function taskWords(task) {
    if (!task) return null;
    try {
        return TASKS[task.name]?.(task.params ?? {}) ?? spaced(task.name.replaceAll(/([a-z])([A-Z])/g, '$1 $2')).toLowerCase();
    } catch {
        return spaced(task.name);
    }
}

const KEYS = { 'key.forward': 'W', 'key.left': 'A', 'key.back': 'S', 'key.right': 'D', 'key.jump': 'Space', 'key.sneak': 'Shift', 'key.sprint': 'Ctrl',
    'key.attack': 'Left button', 'key.use': 'Right button', 'key.pickItem': 'Middle button', 'key.inventory': 'E', 'key.drop': 'Q', 'key.swapOffhand': 'F', 'key.chat': 'T' };
/** The keys and buttons that are down, as they are called on a keyboard. */
export const keyWords = (down = []) => [...new Set(down.filter(name => name !== 'key.spectatorHotbar').map(name => KEYS[name] ?? name.replace(/^key\.(hotbar\.)?/, '')))];

/** What the body does, as the held keys show it. */
export function moveWords(down = []) {
    const has = (name) => down.includes(`key.${name}`);
    const words = [];
    if (has('attack')) words.push('hitting or digging');
    if (has('use')) words.push('using what it holds');
    if (has('forward') || has('left') || has('right')) words.push(has('sprint') ? 'running' : has('sneak') ? 'sneaking' : 'walking');
    else if (has('back')) words.push('walking backwards');
    else if (has('sneak')) words.push('crouching');
    if (has('jump')) words.push('jumping');
    return list(words);
}

const SCREENS = { TitleScreen: 'The game is ready, and the world is not yet open', LevelLoadingScreen: 'The world is loading', PauseScreen: 'The game is paused',
    InventoryScreen: 'In its inventory', ContainerScreen: 'In a chest', FurnaceScreen: 'In a furnace', CraftingScreen: 'At a crafting table', ChatScreen: 'Someone types in the chat', DeathScreen: 'The bot has died' };

/** What goes on at this moment, in one line. now is what the game shows, if it was asked. */
export function momentWords(run, now = null) {
    const { test, log } = run;
    const status = now?.status;
    const does = taskWords(now?.task);
    const moves = moveWords(status?.down);
    const told = test?.doing ?? test?.section ?? log?.section;
    if (status?.screen && SCREENS[status.screen] && !does) return SCREENS[status.screen];
    if (status && status.x === undefined) return 'The game is starting';
    if (does) return `The bot ${does}${moves ? `, ${moves}` : ''}`;
    if (moves && status?.bot) return `The bot is ${moves}${told ? `: ${told}` : ''}`;
    if (told) return capital(told);
    if (status) return null; // the player stands in the world, whatever the test says or not
    if (run.state === 'runs' && !test?.part) {
        const begun = log?.topics || log?.passed || log?.failed || log?.part || test?.section || Date.now() - run.started > 90000;
        return begun || !test && !log?.lines.length ? null : 'The game is starting';
    }
    return null;
}

/** Which part runs: {n, of, name, about, attempt}, or null. */
export function partWords(run) {
    const { test, log, parts, each } = run;
    if (test?.part) return test.part;
    if (log?.part) return log.part;
    // these write one check for each part, when it is over
    if (each && parts.length && log?.lines.length) {
        const n = Math.min(log.passed + log.failed + 1, parts.length);
        return { n, of: parts.length, name: each(parts[n - 1]) };
    }
    if (parts.length > 1 && log && (log.section || log.topics)) return { n: Math.min(log.topics + 1, parts.length), of: parts.length, name: null };
    return null;
}

/** How a run ended: {how: 'passed' | 'failed' | 'stopped' | 'scored' | 'unknown', reason}. */
export function outcome(run) {
    const told = run.test?.checks?.length ? run.test : run.log;
    const bad = (told?.checks ?? []).filter(({ ok }) => !ok);
    const failed = told?.failed ?? 0, passed = told?.passed ?? 0;
    const all = failed + passed;
    if (run.id.startsWith('old-') && run.code === null) return { how: 'unknown', reason: 'It ended. How it went is known only to the agent that ran it' };
    if (run.code === 75) return { how: 'stopped', reason: 'Not started, because too little memory or disk was free' };
    if (run.code === null || run.code === 130 || run.code === 143) return { how: 'stopped', reason: failed ? `Stopped before the end. ${failed} of ${all} checks had failed` : 'Stopped before the end' };
    // courses are scored: that some are not reached is a result, and no fault of the test
    if (run.code === 0 && failed) return { how: 'scored', reason: `${passed} of ${all} went well. Not: ${list([...new Set(bad.map(({ what }) => what))].slice(0, 3))}` };
    if (run.code === 0) return { how: 'passed', reason: all ? `All ${all === 1 ? 'was' : `${all} checks were`} as it should be` : 'It ended without a fault' };
    if (!bad.length) return { how: 'failed', reason: run.log?.errors ?? 'It broke off with an error' };
    const [first] = bad;
    return { how: 'failed', reason: `${failed} of ${all} checks failed. ${bad.length > 1 ? 'The first' : 'It'}: ${first.what}` };
}
