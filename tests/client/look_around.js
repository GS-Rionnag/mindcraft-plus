// How the bot looks around for things in a real client: how soon it is on them, how often it misses them, and how the head
// moves on the way. With --against it plays the skills of another commit too, on the same body and in the same game.
//
// Usage: node tests/client/look_around.js [--against main] [--rounds 1] [--film folder] [scene ...]
//
//   block, chest, cow   one at each of 12 directions
//   exact               the same for a block that it is asked to look at, so that the crosshair goes onto it
//   nothing             a whole circle for what is not there
//   notice              how many of twelve blocks around it are noticed while the head goes round
//   heard_cow           one in 12 directions that made a sound just before: the head goes round the shorter way
//   heard_enderman      the same for an enderman
//   heard_wall          a cow behind a wall that made a sound: it is not found, and the report says about where it is by ear
//   enderman_look       at night, 20 times asked to look at a living enderman: none gets angry
//   enderman_go         and 20 times to go to one
//   enderman_hill       and 10 times to go to one at the top of a hill, where the eyes go up on the way
//   probe               three sounds, and what the mod tells of them. Only when named
//   owner               the owner takes over at 20 random moments of a sweep, and lets it go on
//   film                pictures for a film of block, chest and cow, with --film. Only when named, and only with a window
//   film_heard          the same for creatures that made a sound: an enderman behind to the left, a cow to the right, one behind a
//                       house, and one that is silent. The game's captions show what sounded
//
// The numbers go to client-mod/run/dev/look_around/, a file for each scene.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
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
import { about, doing, part, watchRunner } from './lib/wall.js';

const args = process.argv.slice(2);
const option = (name, value) => args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : value;
const against = option('--against', null);
const rounds = Number(option('--rounds', 1));
const film = option('--film', null);
const chosen = args.length ? args : ['block', 'chest', 'cow', 'exact', 'nothing', 'notice', 'heard_cow', 'heard_enderman', 'heard_wall', 'enderman_look', 'enderman_go', 'enderman_hill', 'owner'];
const results = path.join(game, 'look_around');

const HOME = [0.5, -60, 0.5];
const DIRECTIONS = 12;
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

// ---- the skills, of this worktree and of another commit ----

