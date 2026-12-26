// How the bot looks around for things in a real client: how soon it is on them, how often it misses them, and how the head
// moves on the way. With --against it plays the skills of another commit too, on the same body and in the same game.
//
// Usage: node tests/client/look_around.js [--against main] [--speeds 270,220] [--rounds 1] [--film folder] [scene ...]
//
// --speeds plays each search at each of these speeds of the head (look_speed in human_limits.json), too.
//
//   block, chest, ore, tree, cow   one at each of 12 directions
//   exact               the same for a block that it is asked to look at, so that the crosshair goes onto it
//   nothing             a whole circle for what is not there
//   passes              how many single blocks cross the screen and leave it unnoticed, by how far away they are
//   notice              how many of twelve blocks around it are noticed while the head goes round
//   owner               the owner takes over at 20 random moments of a sweep, and lets it go on
//   delay               how many frames the head turns on after a state before it obeys what is asked on that state. Only when named
//   film                pictures for a film of chest, ore, tree and cow, or of --things chest,ore, into the folder --film. Only when named.
//                       With CLIENT_TEST_GPU=1 or a window, or there are few of them
//
// The numbers go to client-mod/run/dev/look_around/, a file for each scene.

import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { ClientBody } from '../../src/body/client_body.js';
import { ClientLink } from '../../src/body/client_link.js';
import { WorldMemory } from '../../src/body/memory.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { check, count, killAll, seconds, section, sleep, until } from './lib/checks.js';
import { KEY, driver, endGame, focus, newWorld, pace, press, release, removeWorld, server, startGame, status } from './lib/game.js';
import { RELAY_PORT, game, mod, removeTemp, root, token } from './lib/places.js';
import { about, part, watchRunner } from './lib/wall.js';

const args = process.argv.slice(2);
const option = (name, value) => args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : value;
const against = option('--against', null);
const rounds = Number(option('--rounds', 1));
const film = option('--film', null);
const things = option('--things', 'chest,ore,tree,cow').split(',');
const speeds = option('--speeds', '').split(',').filter(speed => speed);
const chosen = args.length ? args : ['block', 'chest', 'ore', 'tree', 'cow', 'exact', 'nothing', 'passes', 'notice', 'owner'];
const results = path.join(game, 'look_around');

const HOME = [0.5, -60, 0.5];
const DIRECTIONS = 12;
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

// ---- the skills, of this worktree and of another commit ----

async function skillsIn(folder, now = false, to_go = now) {
    const skill = async (name) => await import(pathToFileURL(path.join(folder, 'src/body/skills', name)).href);
    const [{ find, settle }, { search }, { aim }] = [await skill('look.js'), await skill('container.js'), await skill('hands.js')];
    // before, a search ended with the crosshair on the thing. Now it ends when the thing is well on the screen
    return {
        async find(ctx, { target, range }) {
            ctx.run.found = await find(ctx, target, range, to_go);
            ctx.run.known = Date.now();
            if (now) await settle(ctx);
        },
        async exact(ctx, { target, range }) { ctx.run.found = await find(ctx, target, range); },
        async search(ctx, { name }) {
            const [place] = await search(ctx, [name]);
            ctx.run.known = Date.now();
            if (place && now) await settle(ctx);
            else if (place) await aim(ctx, place.point);
            else ctx.fail('There is none.');
            ctx.run.found = place;
        },
    };
}

function otherSkills() {
    const folder = path.join(mod, 'run/look_around_against');
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    const has_limits = !spawnSync('git', ['cat-file', '-e', `${against}:human_limits.json`], { cwd: root }).status;
    const packed = spawnSync('git', ['archive', against, 'src', 'package.json', ...has_limits ? ['human_limits.json'] : []], { cwd: root, maxBuffer: 1e9 });
    const tar = spawnSync('tar', ['-x'], { cwd: folder, input: packed.stdout });
    if (packed.status || tar.status) throw new Error(`Cannot get ${against}: ${packed.stderr}${tar.stderr}`);
    return skillsIn(folder, has_limits); // with those a search ended as now
}

