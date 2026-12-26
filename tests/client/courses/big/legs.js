// Makes a world for the big run from a site of search.js, checks that it comes out the same twice, takes a picture of each place and walks every
// leg of the way with a bot that has seen nothing before:
//   node tests/client/courses/big/legs.js --site 0 --name a [--times 20] [--games 3]
// The world, the pictures and legs.json go to results/land/worlds. A world that is there already is not made again.

import { fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { agent, connected, openPage, restartAgent, startAgent } from '../../lib/agent.js';
import { killAll, sleep, until } from '../../lib/checks.js';
import { driver, endGame, focus, gameRuns, removeWorld, startGame, status, stopGame } from '../../lib/game.js';
import { connectApp } from '../../lib/outside.js';
import { game, removeTemp } from '../../lib/places.js';
import { relay, startRelay } from '../../lib/relay.js';
import { about as aboutTest, checked, doing, part } from '../../lib/wall.js';
import { slotsFor } from '../lib/games.js';
import { GAME_OPTIONS } from '../lib/one_game.js';
import { goThere } from '../../topics/travel.js';
import { make, open, pack, packed, run } from './world.js';

const TRIES = 2; // a bot that did not arrive may ask once more
const LIMIT_S = 120; // for one leg
const MAKES = -1; // the lane that makes the world and walks nothing
const NEAR = 3; // blocks from the place that count as there
const WAY = ['start', 'over', 'wood', 'front', 'room', 'front', 'over', 'start']; // the places of land.js one after the other, and the rock by itself
const LEGS = [...WAY.slice(1).map((to, i) => [WAY[i], to]), ['over', 'rock']];

const CALLED = { start: 'the house', over: 'the far side of the stream', wood: 'the trees', front: 'the mine', room: 'the room down in the mine', rock: 'the rock with coal' };

const argv = yargs(hideBin(process.argv))
    .option('site', { type: 'number', default: 0, describe: 'Which one of results/land/sites.json' })
    .option('name', { type: 'string', demandOption: true, describe: 'Of the world' })
    .option('times', { type: 'number', default: 20 })
    .option('games', { type: 'number', default: 1 })
    .option('only', { type: 'string', describe: 'One leg, such as front-room' })
    .option('lane', { type: 'number', hidden: true })
    .strict().parse();
const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), '../results/land');
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/** Looks at a place from outside and above, as a picture of it is best. */
async function picture(name, at, from) {
    await run('gamemode spectator @a');
    const [x, y, z] = [at[0] + from[0], at[1] + from[1], at[2] + from[2]];
    await run(`tp @a ${x} ${y} ${z} facing ${at.join(' ')}`);
    await sleep(6000); // the land around is loaded and drawn
    await driver('screenshot', { name: `big-${name}.png` });
    await until('the picture', () => existsSync(path.join(game, 'screenshots', `big-${name}.png`)));
    await sleep(500); // it is written by another thread
    renameSync(path.join(game, 'screenshots', `big-${name}.png`), path.join(folder, 'worlds', `${argv.name}-${name}.png`));
}

async function pictures({ places, site }) {
    const [dx, dz] = { east: [1, 0], south: [0, 1], west: [-1, 0], north: [0, -1] }[site.over];
    const [mx, mz] = { east: [1, 0], south: [0, 1], west: [-1, 0], north: [0, -1] }[site.into];
    await picture('house', places.start, [dx * 13 - dz * 7, 6, dz * 13 + dx * 7]);
    await picture('stream', places.gap, [-dx * 7 - dz * 10, 6, -dz * 7 + dx * 10]);
    if (places.rock) await picture('rock', places.rock, [-dx * 7, 4, -dz * 7]);
    await picture('trees', places.wood, [-dx * 10, 7, -dz * 10]);
    await picture('hill', places.front, [(places.wood[0] - places.front[0]) * 0.6, 9, (places.wood[2] - places.front[2]) * 0.6]);
    await picture('mine', places.front, [-mx * 6, 2, -mz * 6]);
    await picture('room', places.room, [-mx, 1.6, -mz]);
}

async function makeWorld() {
    aboutTest('A piece of land is made for the big run, twice, to see that it comes out the same', { tool: true });
    const site = JSON.parse(readFileSync(path.join(folder, 'sites.json'), 'utf8'))[argv.site];
    const digests = [];
    for (let i = 0; i < 2; i++) {
        await startGame({ options: GAME_OPTIONS });
        const about = await make(site);
        digests.push(about);
        if (i === 1) await pack(argv.name, about);
        await stopGame();
    }
    const [one, two] = digests;
    const [[x, , z], [x2]] = one.area;
    for (const [key, what] of [['columns', 'columns'], ['bare', 'columns without their plants']]) {
        const other = one[key].flatMap((column, i) => column === two[key][i] ? [] : [[x + i % (x2 - x + 1), z + Math.floor(i / (x2 - x + 1))]]);
        console.log(`${other.length} of ${one[key].length} ${what} differ${other.length ? `, such as ${other.filter((_, i) => i % Math.ceil(other.length / 8) === 0).join('; ')}` : ''}`);
    }
    one.bare.flatMap((column, i) => column === two.bare[i] ? [] : [[column, two.bare[i]]]).filter((_, i) => i % 12 === 0).forEach(pair => console.log(`  ${pair.join('\n    or ')}`));
    console.log(`made twice: ${one.hash === two.hash ? 'the same blocks' : one.bare.every((column, i) => column === two.bare[i]) ? 'the same blocks but for some plants' : 'OTHER BLOCKS'}, ${JSON.stringify(one.creatures) === JSON.stringify(two.creatures) ? 'the same creatures' : `OTHER CREATURES ${one.creatures.length} ${two.creatures.length}`}`);
}

