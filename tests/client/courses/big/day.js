// Plays the big run once, as a process of its own: one game, one bot with the stand-in for its model, and one recording.
// days.js starts it, with what to do as JSON in BIG_DAY: {world, claude, chapter, starts, day, recordings, film, commit, branch, command}. It tells how it went with process.send.

import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LiveRows } from '../../recording/live.js';
import { finish, begin, packFilm, readRunJson, writeEvents, writeRun } from '../../recording/store.js';
import { kill, killAll, sleep, start, until } from '../../lib/checks.js';
import { driver, endGame, focus, gameRuns, removeWorld, startGame, status, type } from '../../lib/game.js';
import { AGENT_PORT, MINDSERVER_PORT, removeTemp, root, tempFile, token } from '../../lib/places.js';
import { relay, relayOpen, startRelay } from '../../lib/relay.js';
import { about as aboutTest, checked, doing, part } from '../../lib/wall.js';
import { GAME_OPTIONS } from '../lib/one_game.js';
import { serve } from './brain.js';
import { realBrain } from './claude.js';
import { CHAPTERS, GOAL, Story, chaptersOf, howItEnded, isHome, wentWell } from './index.js';
import { knowCommands, listen } from './listen.js';
import { giveBack, saveStart, startOf } from './starts.js';
import { open, run } from './world.js';

const MOST_MINUTES = 15;
const STUCK_S = 90; // with nothing gained
const NEW_PLACE = 8; // blocks from everywhere it was, which is a gain
const HUNGER = 6; // half drumsticks that it starts without
const LOOK_S = 1;
const NAME = `day${process.env.CLIENT_TEST_SLOT ?? ''}`; // of the bot, whose folder is its own in each game

const FILM_END_S = 150; // the game waits two minutes for the end of ffmpeg
const FILM = { width: 960, height: 540, per_tick: 2 }; // with 3 a sixth of them came too late on nzxt, beside other games
const { world, claude, chapter, starts, recordings, film, day, ...about } = JSON.parse(process.env.BIG_DAY);

let bot = null;
/** The bot as its owner would have it, but for who thinks for it. @param {Object} [saved] - the start of a chapter, of which it keeps what it remembered. */
function startBot(url, orders, saved) {
    rmSync(path.join(root, 'bots', NAME), { recursive: true, force: true }); // it remembers nothing of another day
    if (saved) {
        mkdirSync(path.join(root, 'bots', NAME), { recursive: true });
        writeFileSync(path.join(root, 'bots', NAME, 'memory.json'), saved.memory);
    }
    const profile = tempFile('day.json', { name: NAME, cooldown: 0, model: { api: 'lmstudio', model: 'stand-in', url }, embedding: 'mock' });
    const who_asked = pathToFileURL(path.join(root, 'tests/client/recording/who_asked.js')).href;
    bot = start(process.execPath, ['main.js'], { cwd: root, env: { ...process.env, NODE_OPTIONS: `--import ${who_asked}`, MINDCRAFT_ORDERS: orders,
        MINDCRAFT_CLIENT_FILE: tempFile('day.client.json', { port: AGENT_PORT, token }), MINDSERVER_PORT, PROFILES: JSON.stringify([profile]),
        SETTINGS_JSON: JSON.stringify({ body: 'client', init_message: '', load_memory: !!saved, chat_ingame: false, narrate_behavior: false, listen_cooldown: 50 }) } });
}

/** What happened since it was last asked, with the time of each. */
async function happened(events) {
    const { happenings } = await driver('motion');
    for (const { kind, tick, wall, ...data } of happenings) events.push({ tick, wall, kind, text: data.block ?? data.cause ?? data.foe ?? '', data });
}

const titleOf = (id) => CHAPTERS.find(chapter => chapter.id === id).title;

/** How long the first chapter took from its first task on: one played alone begins with a question, and in the whole day it does not. */
function ownSeconds(rows, events, [first]) {
    const begun = events.find(({ kind }) => kind === 'task')?.n ?? 0;
    return first ? Math.round(rows.slice(begun, first.to + 1).filter(({ waits }) => !waits).length / 20) : 0;
}