const NOWS = speeds.length ? speeds.map(speed => `eyes${speed}`) : ['now'];
const WAYS = against ? ['before', ...NOWS] : NOWS;
const NOW = NOWS.at(-1);
const isNow = ({ way }) => way !== 'before';

/** The numbers of the person for one way, which are read at each look. */
function setLimits(way) {
    if (!way.startsWith('eyes')) return delete process.env.MINDCRAFT_LIMITS;
    const file = path.join(results, `limits-${way}.json`);
    const { person } = JSON.parse(readFileSync(path.join(root, 'human_limits.json'), 'utf8'));
    mkdirSync(results, { recursive: true });
    writeFileSync(file, JSON.stringify({ person: { ...person, look_speed: Number(way.slice(4)) } }));
    process.env.MINDCRAFT_LIMITS = file;
}
const tasks = {};

const link = new ClientLink({ port: RELAY_PORT, token });
const body = new ClientBody(link);
const runner = new TaskRunner(body, tasks);
watchRunner(runner);

// ---- how the head moved ----

const WINDOW = 50; // ms over which a speed is taken, since a frame moves by whole pixels

/** What the head did between its first and its last movement. */
function movement({ frames }) {
    const at = [];
    for (let i = 0; i < frames.length; i += 3) at.push({ ms: frames[i] - frames[0], yaw: at.length ? at.at(-1).yaw + wrap(frames[i + 1] - at.at(-1).yaw) : frames[i + 1], pitch: frames[i + 2] });
    const moves = at.map((now, i) => i > 0 && (now.yaw !== at[i - 1].yaw || now.pitch !== at[i - 1].pitch));
    const first = moves.indexOf(true), last = moves.lastIndexOf(true);
    if (first < 0) return { begins: 0, ends: 0, turned: 0, top: 0, stops: 0, past: 0, at };
    let top = 0, stops = 0, slow_since = null, turned = 0;
    for (let i = first, from = first; i <= last; i++) {
        turned += Math.abs(at[i].yaw - at[i - 1].yaw);
        while (at[i].ms - at[from].ms > WINDOW) from++;
        if (at[i].ms - at[from].ms < WINDOW / 2) continue;
        const speed = Math.hypot(at[i].yaw - at[from].yaw, at[i].pitch - at[from].pitch) / (at[i].ms - at[from].ms) * 1000;
        top = Math.max(top, speed);
        // turning back is over in a moment, and is no stop. Nor is coming to rest at the end
        if (speed < 20) slow_since ??= at[i].ms;
        else {
            if (slow_since !== null && at[i].ms - slow_since > 60 && slow_since > at[first].ms + 100) stops++;
            slow_since = null;
        }
    }
    const end = at[last], way = Math.sign(at.slice(first, last + 1).reduce((most, { yaw }) => Math.abs(yaw - at[first].yaw) > Math.abs(most) ? yaw - at[first].yaw : most, 0));
    const past = Math.max(0, ...at.slice(first, last + 1).map(({ yaw }) => (yaw - end.yaw) * way));
    return { begins: at[first].ms, ends: end.ms, turned, top, stops, past, at };
}

// ---- scenes ----

const home = async (yaw = 0) => {
    await runner.release(); // or the head would go back to what was aimed at last
    await server(`tp @a ${HOME.join(' ')} ${yaw} 0`);
    await sleep(350);
};

/** The bot has never seen anything, and the game's own list of what it told is of no use then. */
const forget = () => {
    const { place_name } = body.memory;
    body.memory = new WorldMemory();
    if (place_name) body.memory.enter(...JSON.parse(place_name));
};

