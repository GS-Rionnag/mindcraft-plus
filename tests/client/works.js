// Digging on the way, in a real client: each scene is walked with it and, for comparison, with change "nothing", each time at a
// new place so that nothing is remembered. Says what it dug, whether that was the quicker way, and what the job took against
// what was reckoned. With --film it also makes a film of each scene, both ways side by side, which needs ffmpeg and a window or a graphics card.
//
// Usage: node tests/client/works.js [--times 5] [--out file.json] [--film folder] [scene ...]

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { AGENT, connected, startAgent } from './lib/agent.js';
import { check, count, killAll, seconds, sleep, until } from './lib/checks.js';
import { driver, endGame, focus, newWorld, removeWorld, server, startGame, status } from './lib/game.js';
import { connectApp } from './lib/outside.js';
import { game, removeTemp, root } from './lib/places.js';
import { relay, startRelay } from './lib/relay.js';
import { task } from './lib/task.js';
import { about, doing, part } from './lib/wall.js';
import { PRICES } from '../../src/body/works/prices.js';
import { F, SCENES } from './works_scenes.js';

const args = process.argv.slice(2);
const option = (name) => args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : null;
const times = Number(option('--times') ?? 5), out = option('--out'), film = option('--film');
const HALF = 60; // blocks of ground to each side
const LOG = path.join(root, 'bots', AGENT, 'works.jsonl');

// ---- one walk ----

const logged = () => existsSync(LOG) ? readFileSync(LOG, 'utf8').split('\n').filter(line => line).map(line => JSON.parse(line)) : [];

/** The blocks of the scene, one text for each place. */
async function blocks(x) {
    const { types, runs } = await driver('blocks', { x1: x - HALF, y1: F - 2, z1: -8, x2: x + HALF, y2: F + 6, z2: 40 }), list = [];
    for (let i = 0; i < runs.length; i += 2) for (let n = 0; n < runs[i + 1]; n++) list.push(types[runs[i]].name);
    return list;
}

let places = 0;

/** Waits until the mod told of a block here: on a busy machine the ground of a new place can take longer than the bot stands there. */
const seesBlock = (what, after, holds) => until(what, () => {
    for (; after < relay.from_mod.length; after++) {
        const { event, cells } = relay.from_mod[after].message;
        for (let i = 0; event === 'seen' && i < cells.length; i += 4) if (holds(cells[i + 1], cells[i + 2], cells[i + 3])) return true;
    }
    return false;
}, 60);