/** Watches the day until it is over. @returns why it ended */
async function watch(events, state, describes, dir) {
    const story = new Story(describes), live = new LiveRows(dir);
    const began = Date.now();
    let last = '', gained = Date.now(), looked = Date.now(), deaths = 0, looks = 0, kept = 0, out = false;
    const places = [];
    while (true) {
        await sleep(LOOK_S * 1000);
        // Claude may take a minute, which is no fault of the bot. The stand-in never does
        if (claude && events.findLast(({ kind }) => kind === 'question' || kind === 'answer')?.kind === 'question') gained += Date.now() - looked;
        looked = Date.now();
        if (!gameRuns()) return 'the game went down';
        if (bot.exitCode !== null) return 'the bot went down';
        await happened(events);
        const now = await status();
        // a day that breaks off keeps what was asked and answered. At its end the file is written anew, in order
        appendFileSync(path.join(dir, 'events.jsonl'), events.slice(kept).map(event => `${JSON.stringify(event)}\n`).join(''));
        kept = events.length;
        const inventory = await run('data get entity TestOwner Inventory');
        // who dies stands at home again in the same moment, so the game counts
        const died = Number((await run('scoreboard players get TestOwner died')).match(/has (\d+)/)?.[1] ?? 0);
        const deaths_before = deaths;
        if (died > deaths) {
            deaths = died;
            out = false;
            events.push({ wall: Date.now(), kind: 'died', text: '', data: { deaths } });
            if (deaths > 1) return 'died twice';
            doing('The bot died and starts again from home');
            await sleep(1500); // a person sees first where they are
            await type('/bot resume');
        }
        const begun = live.take(events).flatMap(({ row, task }) => story.next(row, task)).filter(id => id !== chapter);
        // without a number, as another order is no fault and some never come
        if (begun.length) part({ name: titleOf(begun.at(-1)) });
        if (begun.length && chapter) return `went on to ${begun[0]}`;
        if (starts) for (const id of begun) await saveStart(starts, id, { ...describes, begun: story.begun }, { memory: path.join(root, 'bots', NAME, 'memory.json'), last_answer: state.last_answer, seen: relay.from_mod }).catch(error => console.error(error)); // the day goes on without it
        const at = [now.x, now.y, now.z];
        if (died === deaths_before) out ||= !isHome(at, describes); // or it is the place where it died
        if (inventory !== last || !places.some(place => Math.hypot(...place.map((value, i) => value - at[i])) < NEW_PLACE)) {
            gained = Date.now();
            last = inventory;
            places.push(at);
        }
        if (state.over) return state.over;
        if (state.ended) {
            await sleep(2000);
            await happened(events);
            return howItEnded(at, describes, { deaths, out });
        }
        // to go home and think is no gain, and takes less than this
        if (Date.now() - gained > STUCK_S * 1000) {
            events.push({ wall: gained, kind: 'stuck', text: `nothing gained for ${STUCK_S} s`, data: { from_wall: gained } });
            return 'stuck';
        }
        if (Date.now() - began > MOST_MINUTES * 60000) return 'too late';
        looks++;
        if (looks % 60 === 0) console.log(`${Math.round((Date.now() - began) / 60000)} min, at ${at.map(Math.round)}, ${events.findLast(({ kind }) => kind === 'task')?.text ?? 'nothing yet'}`);
    }
}