async function play(name, params) {
    setLimits(name.split(' ')[0]);
    let eyes = null;
    const onLooked = (what) => { eyes = what; };
    body.on('looked', onLooked);
    await driver('motion');
    const began = Date.now();
    const run = runner.run(name, params);
    const task = runner.current;
    const { status: end, message } = await run;
    body.off('looked', onLooked);
    const motion = movement(await driver('motion'));
    if (Math.abs(wrap(motion.at[0].yaw)) > 2) throw new Error(`It began at ${motion.at[0].yaw} degrees and not at 0.`);
    await driver('focus_event', { focused: false }); // the real mouse passing over the window would stop it
    if (end === 'interrupted') throw new Error(`Someone used the window: ${message}`);
    return { found: task?.found ?? null, known: task?.known ? task.known - began : null, eyes, message, ...motion };
}

/** Notes the way of the head from now on, and whether what stands in a direction crosses the screen and leaves it before it is told. */
function watchPassing(at, isTold) {
    const to = Math.atan2(HOME[0] - at[0] - 0.5, at[2] + 0.5 - HOME[2]) * 180 / Math.PI;
    let was_in = false, went_by = false;
    const onState = ({ yaw }) => {
        if (isTold()) return;
        const off = Math.abs(wrap(to - yaw));
        if (off < 48) was_in = true; // the edge is at 51
        else if (off > 54 && was_in) went_by = true;
    };
    body.on('state', onState);
    return () => {
        body.off('state', onState);
        return went_by;
    };
}

const THINGS = {
    block: { put: (at) => `setblock ${at.join(' ')} gold_block`, away: (at) => `setblock ${at.join(' ')} air`, task: 'find', params: { target: { block_type: 'gold_block' }, range: 64 } },
    chest: { put: (at) => `setblock ${at.join(' ')} chest`, away: (at) => `setblock ${at.join(' ')} air`, task: 'search', params: { name: 'chest' } },
    cow: { put: ([x, y, z]) => `summon cow ${x + 0.5} ${y} ${z + 0.5} {NoAI:1b,Silent:1b}`, away: () => 'tp @e[type=cow] 0 -200 0', task: 'find', params: { target: { entity_type: 'cow' }, range: 64 } },
};

const ground = ([x, , z]) => `${x - 1} -60 ${z - 1} ${x + 1} -57 ${z + 1}`;
THINGS.ore = { put: ([x, y, z]) => [`fill ${ground([x, y, z])} stone`, `setblock ${Math.abs(x) > Math.abs(z) ? `${x - Math.sign(x)} -59 ${z}` : `${x} -59 ${z - Math.sign(z)}`} iron_ore`],
    away: (at) => `fill ${ground(at)} air`, task: 'find', params: { target: { block_type: 'iron_ore' }, range: 64 } };
THINGS.tree = { put: ([x, y, z]) => [`fill ${x - 1} -57 ${z - 1} ${x + 1} -56 ${z + 1} oak_leaves[persistent=true]`, `fill ${x} -60 ${z} ${x} -57 ${z} oak_log`],
    away: ([x, , z]) => `fill ${x - 1} -60 ${z - 1} ${x + 1} -56 ${z + 1} air`, task: 'find', params: { target: { block_type: 'oak_log' }, range: 64 } };
const commands = async (lines) => { for (const line of [lines].flat()) await server(line); };

THINGS.exact = { ...THINGS.block, task: 'exact' };

const middleOf = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
const inWords = (list, digits = 0) => list.length ? `${middleOf(list).toFixed(digits)} (${Math.min(...list).toFixed(digits)} to ${Math.max(...list).toFixed(digits)})` : 'none';

function report(name, rows) {
    for (const way of WAYS) {
        const all = rows.filter(row => row.way === way);
        for (const [where, some] of [['in view at first', all.filter(row => row.in_view)], ['out of view', all.filter(row => !row.in_view)]]) {
            const hit = some.filter(row => row.found);
            if (!some.length) continue;
            console.log(`      ${way.padEnd(6)} ${name}, ${where}: found ${hit.length} of ${some.length}; seconds until the head rests ${inWords(hit.map(row => row.ends / 1000), 2)}; ` +
                `stops ${some.reduce((sum, row) => sum + row.stops, 0)}; top speed ${inWords(some.map(row => row.top))}; ran past ${inWords(hit.map(row => row.past))}; rests ${inWords(hit.map(row => row.off))} degrees beside it, on the side it turned to when above 0: ${inWords(hit.map(row => row.lies))}; known after ${inWords(hit.map(row => row.known / 1000), 2)} s; ` +
                `turned back over 3 degrees ${hit.filter(row => row.back > 3).length} of ${hit.length}; looks a second ${inWords(hit.filter(row => row.eyes).map(row => row.eyes.looks / row.eyes.ended * 1000), 1)}; told ${inWords(some.filter(row => row.late !== null).map(row => row.late))} degrees after it came into view; turned ${inWords(some.map(row => row.turned))}`);
        }
    }
    mkdirSync(results, { recursive: true });
    writeFileSync(path.join(results, `${name}.json`), JSON.stringify(rows));
}