async function walk(app, name, change, picture) {
    const { build, goal, back, hotbar } = SCENES[name], x = 256 * ++places;
    await app.call('stop');
    await focus(); // when the bot lets go, a game without the focus stands still
    await server('gamemode creative @a');
    await server(`forceload add ${x - HALF} -8 ${x + HALF} 40`);
    await server(`tp @a ${x + 0.5} ${F + 12} -6 180 -80`); // where it sees nothing of what is built
    await sleep(1500);
    await server(`fill ${x - HALF} ${F - 3} -8 ${x + HALF} ${F - 2} 40 dirt`);
    await server(`fill ${x - HALF} ${F - 1} -8 ${x + HALF} ${F - 1} 40 grass_block`);
    for (const { x1, y1, z1, x2, y2, z2, block } of build) await server(`fill ${x + x1} ${y1} ${z1} ${x + x2} ${y2} ${z2} ${block}`);
    await server('clear @a');
    for (const item of hotbar) await server(`give @a ${item} 1`);
    await server('effect give @a saturation infinite 0 true');
    const built = relay.from_mod.length;
    await server(`tp @a ${x + 0.5} ${F} 0.5 0 5`);
    await seesBlock('the bot to see the ground before it', built, (at_x, y, z) => Math.abs(at_x - x) < 3 && y === F - 1 && z > 2 && z < 9);
    await server('gamemode survival @a');
    await app.call('resume', { restart_task: false });
    await sleep(picture ? 11000 : 800); // what stands in the chat fades
    const there = [x + goal[0], F + goal[1], goal[2]];
    if (back) { // it gets to know the ridge from both sides, as who came by there before
        for (const [z, yaw] of [[3, 0], [34, 180]]) for (const at of [-45, -15, 15, 45]) {
            await server(`tp @a ${x + at + 0.5} ${F} ${z}.5 ${yaw} 5`);
            // the side of the ridge that is turned to it. Its middle was seen from the place before too, but not these blocks
            const side = z < 14 ? [14, 14] : [15, 17];
            await seesBlock('the bot to see the ridge from there', built, (at_x, y, at_z) => Math.abs(at_x - x - at) < 3 && y >= F && y < F + 3 && at_z >= side[0] && at_z <= side[1]);
            await sleep(1200);
        }
        await server(`tp @a ${there[0] + 0.5} ${F} ${there[2] + 0.5} 180 5`);
        await sleep(800);
    }
    const to = back ? [x, F, 0] : there, before = await blocks(x), jobs = logged().length, from = relay.from_mod.length, ops = relay.ops.length;
    await focus();
    if (picture) await driver('tape', { folder: picture, film: { width: 960, height: 540, per_tick: 2 } });
    await driver('digging');
    const result = await task(app, 'goTo', { target: { block_loc: to }, closeness: 1, change });
    const { ticks: keys } = await driver('digging');
    if (picture) await driver('tape', { stop: true });
    const after = await blocks(x), states = relay.from_mod.slice(from).filter(({ message }) => message.event === 'state').map(({ message }) => message);
    const began = states.findIndex((state, i) => i && Math.hypot(state.x - states[0].x, state.z - states[0].z) > 0.1);
    const came = states.findIndex(state => Math.hypot(state.x - to[0] - 0.5, state.z - to[2] - 0.5) < 1.5 && Math.abs(state.y - to[1]) < 0.6);
    const now = await status(), done = logged().slice(jobs);
    // where the time before the first step goes: ticks from the first thing the bot asks of the game
    const tickAt = (after) => relay.from_mod.slice(0, after).findLast(({ message }) => message.event === 'state')?.message.tick, asked = relay.ops.slice(ops);
    const at = (wanted) => { const one = asked.find(wanted); return one && tickAt(one.after); }, start = at(({ op }) => op !== 'view');
    const stands = Object.entries({ inventory: at(({ op }) => op === 'inventory'), plays: at(({ op }) => op === 'play'), keys: at(({ op, keys: down }) => op === 'play' && down) }).map(([what, tick]) => [what, tick - start]);
    const { first } = done[0] ?? {}, step = states[Math.max(0, began)].tick;
    return {
        name, change, x, arrived: result.done && came >= 0 && Math.hypot(now.x - to[0] - 0.5, now.z - to[2] - 0.5) < 2, ticks: came < 0 ? null : states[came].tick - start, // with the time it stands before the first step
        // ticks from its first question about digging to the answer, and to its first step
        answer: first && first.answered - first.asked, step: first && step - first.asked,
        stands: { task: start - states[0].tick, ...Object.fromEntries(stands), moves: step - start, ops: asked.slice(0, 8).map(({ op, after }) => `${op} ${tickAt(after) - start}`) },
        jobs: done, gone: before.filter((block, i) => block !== after[i]).length, least: result.least,
        presses: Array.from({ length: Math.floor(keys.length / 5) }, (_, i) => keys[i * 5]).filter((down, i, all) => down && !all[i - 1]).length, text: result.text.slice(0, 300),
        way: states.filter((_, i) => i % 5 === 0).map(({ tick, x: at_x, y, z }) => [tick - states[0].tick, Math.round((at_x - x) * 10) / 10, Math.round((y - F) * 10) / 10, Math.round(z * 10) / 10]),
    };
}

// ---- what came out ----

const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1] ?? NaN;
const inSeconds = (ticks) => ticks === null || Number.isNaN(ticks) ? 'no time' : `${(ticks / 20).toFixed(1)} s`;

function judge(name, rows) {
    const [mine, round] = ['dig', 'nothing'].map(change => rows.filter(row => row.name === name && row.change === change)), { fits } = SCENES[name];
    const time = (list) => middle(list.filter(({ arrived }) => arrived).map(({ ticks }) => ticks)), right = mine.filter(({ jobs, arrived, x }) => arrived && fits(jobs, x) && jobs.every(({ end }) => end === 'done'));
    check(`${name}: the choice was right ${right.length} of ${mine.length} times`, right.length === mine.length, mine.map(({ jobs, text }) => JSON.stringify([jobs, text])).join('\n'));
    check(`${name}: ${inSeconds(time(mine))} against ${inSeconds(time(round))} for walking round`, time(mine) <= time(round) * 1.1, [...mine, ...round].map(({ ticks }) => ticks).join(' '));
    check(`${name}: no block is gone that is not on the list`, [...mine, ...round].every(({ gone, jobs }) => gone === jobs.reduce((sum, { blocks: list }) => sum + list.length, 0)), JSON.stringify(mine.map(({ gone }) => gone)));
    check(`${name}: it was not hurt`, [...mine, ...round].every(({ least }) => least === 20));
    const jobs = mine.flatMap(row => row.jobs.filter(({ end }) => end === 'done'));
    if (jobs.length) {
        // what is reckoned has the stop and running again in it, and what it took ends with the last block
        const within = middle(jobs.map(({ taken, reckoned }) => taken / reckoned)) <= 1.1 && middle(jobs.map(({ taken, reckoned }) => taken / (reckoned - PRICES.standing))) >= 0.8;
        check(`${name}: the button went down once for each job`, mine.every(row => row.presses === row.jobs.length), mine.map(({ presses }) => presses).join(' '));
        check(`${name}: a job took ${jobs.map(({ taken }) => taken).join(', ')} ticks, reckoned ${jobs.map(({ reckoned }) => reckoned).join(', ')}`, within);
    }
}