async function main() {
    const [events, state] = [[], { ended: false }];
    const orders = tempFile('orders.jsonl', '');
    writeFileSync(orders, '');
    startRelay();
    knowCommands();
    aboutTest(chapter ? `The big run, only one part of the day: ${titleOf(chapter)}` : `The big run, day ${day}`);
    const saved = chapter && chapter !== CHAPTERS[0].id ? startOf(world, chapter) : null; // the day itself starts with the first
    doing('The world is being opened');
    await startGame({ options: GAME_OPTIONS, film: !!film });
    const describes = await open(saved?.world ?? world);
    const real = claude ? realBrain(why => { state.over = why; }) : null;
    const brain = await serve(listen(events, state), { think: real?.think });
    startBot(brain.url, orders, saved);
    await until('the bot to be in the game', () => relay.connections > 0 && relayOpen(), 60);
    await focus();
    if (saved) await giveBack(saved);
    else {
        // people are a little hungry when a day begins
        await run('effect give @a hunger 30 200 true');
        await until('it to be a little hungry', async () => Number((await run('data get entity TestOwner foodLevel')).match(/(\d+)$/)?.[1]) <= 20 - HUNGER, 30);
        await run('effect clear @a');
    }
    await run('scoreboard objectives add died deathCount');
    await run('scoreboard players reset TestOwner died');
    await driver('motion'); // what was before does not belong to the day
    const dir = begin({ scenario: chapter ? `The big run, only ${chapter}` : 'The big run', world, agent: 'client-courses', stand_in: !claude, machine: process.platform === 'win32' ? 'this PC' : 'nzxt', film: film ? FILM : null, ...about }, { folder: recordings });
    await driver('tape', { folder: dir, ...film ? { film: FILM } : {} });
    if (!saved) {
        relay.from_mod.length = 0;
        await type(`/bot !goal("${GOAL}")`); // the others remember it
    }
    let result = 'the runner failed';
    try {
        result = await watch(events, state, describes, dir);
    } catch (error) {
        console.error(error);
    }
    // or the page calls every day passed that did not crash
    if (chapter) checked('The bot plays this part to its end', wentWell(result), result);
    else checked('The bot comes home without dying', wentWell(result), result);
    const inventory = await run('data get entity TestOwner Inventory').catch(() => '');
    const carried = [...inventory.matchAll(/count: (\d+)[^{}]*?id: "minecraft:(\w+)"/g)].map(([, count, id]) => `${count} ${id}`);
    // what was filmed is told when the film is written to its end
    const taped = await driver('tape', { stop: true }, { within: FILM_END_S }).catch(error => ({ film: { error: error.message } }));
    // in the recording's own folder, also when the game is gone
    const asked = readFileSync(orders, 'utf8').split('\n').filter(line => line).map(line => JSON.parse(line));
    writeEvents(dir, [...events, ...asked]);
    writeFileSync(path.join(dir, 'seen.jsonl'), relay.from_mod.filter(({ message }) => message.event === 'seen').map(({ text }) => `${text}\n`).join(''));
    const filmed = film ? packFilm(dir, { ...FILM, ...taped.film }) : null;
    if (filmed?.error) console.log(`The film is not whole, ${filmed.pictures ?? 'not known how many'} pictures: ${filmed.error}`);
    const { rows, events: all } = finish(dir, { result, ended: Date.now(), carried, film: filmed });
    const chapters = chaptersOf(rows, all, describes, result);
    writeRun(dir, { ...readRunJson(dir), chapters });
    writeEvents(dir, [...all, ...chapters.map(({ from, id, title }) => ({ n: from, tick: rows[from].tick, wall: rows[from].wall, kind: 'chapter', text: title, data: { id } }))].sort((a, b) => a.n - b.n || a.wall - b.wall));
    writeFileSync(path.join(dir, 'bot.log'), bot.text.slice(-400000));
    process.send?.({ day: { dir, result, carried, seconds: Math.round(rows.length / 20), chapters: chapters.map(({ id }) => id), spans: chapters.map(({ from, to }) => Math.round((to - from + 1) / 20)), own: ownSeconds(rows, all, chapters), questions: all.filter(({ kind }) => kind === 'question').length, claude: real?.total() ?? null } });
    await brain.close();
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch(error => {
    console.error(error);
    if (bot) console.error(bot.text.slice(-2000));
    process.exitCode = 1;
}).finally(async () => {
    endGame();
    if (bot) kill(bot);
    killAll();
    await until('the game to be gone', () => !gameRuns(), 10).catch(() => {});
    removeWorld();
    removeTemp();
    process.exit();
});
