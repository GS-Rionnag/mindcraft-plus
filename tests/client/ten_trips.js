// Goes there and back ten times in each of a few places in a real client, trying plain walking and a trick in turns. After
// the eighth trip everything is closed, and the last two are played by a new game and a new mindcraft in the same world.
//
// Usage: node tests/client/ten_trips.js [place,place]        all of PLACES if not given. About two minutes each
//
// One card it is given is planted: it promises to be quicker and is slower. Writes results/tunnel/trips-<place>.json.

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Notes, settled } from '../../src/body/practice/notes.js';
import { agent, connected, openPage, startAgent } from './lib/agent.js';
import { check, count, killAll, section, seconds, sleep, until } from './lib/checks.js';
import { KEY, driver, endGame, focus, keepWorld, newWorld, oldWorld, pace, removeWorld, server, startGame, status, tap } from './lib/game.js';
import { connectApp } from './lib/outside.js';
import { game, removeTemp, root } from './lib/places.js';
import { relay, startRelay } from './lib/relay.js';
import { G, NOTES, dig, lastWalk, putAt, record } from './lib/tricks.js';
import { TUNNELS } from './lib/tunnels.js';
import { about } from './lib/wall.js';
import { goThere } from './topics/travel.js';

const TAP = 'tap under a low roof', DUCK = 'duck under a high roof', PLAIN = 'plain';
const PLACES = {
    low: { tunnel: 'short', best: TAP },
    narrow: { tunnel: 'short_narrow', best: TAP },
    bend: { tunnel: 'short_bend', best: TAP },
    planted: { tunnel: 'short_high', best: PLAIN, tried: DUCK },
    tall: { tunnel: 'short_tall', best: PLAIN, tried: null },
    // trips 2, 4 and 5 are spoiled, and have to be left out
    disturbed: { tunnel: 'short', best: TAP, spoil: { 2: 'a mob was near', 4: 'a chat or menu was open', 5: 'it was stopped' }, trips: 12 },
};
const BEFORE_CLOSING = -2; // the last trips are played after everything was closed
const RESULTS = path.join(root, 'results/tunnel');
const STATE = path.join(RESULTS, 'trips-between.json');

const SPOIL = {
    'a mob was near': async ([x, z]) => { await server(`summon cow ${x + 0.5} ${G} ${z + 15.5} {NoAI:1b,Silent:1b}`); return () => server('kill @e[type=cow]'); },
    'a chat or menu was open': async ([, z]) => {
        await until('it to be in the middle', async () => (await status()).z > z + 12, 20);
        await tap(KEY.T);
        await sleep(600);
        await tap(KEY.ESCAPE);
    },
    'it was stopped': async ([, z]) => {
        await until('it to be in the middle', async () => (await status()).z > z + 12, 20);
        await driver('move', { x: 500, y: 300 });
        await driver('move', { x: 503, y: 300 });
    },
};

async function trip(app, name, place, n) {
    const { tunnel, spoil } = PLACES[name];
    const [x, y, z] = TUNNELS[tunnel].to;
    const ways = [], disturbed = [];
    let ticks = 0;
    for (const [tx, tz] of [[x, z], [0, 0]]) {
        const why = tz && spoil?.[n];
        const { rows, result } = await record(async () => {
            const clear = why === 'a mob was near' ? await SPOIL[why](place) : null; // it stands there before the walk
            const walk = goThere(app, { block_loc: [place[0] + tx, G + y, place[1] + tz] }, 40, 0.6);
            if (why && !clear) await SPOIL[why](place);
            const answer = await walk;
            await clear?.();
            return answer;
        });
        if (why === 'it was stopped') { // the owner lets it go on
            disturbed.push(...lastWalk().runs.map(run => run.disturbed));
            await app.call('resume');
        } else if (!result.answer.text.includes('DONE')) throw new Error(`${name}, trip ${n}: ${result.answer.text.slice(0, 300)}`);
        const walk = lastWalk();
        const keys = new Set(rows.flatMap(row => row.keys));
        ways.push(keys.has('jump') && walk.taps.length ? TAP : keys.has('sneak') ? DUCK : PLAIN);
        disturbed.push(...walk.runs.map(run => run.disturbed));
        ticks += rows.findLastIndex(row => row.keys.includes('forward')) - rows.findIndex(row => row.keys.includes('forward'));
    }
    const one = { n, seconds: ticks / 20, way: ways[0] === ways[1] ? ways[0] : ways.join(' / '), disturbed: disturbed.find(why => why) ?? null };
    console.log(`      trip ${String(n).padStart(2)}  ${one.seconds.toFixed(2)} s  ${one.way}${one.disturbed ? `  (${one.disturbed})` : ''}`);
    return one;
}