async function skillsIn(folder) {
    const now = existsSync(path.join(folder, 'src/body/skills/look_around.js'));
    const skill = async (name) => await import(pathToFileURL(path.join(folder, 'src/body/skills', name)).href);
    const [{ find, settle }, { search }, { aim }, { goTo }] = [await skill('look.js'), await skill('container.js'), await skill('hands.js'), await skill('walk.js')];
    // before, a search ended with the crosshair on the thing. Now it ends when the thing is well on the screen
    return {
        async find(ctx, { target, range }) {
            ctx.run.found = await find(ctx, target, range, now);
            if (now) await settle(ctx);
        },
        go: goTo,
        async exact(ctx, { target, range }) { ctx.run.found = await find(ctx, target, range); },
        async search(ctx, { name }) {
            const [place] = await search(ctx, [name]);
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
    const has = spawnSync('git', ['ls-tree', '--name-only', against, 'src', 'package.json', 'human_limits.json'], { cwd: root, encoding: 'utf8' }).stdout.trim().split('\n');
    const packed = spawnSync('git', ['archive', against, ...has], { cwd: root, maxBuffer: 1e9 });
    const tar = spawnSync('tar', ['-x'], { cwd: folder, input: packed.stdout });
    if (packed.status || tar.status) throw new Error(`Cannot get ${against}: ${packed.stderr}${tar.stderr}`);
    return skillsIn(folder);
}

const WAYS = against ? ['before', 'now'] : ['now'];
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
    await driver('motion');
    if (against) doing(name.startsWith('now') ? 'The bot does it the new way' : 'The bot does it the way it did before, to compare');
    const run = runner.run(name, params);
    const task = runner.current;
    const { status: end, message } = await run;
    const motion = movement(await driver('motion'));
    if (Math.abs(wrap(motion.at[0].yaw)) > 2) throw new Error(`It began at ${motion.at[0].yaw} degrees and not at 0.`);
    await driver('focus_event', { focused: false }); // the real mouse passing over the window would stop it
    if (end === 'interrupted') throw new Error(`Someone used the window: ${message}`);
    return { found: task?.found ?? null, message, ...motion };
}

/** A place so many blocks from home, by degrees to the right. */
const placeAt = (angle, far) => [HOME[0] - Math.sin(angle * Math.PI / 180) * far, HOME[1], HOME[2] + Math.cos(angle * Math.PI / 180) * far];

const sound = (creature, [x, y, z]) => server(`playsound minecraft:entity.${creature}.ambient ${creature === 'enderman' ? 'hostile' : 'neutral'} @a ${x} ${y + 1} ${z}`);

/** What the mod tells of sounds while something is done. */
async function heardWhile(work) {
    const heard = [];
    const onEvent = (event) => { if (event.event === 'heard') heard.push(event); };
    link.on('event', onEvent);
    try {
        await work();
    } finally {
        link.off('event', onEvent);
    }
    return heard;
}

const THINGS = {
    block: { put: (at) => `setblock ${at.join(' ')} gold_block`, away: (at) => `setblock ${at.join(' ')} air`, task: 'find', params: { target: { block_type: 'gold_block' }, range: 64 } },
    chest: { put: (at) => `setblock ${at.join(' ')} chest`, away: (at) => `setblock ${at.join(' ')} air`, task: 'search', params: { name: 'chest' } },
    cow: { put: ([x, y, z]) => `summon cow ${x + 0.5} ${y} ${z + 0.5} {NoAI:1b,Silent:1b}`, away: () => 'tp @e[type=cow] 0 -200 0', task: 'find', params: { target: { entity_type: 'cow' }, range: 64 } },
};

THINGS.enderman = { ...THINGS.cow, put: ([x, y, z]) => `summon enderman ${x + 0.5} ${y} ${z + 0.5} {NoAI:1b,Silent:1b}`, away: () => 'tp @e[type=enderman] 0 -200 0', params: { target: { entity_type: 'enderman' }, range: 64 } };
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
                `stops ${some.reduce((sum, row) => sum + row.stops, 0)}; top speed ${inWords(some.map(row => row.top))}; ran past ${inWords(hit.map(row => row.past))}; rests ${inWords(hit.map(row => row.off))} degrees beside it; told ${inWords(some.filter(row => row.late !== null).map(row => row.late))} degrees after it came into view; turned ${inWords(some.map(row => row.turned))}`);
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
                await server(put(at));
                await sleep(350);
                const { at: path_of_head, ...row } = await play(`${way} ${task}`, params);
                const end = path_of_head.at(-1);
                const off = Math.abs(wrap(Math.atan2(HOME[0] - at[0] - 0.5, at[2] + 0.5 - HOME[2]) * 180 / Math.PI - end.yaw));
                link.off('event', onSeen);
                // how far the head had turned on, when it was told, since the edge of the view came to the thing
                const late = told === null ? null : 51 - Math.abs(wrap(end.yaw - told));
                rows.push({ way, angle, far, late, in_view: Math.abs(wrap(angle)) < 51, off, ...row, head: path_of_head.map(({ ms, yaw, pitch }) => [ms, yaw, pitch]) });
                await server(away(at));
            }
        }
    }
    report(name, rows);
    const now = rows.filter(row => row.way === 'now');
    check(`${name}: found in every direction`, now.every(row => row.found), now.filter(row => !row.found).map(row => `${row.angle} degrees, ${row.far} away`).join('; '));
    const most = name === 'exact' ? 3 : 37; // what was on the screen at first is not turned to
    check(`${name}: ${name === 'exact' ? 'the crosshair is on it' : 'it is well on the screen'} at the end`, now.every(row => !row.found || row.off < (row.in_view && name !== 'exact' ? 51 : most)), Math.max(...now.map(row => row.off)).toFixed(1));
    // a small thing can go by unnoticed on a slow computer. The head may rest for a moment then, before it goes round again
    const again = now.filter(row => row.turned > 330);
    check(`${name}: no stop on the way`, now.every(row => row.stops <= (again.includes(row) ? 1 : 0)), again.length ? `${again.length} found only by a second look` : undefined);
}

const FIELDS = ['event', 'sound', 'side', 'away', 'yaw'];
/** No message may say more of a sound than its name, a side of five and a distance of three. */
const checkMessages = (name, messages) => check(`${name}: what the mod tells of sounds holds no place and no id`, messages.length > 0 && messages.every(message => Object.keys(message).join() === FIELDS.join() &&
    ['left', 'bit left', 'middle', 'bit right', 'right'].includes(message.side) && ['near', 'mid', 'far'].includes(message.away)), `${messages.length} messages`);