async function around(name) {
    const { put, away, task, params } = THINGS[name];
    const rows = [];
    for (let round = 0; round < rounds; round++) {
        for (let i = 0; i < DIRECTIONS; i++) {
            const order = (i + round) % 2 ? WAYS : WAYS.toReversed();
            for (const way of order) {
                // each at a place of its own, near and far
                const angle = i * 360 / DIRECTIONS + 15, far = 5 + (i * 5 + round * 3) % 16 + 2 * WAYS.indexOf(way);
                const at = [Math.floor(0.5 - Math.sin(angle * Math.PI / 180) * far), -60, Math.floor(0.5 + Math.cos(angle * Math.PI / 180) * far)];
                await home();
                forget(); // and not later: what is in view is told only once
                let told = null;
                const onSeen = ({ event, types, entities }) => {
                    if (event === 'seen' && told === null && (types.some(type => type.name === params.name || type.name === params.target?.block_type) || entities?.some(({ type }) => type === params.target?.entity_type))) told = body.state.yaw;
                };
                link.on('event', onSeen);
                await commands(put(at));
                await sleep(350);
                const passing = watchPassing(at, () => told !== null);
                const { at: path_of_head, ...row } = await play(`${way} ${task}`, params);
                const end = path_of_head.at(-1);
                const off = Math.abs(wrap(Math.atan2(HOME[0] - at[0] - 0.5, at[2] + 0.5 - HOME[2]) * 180 / Math.PI - end.yaw));
                const went_by = passing();
                link.off('event', onSeen);
                // how far the head had turned on, when it was told, since the edge of the view came to the thing
                const late = told === null ? null : 51 - Math.abs(wrap(end.yaw - told));
                const turned_to = Math.sign(path_of_head.reduce((most, { yaw }) => Math.abs(yaw) > Math.abs(most) ? yaw : most, 0));
                const lies = wrap(Math.atan2(HOME[0] - at[0] - 0.5, at[2] + 0.5 - HOME[2]) * 180 / Math.PI - end.yaw) * (turned_to || 1);
                const back = Math.max(...path_of_head.map(({ yaw }) => yaw * turned_to)) - end.yaw * turned_to;
                rows.push({ way, angle, far, late, went_by, in_view: Math.abs(wrap(angle)) < 51, off, lies, back, ...row, head: path_of_head.map(({ ms, yaw, pitch }) => [ms, yaw, pitch]) });
                await commands(away(at));
            }
        }
    }
    report(name, rows);
    const now = rows.filter(isNow);
    check(`${name}: found in every direction`, now.every(row => row.found), now.filter(row => !row.found).map(row => `${row.angle} degrees, ${row.far} away`).join('; '));
    const most = name === 'exact' ? 3 : 37; // what was on the screen at first is not turned to
    check(`${name}: ${name === 'exact' ? 'the crosshair is on it' : 'it is well on the screen'} at the end`, now.every(row => !row.found || row.off < (row.in_view && name !== 'exact' ? 51 : most)), Math.max(...now.map(row => row.off)).toFixed(1));
    const missed = now.filter(row => row.went_by);
    check(`${name}: none crosses the screen unnoticed`, !missed.length, missed.map(row => `${row.angle} degrees, ${row.far} away`).join('; ') || undefined);
    // the head has come to rest before it turns back to one of those, or to one that comes into view at the very end
    check(`${name}: no stop on the way`, now.every(row => row.stops <= (row.turned > 300 ? 1 : 0)));
}