/** Both ways side by side, each with its clock. When one is there its picture and its clock stand, and the other goes on four times as quick. */
function makeFilm(name, takes) {
    const long = (row) => (row.ticks + row.stands.task) / 20 + 0.5, ends = takes.map(({ row }) => long(row)), [first, last] = [Math.min(...ends), Math.max(...ends)];
    const text = (line, y) => `drawtext=text='${line}':x=20:y=${y}:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=8`;
    const each = takes.map(({ row }, i) => {
        const says = row.change === 'nothing' ? 'before\\: walks round' : `now\\: may dig where that is quicker`, clock = `%{eif\\:min(t\\,${ends[i]})\\:d}.%{eif\\:mod(min(t\\,${ends[i]})*10\\,10)\\:d} s`;
        return `[${i}]fps=40,trim=end=${ends[i]},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${last - ends[i] + 2},${text(says, 20)},${text(clock, 64)}[v${i}]`;
    });
    const speed = `setpts='if(lt(T,${first + 1}),PTS,(${first + 1}+(T-${first + 1})/4)/TB)',fps=40,drawtext=text='4 times as quick':enable='gt(t,${first + 1})':x=(w-tw)/2:y=h-150:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=8`;
    mkdirSync(film, { recursive: true });
    const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...takes.flatMap(({ folder }) => ['-i', path.join(folder, 'film.mkv')]), '-filter_complex',
        `${each.join(';')};${takes.map((_, i) => `[v${i}]`).join('')}hstack=inputs=${takes.length},${speed},tpad=stop_mode=clone:stop_duration=1.5[out]`, '-map', '[out]', '-c:v', 'libx264', '-g', '40', '-pix_fmt', 'yuv420p', '-crf', '24', path.join(film, `${name}.mp4`)], { encoding: 'utf8' });
    check(`${name}: the film`, made.status === 0, made.stderr || String(made.error));
}

/** All scenes one after the other, for who has a minute. */
function joinFilms(names) {
    const list = path.join(film, 'list.txt');
    writeFileSync(list, names.map(name => `file '${name}.mp4'\n`).join(''));
    const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', path.join(film, 'digging_on_the_way.mp4')], { encoding: 'utf8' });
    rmSync(list);
    check('the film of all scenes', made.status === 0, made.stderr || String(made.error));
}

async function main() {
    const wanted = args.length ? args : Object.keys(SCENES), rows = [];
    for (const name of wanted) if (!SCENES[name]) throw new Error(`There is no scene ${name}: ${Object.keys(SCENES).join(', ')}`);
    about('The bot digs through natural ground only where that is quicker than walking round');
    startRelay();
    startAgent([], { client_walk: 'calm' });
    await startGame({ film: !!film });
    await newWorld();
    await connected();
    await focus();
    for (const line of ['time set noon', 'gamerule advance_time false', 'gamerule spawn_mobs false', 'gamerule random_tick_speed 0', 'gamerule send_command_feedback false', 'difficulty peaceful']) await server(line);
    const app = await connectApp();
    for (const [n, name] of wanted.entries()) {
        const takes = [];
        part({ n: n + 1, of: wanted.length, name: name.replaceAll('_', ' '), about: SCENES[name].about });
        for (let i = 0; i < times; i++) for (const change of ['dig', 'nothing']) {
            doing(change === 'dig' ? 'The bot may dig on its way' : 'To compare, the bot walks round and may not dig');
            const picture = film && i === 0 ? path.join(game, 'films', `works-${name}-${change}`) : null;
            if (picture) rmSync(picture, { recursive: true, force: true });
            const row = await walk(app, name, change, picture);
            rows.push(row);
            console.log(`      ${name}, ${change}, time ${i + 1}: ${row.arrived ? inSeconds(row.ticks) : 'did not arrive'}, ${row.jobs.map(job => `${job.kind} at ${job.stand.join(' ')}: ${job.blocks.length} blocks in ${job.taken} of ${job.reckoned} ticks, ${job.end}`).join('; ') || 'nothing dug'}${row.answer === undefined ? '' : `. Its first answer came after ${row.answer} ticks, its first step after ${row.step}`}. Stands: ${JSON.stringify(row.stands)}`);
            if (picture) takes.push({ folder: picture, row });
        }
        if (film) makeFilm(name, takes.reverse());
        judge(name, rows);
    }
    if (film) joinFilms(wanted);
    if (out) writeFileSync(out, JSON.stringify(rows));
    await app.close();
}

main().catch(error => {
    count.failures++;
    console.log('FAIL ', error.message);
}).then(async () => {
    endGame();
    killAll();
    await sleep(500);
    removeWorld();
    removeTemp();
    console.log(`${count.failures} failed in ${seconds()} s`);
    process.exit(count.failures ? 1 : 0);
});