/** A creature that is out of view mostly makes a sound, and 0.6 s later the bot looks for one. */
async function heard(name) {
    const { put, away, task, params } = THINGS[name];
    const rows = [], messages = [];
    await server('difficulty easy'); // endermen are not there in a peaceful world
    for (let round = 0; round < 3 * rounds; round++) {
        for (let i = 0; i < DIRECTIONS; i++) {
            for (const way of (i + round) % 2 ? WAYS : WAYS.toReversed()) {
                const angle = wrap(i * 360 / DIRECTIONS + 15 + (round % 3 - 1) * 8), far = 4 + (i * 5 + round * 3) % 10;
                const at = [Math.floor(0.5 - Math.sin(angle * Math.PI / 180) * far), -60, Math.floor(0.5 + Math.cos(angle * Math.PI / 180) * far)];
                const bearing = Math.atan2(HOME[0] - at[0] - 0.5, at[2] + 0.5 - HOME[2]) * 180 / Math.PI;
                await home();
                forget();
                await server(put(at));
                messages.push(...await heardWhile(async () => {
                    await sound(name, [at[0] + 0.5, at[1], at[2] + 0.5]);
                    await sleep(600);
                }));
                const { at: head, ...row } = await play(`${way} ${task}`, params);
                const first = head.find(({ yaw }) => Math.abs(yaw - head[0].yaw) > 3);
                const seen = head.find(({ yaw }) => Math.abs(wrap(bearing - yaw)) < 51);
                rows.push({ way, angle: bearing, far, in_view: Math.abs(bearing) < 51, right: !!first && Math.sign(first.yaw - head[0].yaw) === Math.sign(bearing), on_screen: (seen ?? head.at(-1)).ms, off: Math.abs(wrap(bearing - head.at(-1).yaw)), late: null, ...row, head: head.map(({ ms, yaw, pitch }) => [ms, yaw, pitch]) });
                await server(away(at));
                await server(`kill @e[type=${name}]`);
            }
        }
    }
    report(`heard_${name}`, rows);
    for (const way of WAYS) {
        const all = rows.filter(row => row.way === way && !row.in_view), beside = all.filter(({ angle }) => Math.abs(angle) >= 60 && Math.abs(angle) <= 150);
        const mean = (key) => all.reduce((sum, row) => sum + row[key], 0) / all.length;
        console.log(`      ${way.padEnd(6)} ${name}, out of view: the shorter way ${beside.filter(row => row.right).length} of ${beside.length} from 60 to 150 degrees, ${all.filter(row => row.right).length} of ${all.length} in all; ` +
            `on average ${(mean('on_screen') / 1000).toFixed(2)} s until it is on the screen, ${(mean('ends') / 1000).toFixed(2)} s until the head rests, ${mean('turned').toFixed(0)} degrees turned`);
    }
    const now = rows.filter(row => row.way === 'now'), beside = now.filter(({ angle }) => Math.abs(angle) >= 60 && Math.abs(angle) <= 150);
    check(`${name}: at least 95% go round the shorter way from 60 to 150 degrees`, beside.filter(row => row.right).length >= beside.length * 0.95);
    check(`${name}: found in every direction`, now.every(row => row.found));
    check(`${name}: no stop on the way`, now.every(row => !row.stops));
    checkMessages(name, messages);
}

/** Living endermen at night, 5 to 24 blocks away, and none may be angry afterwards. */
async function endermen(task, { times = 20, place = n => placeAt(n * 137.5, 5 + n) } = {}) {
    await server('difficulty easy');
    await server('time set midnight');
    await server('effect give @a resistance infinite 255 true'); // an angry one hits
    const angry = Object.fromEntries(WAYS.map(way => [way, []]));
    for (let i = 0; i < times * WAYS.length; i++) {
        const way = WAYS[i % WAYS.length], n = Math.floor(i / WAYS.length);
        const [x, y, z] = place(n);
        await home();
        forget();
        await server(`summon enderman ${x} ${y} ${z} {PersistenceRequired:1b}`);
        await sleep(350);
        await play(`${way} ${task}`, { target: { entity_type: 'enderman' }, range: 64 });
        await sleep(500);
        const { text } = await driver('console', { command: 'data get entity @e[type=enderman,limit=1] angry_at' });
        if (/following entity data/.test(text)) angry[way].push([x, y, z].map(Math.floor).join(' '));
        else if (!/no elements/i.test(text)) throw new Error(`Cannot tell whether it is angry: ${text}`);
        await server('tp @e[type=enderman] 0 -200 0');
        await server('kill @e[type=enderman]');
    }
    await server('time set noon');
    for (const way of WAYS) console.log(`      ${way.padEnd(6)} angry: ${angry[way].length} of ${times}. ${angry[way].join('; ')}`);
    check(`none of ${times} endermen is angry after ${task === 'go' ? 'it went to them' : 'it looked at them'}`, !angry.now.length);
}