const ABOUT = {
    block: 'A gold block stands somewhere around the bot, and it looks around until it sees it',
    chest: 'A chest stands somewhere around the bot, and it looks around until it sees it',
    cow: 'A cow stands somewhere around the bot, and it looks around until it sees it',
    ore: 'An iron ore is in a rock somewhere around the bot, and it looks around until it sees it',
    tree: 'A tree stands somewhere around the bot, and it looks around until it sees it',
    exact: 'The bot is asked to look at a gold block, and looks right at it',
    nothing: 'What the bot looks for is not there, and it looks around once and stops',
    passes: 'One block stands somewhere behind the bot, and we count how often it crosses the screen and the bot does not notice it',
    notice: 'The bot looks around, and we count how much of what goes by it notices',
    owner: 'The owner takes over while the bot looks around, and the view has to stop at once',
    delay: 'The bot turns its head and we measure how soon it obeys',
    film: 'Pictures for a film of the bot looking around',
};

const SCENES = {
    block: () => around('block'),
    chest: () => around('chest'),
    ore: () => around('ore'),
    tree: () => around('tree'),
    cow: () => around('cow'),
    exact: () => around('exact'),

    async nothing() {
        const rows = [];
        for (let i = 0; i < 4 * rounds; i++) {
            for (const way of WAYS) {
                await home();
                forget();
                const row = await play(`${way} find`, { target: { block_type: 'beacon' }, range: 24 }); // further off it looks twice
                rows.push({ way, ...row, at: undefined, head: row.at.map(({ ms, yaw, pitch }) => [ms, yaw, pitch]) });
            }
        }
        for (const way of WAYS) {
            const some = rows.filter(row => row.way === way);
            console.log(`      ${way.padEnd(6)} a whole circle: seconds ${inWords(some.map(row => (row.ends - row.begins) / 1000), 2)}; stops ${some.map(row => row.stops).join(' ')}; top speed ${inWords(some.map(row => row.top))}; turned ${inWords(some.map(row => row.turned))}`);
        }
        await home();
        forget();
        const twice = await play(`${NOW} find`, { target: { block_type: 'beacon' }, range: 64 });
        console.log(`      ${NOW} when it can be far off, with the second look: seconds ${((twice.ends - twice.begins) / 1000).toFixed(2)}, turned ${twice.turned.toFixed(0)}, stops ${twice.stops}`);
        mkdirSync(results, { recursive: true });
        writeFileSync(path.join(results, 'nothing.json'), JSON.stringify(rows));
        const now = rows.filter(isNow);
        check('a circle with nothing there has no stop on the way', now.every(row => !row.stops));
    },

    /** One thing that is looked for, out of view at first. A person notices it as it comes onto the screen, and not after the whole circle. */
    async passes() {
        for (const [from, to] of [[4, 12], [12, 24], [24, 40]]) {
            const times = 16 * rounds, missed = [], seconds_each = [];
            let lost = 0;
            for (let i = 0; i < times; i++) {
                const angle = 60 + (i + Math.random()) / times * 240, far = from + Math.random() * (to - from);
                const at = [Math.floor(0.5 - Math.sin(angle * Math.PI / 180) * far), -60, Math.floor(0.5 + Math.cos(angle * Math.PI / 180) * far)];
                await home();
                forget();
                let told = false;
                const onSeen = ({ event, types }) => { if (event === 'seen' && types.some(({ name }) => name === 'gold_block')) told = true; };
                link.on('event', onSeen);
                await server(`setblock ${at.join(' ')} gold_block`);
                await sleep(200);
                const passing = watchPassing(at, () => told);
                const { found, ends, begins, turned, eyes, message } = await play(`${NOW} find`, { target: { block_type: 'gold_block' }, range: 64 });
                if (passing()) missed.push(Math.round(far));
                if (!found) {
                    lost++;
                    console.log(`      not found at ${angle.toFixed(0)} degrees, ${far.toFixed(1)} away: ${told ? 'told' : 'not told'}, turned ${turned.toFixed(0)} in ${((ends - begins) / 1000).toFixed(2)} s, eyes ${JSON.stringify(eyes)}: ${message}`);
                }
                seconds_each.push((ends - begins) / 1000);
                link.off('event', onSeen);
                await server(`setblock ${at.join(' ')} air`);
            }
            console.log(`      ${from} to ${to} blocks away: ${missed.length} of ${times} crossed the screen unnoticed${missed.length ? ` (${missed.join(', ')} away)` : ''}, ${lost} not found, seconds ${inWords(seconds_each, 2)}`);
            check(`${from} to ${to} blocks away: none crosses the screen unnoticed`, !missed.length, `${missed.length} of ${times}`);
        }
    },

    /** How much of what goes by is noticed: twelve things of their own kind around it, near and far, and a look for another. */
    async notice() {
        const colors = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'cyan', 'purple', 'blue', 'red'];
        for (const [from, to] of [[4, 12], [12, 24], [24, 40]]) {
            let seen = 0, all = 0, in_the_end = 0;
            const missed = [], ticks = [];
            for (let round = 0; round < 3 * rounds; round++) {
                const places = colors.map((color, i) => {
                    const angle = (i * 30 + 10 + Math.random() * 10) * Math.PI / 180, far = from + Math.random() * (to - from);
                    return [color, Math.floor(0.5 - Math.sin(angle) * far), -60, Math.floor(0.5 + Math.cos(angle) * far)];
                });
                await home();
                const told = new Map();
                let state = 0, still = 0;
                const onState = ({ aimed }) => { state++; if (aimed && !still && body.has_control) still = state; };
                const onSeen = ({ event, types }) => { if (event === 'seen') for (const { name } of types) if (name.endsWith('_wool') && !told.has(name)) told.set(name, state); };
                body.on('state', onState);
                link.on('event', onSeen); // before they are there, since what is in view is told only once
                for (const [color, ...at] of places) await server(`setblock ${at.join(' ')} ${color}_wool`);
                await sleep(200);
                still = 0;
                await play(`${NOW} find`, { target: { block_type: 'beacon' }, range: 64 });
                body.off('state', onState);
                link.off('event', onSeen);
                for (const [color, x, , z] of places) {
                    all++;
                    const at = told.get(`${color}_wool`);
                    if (at !== undefined) in_the_end++;
                    if (at !== undefined && at <= still) seen++;
                    else missed.push(`${color} ${Math.round(Math.hypot(x, z))} away${at === undefined ? '' : ', seen later'}`);
                    await server(`setblock ${x} -60 ${z} air`);
                }
                ticks.push(still);
            }
            console.log(`      ${from} to ${to} blocks away: ${seen} of ${all} noticed before the head first came to rest, ${in_the_end} in the end. ${missed.join('; ')}`);
        }
    },

    async owner() {
        const late = [], speeds = [], after = [];
        let went_on = 0;
        const times = 20;
        await home();
        for (let i = 0; i < times; i++) {
            const thing = i % 2 === 1; // every other time it is stopped while it may already turn to something
            if (thing) await server('setblock 0 -60 -9 gold_block');
            await home();
            forget();
            runner.allow();
            const run = runner.run(`${NOW} find`, { target: { block_type: thing ? 'gold_block' : 'beacon' }, range: 64 });
            await until('the bot to play', async () => (await status()).bot, 5);
            await sleep(150 + Math.random() * 1000);
            await driver('focus_event', { focused: true });
            const { at: before } = movement(await driver('motion'));
            const since = before.findLast(({ ms }) => ms < before.at(-1).ms - 60) ?? before[0];
            speeds.push(Math.round(Math.abs(before.at(-1).yaw - since.yaw) / Math.max(1, before.at(-1).ms - since.ms) * 1000));
            await press(KEY.W);
            const { at: until_then } = movement(await driver('motion')); // the frames until the game had the key
            await release(KEY.W);
            const { status: end } = await run;
            await sleep(400);
            const { at: after_it } = movement(await driver('motion'));
            const moved = Math.max(...after_it.map(({ yaw, pitch }) => Math.hypot(yaw - after_it[0].yaw, pitch - after_it[0].pitch)));
            after.push(moved);
            const at = until_then;
            const last = at.findLastIndex((now, k) => k > 0 && (now.yaw !== at[k - 1].yaw || now.pitch !== at[k - 1].pitch));
            const now = await status();
            if (now.bot || now.down.length || end !== 'interrupted' && end !== 'done') throw new Error(`stop ${i + 1}: ${end}, bot ${now.bot}, held ${now.down}`);
            late.push(last < 0 ? 0 : at[last].ms);
            // and on at once: it begins anew and is not pulled to anything from before
            if (end !== 'interrupted') continue;
            const again = runner.resume();
            await sleep(80);
            await driver('focus_event', { focused: false });
            const { status: then } = await again;
            if (then === (thing ? 'done' : 'failed')) went_on++;
            else console.log(`      after stop ${i + 1} it went on and was ${then}`);
            if (thing) await server('setblock 0 -60 -9 air');
        }
        await server('setblock 0 -60 -9 air');
        console.log(`      ms from asking for the key until the last movement: ${late.join(' ')}`);
        console.log(`      degrees a second just before: ${speeds.join(' ')}`);
        check('the view stops at once when the owner takes over', after.every(degrees => degrees === 0), `at most ${Math.max(...after)} degrees after the game had the key, which took up to ${Math.max(...late)} ms`);
        check('and it can go on each time', went_on >= times * 0.5, `${went_on}`);
    },

    /** What the simulated head in tests/unit has to copy. Letting go of the controls stops the head in the frame that hears of it, so it shows exactly. */
    async delay() {
        const frames = [], ms = [];
        for (let i = 0; i < 40 * rounds; i++) {
            await home();
            await driver('motion');
            await body.takeControl('test');
            await body.lookRound({ turn: 300, pitch: 0, speed: 270, varies: 0, drift: 0, speed_up: 0.25, slow_down: 0.38 });
            for (let k = 0; k < 7; k++) await body.nextState();
            const { yaw } = await body.nextState();
            const from = performance.now();
            await body.releaseControl();
            ms.push(performance.now() - from);
            await sleep(100);
            const { frames: all } = await driver('motion');
            const yaws = [];
            for (let k = 0; k < all.length; k += 3) yaws.push(all[k + 1]);
            const last = yaws.findLastIndex((now, k) => k > 0 && now !== yaws[k - 1]);
            const told = yaws.findLastIndex((now, k) => k <= last && Math.abs(wrap(now - yaw)) < 0.01); // the picture before the tick
            if (told >= 0) frames.push(last - told);
        }
        const counts = {};
        for (const n of frames) counts[n] = (counts[n] ?? 0) + 1;
        console.log(`      frames that still turn after a state: ${JSON.stringify(counts)}; ms until the answer ${inWords(ms, 1)}`);
        check('what is asked on a state holds within 3 frames', frames.length > 0 && frames.every(n => n <= 3), `${frames.length} of ${40 * rounds} measured`);
    },

    async film() {
        for (const line of ['fill -14 -60 13 -9 -57 13 oak_planks', 'fill 9 -60 -16 13 -57 -16 stone_bricks', 'place feature oak -14 -60 -6', 'place feature oak 13 -60 9', 'place feature birch 5 -60 18',
            'place feature oak -6 -60 -18', 'fill 16 -60 -4 16 -58 2 cobblestone', 'setblock 7 -60 6 hay_block', 'setblock -7 -60 7 pumpkin']) await server(line);
        await sleep(9000); // until what stands in the chat has faded
        const takes = [], places = { chest: [6, -60, -9], ore: [-8, -60, -8], tree: [9, -60, 1], cow: [-4, -60, -11] };
        const usual = Math.random;
        for (const name of things) {
            // the same turn each time, and nothing told lately, or it would not begin alike
            const { put, away, task, params } = { ...THINGS[name], ...(name === 'tree' && { params: { target: { block_type: 'birch_log' }, range: 64 }, put: at => THINGS.tree.put(at).map(line => line.replace('oak', 'birch')) }) };
            for (const way of WAYS) {
                await sleep(8500);
                await home();
                forget();
                await commands(put(places[name]));
                const pictures = await record(path.join(film, `${name}-${way}`));
                await sleep(1500);
                Math.random = () => 0.3;
                try {
                    const { at: head, ...row } = await play(`${way} ${task}`, params);
                    takes.push({ name, way, ...row, head: head.map(({ ms, yaw, pitch }) => [ms, yaw, pitch]) });
                } finally {
                    Math.random = usual;
                }
                await sleep(1200);
                console.log(`      ${name} ${way}: ${await pictures()} pictures`);
                await commands(away(places[name]));
            }
        }
        writeFileSync(path.join(film, 'takes.json'), JSON.stringify(takes));
        check('a film was taken of each', takes.every(({ found }) => found), takes.filter(({ found }) => !found).map(({ name, way }) => `${name} ${way}`).join(', ') || undefined);
    },
};