async function play(names, again) {
    process.env.MINDCRAFT_TECHNIQUES = path.join(root, 'tests/client/lib/planted');
    process.env.TRICKS = 'learn';
    const state = again ? JSON.parse(readFileSync(STATE, 'utf8')) : { places: {} };
    startRelay();
    startAgent([]);
    await startGame();
    if (again) await oldWorld(state.world);
    else await newWorld();
    await connected();
    await openPage();
    await focus();
    await server('gamerule advance_time false');
    await server('gamerule spawn_mobs false');
    const app = await connectApp();
    about('The bot goes the same way ten times, tries it with and without a trick, and keeps what is quicker');
    for (const name of names) {
        section(`${name}${again ? ', after everything was closed and started again' : ''}`);
        const of = PLACES[name], all = of.trips ?? 10;
        const now = state.places[name] ??= { place: await dig(of.tunnel), trips: [] };
        await putAt(now.place, 0.5, 0.5);
        for (let n = now.trips.length + 1; n <= (again ? all : all + BEFORE_CLOSING); n++) now.trips.push({ ...await trip(app, name, now.place, n), again });
    }
    await app.call('stop');
    console.log(`      ${await pace()}`);
    if (!again) state.world = keepWorld();
    writeFileSync(STATE, JSON.stringify(state));
    if (again) for (const name of names) judge(name, state);
}

const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

function judge(name, state) {
    const { best, tried, spoil, trips: all = 10 } = PLACES[name];
    const { trips, place } = state.places[name];
    // what it wrote down about this place
    const world = relay.from_mod.findLast(({ message }) => message.event === 'state').message;
    const notes = new Notes(NOTES).place(world.world, world.dimension).stretches.filter(one => {
        const x = one.axis === 'x' ? Math.min(one.from, one.to) : one.side;
        return x > place[0] - 10 && x < place[0] + 38;
    });
    const kept = trips.slice(all - 4);
    check(`${name}: from trip ${all - 3} on it goes the right way, also after the restart`, kept.every(one => one.way === best), kept.map(one => one.way).join(', '));
    if (tried === null) check(`${name}: there was nothing to try`, trips.every(one => one.way === PLAIN) && !notes.length);
    else check(`${name}: it tried both and wrote down the right choice`, notes.length > 0 && notes.every(one => settled(one) === best), notes.map(one => `${one.axis}${one.sign > 0 ? '+' : '-'} ${settled(one)}`).join(', '));
    if (best !== PLAIN) {
        const plain = middle(trips.filter(one => one.way === PLAIN && !one.disturbed).map(one => one.seconds));
        const gains = kept.map(one => 1 - one.seconds / plain);
        check(`${name}: the last four trips are at least 15% faster than the plain ones`, gains.every(gain => gain >= 0.15), gains.map(gain => `${(gain * 100).toFixed(0)}%`).join(' '));
    }
    for (const [n, why] of Object.entries(spoil ?? {})) check(`${name}: trip ${n} is marked: ${why}`, trips[n - 1].disturbed === why, String(trips[n - 1].disturbed));
    writeFileSync(path.join(RESULTS, `trips-${name}.json`), JSON.stringify({ name, best, trips, notes }));
}

async function half(names, again) {
    try {
        await play(names, again);
    } catch (error) {
        count.failures++;
        console.log('FAIL ', error.stack);
    }
    endGame();
    writeFileSync(path.join(game, 'agent.log'), agent.runs.map(child => child.text).join('\n----\n'));
    if (!again && !count.failures) await driver('leave').catch(() => {}); // or the last seconds of the world are lost
    killAll();
    await sleep(800);
    removeWorld(); // unless it is kept for the second half
    removeTemp();
    console.log(`${count.failures} failed in ${seconds()} s`);
    process.exit(count.failures ? 1 : 0);
}

function main([which = Object.keys(PLACES).join(), part]) {
    mkdirSync(RESULTS, { recursive: true });
    if (part) return half(which.split(','), part === 'again');
    // each half in a process of its own, so that nothing but the files can carry over
    for (const one of ['first', 'again']) {
        const { status: code } = spawnSync(process.execPath, [fileURLToPath(import.meta.url), which, one], { stdio: 'inherit' });
        if (code) process.exit(code);
    }
    return null;
}

main(process.argv.slice(2))?.catch(error => {
    console.error(error);
    process.exit(1);
});