/** One leg from where the player is or, when the one before failed, from where it should be. */
async function leg(app, places, from, to) {
    const now = await status();
    if (flat([now.x, now.y, now.z], places[from]) > 6) {
        await run(`tp @a ${places[from][0] + 0.5} ${places[from][1]} ${places[from][2] + 0.5}`);
        await sleep(500);
    }
    const [x, y, z] = places[to];
    const said = [], track = [];
    let seconds = 0, tries = 0, there = false;
    let least = 20;
    while (tries < TRIES && !there) {
        tries++;
        const began = Date.now();
        const { answer, states } = await goThere(app, { block_loc: [x, y, z] }, LIMIT_S, 2);
        seconds += (Date.now() - began) / 1000;
        said.push(answer.text.replaceAll('\n', ' ').slice(0, 600));
        track.push(states.filter((_, i) => i % 8 === 0).map(({ message }) => [message.x, message.y, message.z].map(part => Math.round(part)).join(',')).filter((at, i, all) => at !== all[i - 1]));
        least = Math.min(least, ...states.map(({ message }) => message.health));
        const at = await status();
        there = flat([at.x, 0, at.z], [x + 0.5, 0, z + 0.5]) <= NEAR && Math.abs(at.y - y) < 2.5;
        if (answer.text.includes('STILL RUNNING')) await app.call('stop');
    }
    return { from, to, there, tries, seconds: Math.round(seconds * 10) / 10, least, ...there ? {} : { last: said.at(-1), said, track, at: await status().then(({ x, y, z }) => [x, y, z].map(Math.round)) } };
}

async function lane(number) {
    aboutTest('The bot walks between all places of the big run, to see whether the land can be walked');
    doing('The world is being opened, and pictures of its places are taken');
    startRelay();
    startAgent([]);
    await startGame({ options: GAME_OPTIONS });
    const about = await open(argv.name);
    await connected(60);
    await focus();
    if (number === 0) {
        await pictures(about);
        await run('gamemode survival @a');
    }
    await openPage();
    for (let i = number; i < argv.times; i += argv.games) {
        await restartAgent(); // which forgets what it saw
        const app = await connectApp();
        const [x, y, z] = about.places.start;
        await run('effect give @a instant_health 1 5 true');
        await run(`tp @a ${x + 0.5} ${y} ${z + 0.5}`);
        for (const [from, to] of LEGS) {
            if (!about.places[to] || (argv.only && argv.only !== `${from}-${to}`)) continue;
            part({ n: i + 1, of: argv.times, name: `To ${CALLED[to]}`, about: `From ${CALLED[from]} to ${CALLED[to]}, which the bot has not seen before` });
            const row = { time: i, ...await leg(app, about.places, from, to) };
            checked(`From ${CALLED[from]} to ${CALLED[to]}`, row.there, `${row.seconds} s`);
            process.send({ row });
            // what it knew when it was lost
            if (!row.there) writeFileSync(path.join(folder, 'worlds', `${argv.name}-lost-${from}-${to}-${i}.jsonl`), relay.from_mod.filter(({ message }) => ['seen', 'state'].includes(message.event)).map(({ text }) => `${text}\n`).join(''));
            if (!gameRuns()) throw new Error('the game is gone');
        }
        await app.close();
    }
}

async function main() {
    mkdirSync(path.join(folder, 'worlds'), { recursive: true });
    if (!packed(argv.name)) {
        // in a process of its own, as this one would keep the ports that a lane needs
        await new Promise(resolve => { fork(fileURLToPath(import.meta.url), [...process.argv.slice(2), '--lane', String(MAKES)]).on('exit', resolve); });
        if (!packed(argv.name)) throw new Error('The world was not made.');
    }
    const slots = slotsFor(argv.games, Number(process.env.CLIENT_TEST_SLOT ?? 0));
    const rows = [];
    await Promise.all(slots.map((slot, i) => new Promise(resolve => {
        const child = fork(fileURLToPath(import.meta.url), [...process.argv.slice(2), '--lane', String(i)], { env: { ...process.env, CLIENT_TEST_SLOT: String(slot) } });
        child.on('message', ({ row }) => {
            rows.push(row);
            console.log(`${String(row.time).padStart(2)} ${row.from} to ${row.to}: ${row.there ? 'there' : 'NOT THERE'} in ${row.seconds} s, ${row.tries} tries, least health ${row.least}${row.there ? '' : `, at ${row.at}: ${row.last}`}`);
            writeFileSync(path.join(folder, 'worlds', `${argv.name}-legs.json`), JSON.stringify(rows, null, 1));
        });
        child.on('exit', resolve);
    })));
    console.log('');
    for (const [from, to] of LEGS) {
        const of = rows.filter(row => row.from === from && row.to === to);
        if (of.length) console.log(`${from} to ${to}: ${of.filter(({ there }) => there).length}/${of.length} there, ${of.filter(({ there, tries }) => there && tries === 1).length} at the first try, half in ${of.map(({ seconds }) => seconds).sort((a, b) => a - b)[Math.floor(of.length / 2)]} s`);
    }
}

(argv.lane === undefined ? main() : argv.lane === MAKES ? makeWorld() : lane(argv.lane)).catch(error => {
    console.error(error);
    if (agent.child) console.error(agent.child.text.slice(-1500));
    process.exitCode = 1;
}).finally(async () => {
    endGame();
    killAll();
    await until('the game to be gone', () => !gameRuns(), 10).catch(() => {});
    removeWorld();
    removeTemp();
    process.exit();
});