const SCENES = {
    heard_cow: () => heard('cow'),
    heard_enderman: () => heard('enderman'),
    enderman_look: () => endermen('exact'),
    enderman_go: () => endermen('go'),
    async enderman_hill() {
        for (let up = 0; up < 6; up++) await server(`fill -8 ${-60 + up} ${3 + 2 * up} 8 ${-60 + up} 26 stone`);
        await endermen('go', { times: 10, place: n => [n % 5 - 1.5, -54, 14.5 + n] });
        await server('fill -8 -60 3 8 -55 26 air');
    },

    async heard_wall() {
        const messages = [];
        for (const [i, side] of [-1, 1, -1, 1].entries()) {
            await home();
            await server(`fill ${side * 5} -60 -12 ${side * 5} -54 12 stone`);
            const cow = [side * 8 + 0.5, -60, i * 2 - 2.5];
            await server(`summon cow ${cow.join(' ')} {NoAI:1b,Silent:1b}`);
            await sleep(400);
            forget();
            const of_this = await heardWhile(async () => { await sound('cow', cow); await sleep(600); });
            messages.push(...of_this);
            const { found, message } = await play('now find', { target: { entity_type: 'cow' }, range: 24 });
            const place = /That would be about \((-?\d+), (-?\d+), (-?\d+)\)/.exec(message)?.slice(1).map(Number);
            check('a cow behind a wall is not found', !found);
            check('and the report names a place by ear', place && Math.hypot(place[0] - cow[0], place[2] - cow[2]) <= 8, `${message} It is at ${cow.join(' ')}`);
            await server(THINGS.cow.away());
            await server('kill @e[type=cow]');
            await server(`fill ${side * 5} -60 -12 ${side * 5} -54 12 air`);
        }
        checkMessages('wall', messages);
    },

    block: () => around('block'),
    chest: () => around('chest'),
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
        const twice = await play('now find', { target: { block_type: 'beacon' }, range: 64 });
        console.log(`      now    when it can be far off, with the second look: seconds ${((twice.ends - twice.begins) / 1000).toFixed(2)}, turned ${twice.turned.toFixed(0)}, stops ${twice.stops}`);
        mkdirSync(results, { recursive: true });
        writeFileSync(path.join(results, 'nothing.json'), JSON.stringify(rows));
        const now = rows.filter(row => row.way === 'now');
        check('a circle with nothing there has no stop on the way', now.every(row => !row.stops));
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
                await play('now find', { target: { block_type: 'beacon' }, range: 64 });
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

    /** Whether sounds reach the ears of a game without a sound device. */
    async probe() {
        for (const [where, angle, sides] of [['left', -90, ['left']], ['right', 90, ['right']], ['behind and left', -140, ['left', 'bit left']]]) {
            await home();
            const [message, ...more] = await heardWhile(async () => { await sound('cow', placeAt(angle, 8)); await sleep(400); });
            console.log(`      ${where}: ${JSON.stringify([message, ...more])}`);
            check(`a sound 8 blocks to the ${where} is heard there`, !more.length && sides.includes(message?.side) && message.away === 'mid');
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
            const run = runner.run('now find', { target: { block_type: thing ? 'gold_block' : 'beacon' }, range: 64 });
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

    async film() {
        for (const line of ['fill -14 -60 13 -9 -57 13 oak_planks', 'fill 9 -60 -16 13 -57 -16 stone_bricks', 'place feature oak -12 -60 -6', 'place feature oak 13 -60 9', 'place feature birch 5 -60 18',
            'place feature oak -6 -60 -18', 'fill 16 -60 -4 16 -58 2 cobblestone', 'setblock 7 -60 6 hay_block', 'setblock -7 -60 7 pumpkin']) await server(line);
        await filmed([['block', [-8, -60, -7]], ['chest', [6, -60, -9]], ['cow', [-4, -60, -11]]].map(([name, at]) => ({ name, at, thing: THINGS[name] })));
    },

    async film_heard() {
        await server('difficulty easy'); // endermen are not there in a peaceful world
        for (const line of ['place feature oak -12 -60 9', 'place feature birch 9 -60 14', 'fill 16 -60 -4 16 -58 2 cobblestone', 'setblock 7 -60 9 hay_block',
            'fill 3 -60 -9 11 -56 -6 oak_planks', 'fill 4 -59 -8 10 -57 -7 air', 'setblock 6 -58 -6 glass', 'setblock 8 -58 -6 glass']) await server(line);
        await filmed([
            { name: 'enderman', at: [8, -60, -3], thing: THINGS.enderman, sounds: 'enderman' },
            { name: 'cow', at: [-9, -60, 0], thing: THINGS.cow, sounds: 'cow' },
            { name: 'hidden', at: [7, -60, -11], thing: THINGS.cow, sounds: 'cow' }, // behind the house
            { name: 'silent', at: [-9, -60, 0], thing: THINGS.cow },
        ]);
    },
};

/** Pictures of the bot looking for each of these things, a while after it made a sound if it makes one. */
// what each scene is about, for whoever watches the page with all tests
const ABOUT = {
    block: 'The bot looks around for a gold block that stands somewhere around it',
    chest: 'The bot looks around for a chest that stands somewhere around it',
    cow: 'The bot looks around for a cow that stands somewhere around it',
    exact: 'The bot looks around for a gold block and looks straight at it',
    nothing: 'The bot looks all around for something that is not there',
    notice: 'The bot looks all around, and should notice every block that stands there',
    heard_cow: 'The bot hears a cow it does not see, and turns to the side the sound came from',
    heard_enderman: 'The bot hears an enderman it does not see, and turns to the side the sound came from',
    heard_wall: 'The bot hears a cow behind a wall, cannot see it, and says about where it must be',
    enderman_look: 'The bot looks at an enderman without making it angry',
    enderman_go: 'The bot walks to an enderman without making it angry',
    enderman_hill: 'The bot walks up a hill to an enderman without making it angry',
    probe: 'Three sounds are played, to see what the bot is told of them',
    owner: 'The owner takes over while the bot looks around, and then lets it go on',
    film: 'The bot looks around for a block, a chest and a cow, for a film',
    film_heard: 'The bot hears creatures around it and turns to where each sound came from, for a film',
};

async function filmed(scenes) {
    const takes = [];
    mkdirSync(film, { recursive: true });
    await sleep(9000); // until what stands in the chat has faded
    for (const { name, at, thing: { put, away, task, params }, sounds } of scenes) {
        for (const way of WAYS) {
            await sleep(8500); // the mod tells what it told before only after 8 seconds
            await home();
            forget();
            await server(put(at));
            await sleep(600);
            await driver('film', { name: `look-${name}-${way}-` });
            await sleep(500);
            const heard = await heardWhile(async () => {
                if (sounds) await sound(sounds, [at[0] + 0.5, at[1], at[2] + 0.5]);
                await sleep(600);
            });
            check(`${name}, ${way}: ${sounds ? 'the sound is heard' : 'nothing is heard'}`, heard.length === (sounds ? 1 : 0), JSON.stringify(heard));
            const { at: head, ...row } = await play(`${way} ${task}`, params);
            await sleep(1200);
            await driver('film');
            takes.push({ name, way, ...row, frames: head.length });
            console.log(`      ${name}, ${way}: ${(row.ends / 1000).toFixed(2)} s, ${row.turned.toFixed(0)} degrees. ${row.message}`);
            await server(away(at));
        }
    }
    await sleep(3000); // the last pictures are still being written
    writeFileSync(path.join(film, 'takes.json'), JSON.stringify(takes));
    console.log(`      the pictures are in ${path.join(game, 'screenshots')}`);
}

async function main() {
    for (const way of WAYS) for (const [name, run] of Object.entries(way === 'now' ? await skillsIn(root) : await otherSkills())) tasks[`${way} ${name}`] = { run };
    await link.listen();
    await startGame({ options: chosen.includes('film_heard') ? ['showSubtitles:true'] : [] });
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
        part({ n: i + 1, of: chosen.length, name: name.replaceAll('_', ' '), about: ABOUT[name] });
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
    about(chosen.length === 1 ? ABOUT[chosen[0]] : 'The bot looks around for things and creatures, also by the sounds they make');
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