/** Keeps every picture the game gives in a folder, with a list for ffmpeg of how long each shows. @returns a function that ends it. */
async function record(folder) {
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    const shown = []; // {file, at}
    let on = true, last = -1;
    const taking = (async () => {
        while (on) {
            const { jpeg, n } = await driver('view', { width: 1280, fps: 30 });
            if (jpeg && n !== last) {
                last = n;
                const file = `${String(shown.length).padStart(5, '0')}.jpg`;
                shown.push({ file, at: Date.now() });
                writeFileSync(path.join(folder, file), Buffer.from(jpeg, 'base64'));
            }
            await sleep(5);
        }
    })();
    await until('the first picture', () => shown.length > 3, 20);
    return async () => {
        on = false;
        await taking;
        writeFileSync(path.join(folder, 'list.txt'), shown.map(({ file, at }, i) => `file '${file}'\nduration ${((shown[i + 1]?.at ?? at + 33) - at) / 1000}`).join('\n'));
        return shown.length;
    };
}

async function main() {
    for (const way of WAYS) for (const [name, run] of Object.entries(way === 'before' ? await otherSkills() : await skillsIn(root, true))) tasks[`${way} ${name}`] = { run };
    await link.listen();
    await startGame();
    await newWorld();
    await until('the mod', () => link.connected && body.state, 30);
    await focus();
    await driver('pause_unfocused', { on: false });
    for (const line of ['gamerule send_command_feedback false', 'gamerule advance_time false', 'time set noon', 'gamerule spawn_mobs false', 'kill @e[type=!player]']) await server(line);
    await home();
    await sleep(1500);
    await driver('focus_event', { focused: false });
    await driver('pace'); // forgets the start
    for (const [i, name] of chosen.entries()) {
        part({ n: i + 1, of: chosen.length, name, about: ABOUT[name] });
        section(name);
        try {
            runner.allow();
            await SCENES[name]();
        } catch (error) {
            check(name, false, error.stack);
        }
    }
    console.log(`\n      ${await pace()}`);
    const { outside_focus } = await status();
    if (outside_focus.length) console.log(`      someone else changed the focus of the window: ${outside_focus.join(', ')}`);
}

async function run() {
    const unknown = chosen.filter(name => !SCENES[name]);
    if (unknown.length) {
        console.error(`No such scene: ${unknown.join(', ')}`);
        process.exit(2);
    }
    about('The bot looks around for things in one smooth turn of the head, as a person does');
    try {
        await main();
    } catch (error) {
        check('the run', false, error.stack);
    }
    endGame();
    killAll();
    await sleep(500);
    removeWorld();
    removeTemp();
    console.log(`\n${count.failures ? `${count.failures} FAILED` : 'All passed'}, ${seconds()} s`);
    process.exit(count.failures ? 1 : 0);
}

run().catch(error => {
    console.error(error);
    process.exit(1);
});
