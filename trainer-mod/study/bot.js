// The bot goes to the places of a task, in their order, while the trainer mod records it as it recorded the person. So both can be measured by study.js.
//   node trainer-mod/study/bot.js <task.json> <world.zip> <folder> --way <main, or a way of tests/client/go_to/ways.js> [--times 3] [--skip lake,home] [--back 'hill, west door']
// It leaves <way>-<n>.mctr in the folder. The bot knows where the places are, and nothing else: each walk begins in a new copy of the world with an empty memory.
// --skip leaves out the places that the person did not come to, and --back adds one more at the end.
// Ways other than main need src/body/calm, so run it in a workspace that has it. A test game without a window. On NZXT: node tests/remote/agent.mjs --games 1 -- node ...

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { ClientBody } from '../../src/body/client_body.js';
import { ClientLink } from '../../src/body/client_link.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { useVersion } from '../../src/utils/mcdata.js';
import { killAll, sleep, until } from '../../tests/client/lib/checks.js';
import { RELAY_PORT, game, removeTemp, token } from '../../tests/client/lib/places.js';
import { about } from '../../tests/client/lib/wall.js';
import { begin, end, leave, open } from '../../tests/client/trainer/game.js';
import { makeLand } from './playback.js';

const args = process.argv.slice(2), option = (name, other) => args.includes(name) ? args[args.indexOf(name) + 1] : other;
const [task_file, zip, folder] = args.filter((word, i) => !word.startsWith('--') && !args[i - 1]?.startsWith('--')).map(one => path.resolve(one));
const way = option('--way', 'main'), times = Number(option('--times', 3)), skip = option('--skip', '').split(',').filter(one => one);
const NEAR = 2, THERE = 5; // blocks
const LONGEST_S = 180; // for one of the places
const REST_MS = 1200; // at each place

const task = JSON.parse(readFileSync(task_file, 'utf8')), saves = path.join(game, 'saves');
const places = task.hidden.places.slice(1).filter(({ name }) => !skip.some(word => name.includes(word)));
if (option('--back')) places.push(task.hidden.places.find(({ name }) => name === option('--back')));
let lib = null, link = null;

const console_says = async (command) => (await lib.driver('console', { command })).text;

/** Where one stands at a place, under the leaves. */
async function heightAt(x, z) {
    await console_says(`forceload add ${x} ${z}`);
    await until('the ground', async () => /passed/.test(await console_says(`execute if loaded ${x} 0 ${z}`)), 30);
    // creatures are loaded a little later than the ground
    const height = await until(`the ground at ${x}, ${z}`, async () => {
        await console_says('kill @e[type=marker,tag=ground]');
        await console_says(`execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run summon marker ~ ~ ~ {Tags:["ground"]}`);
        return /-?[\d.]+(?=d?$)/.exec((await console_says('data get entity @e[type=marker,tag=ground,limit=1] Pos[1]')).trim())?.[0] || await sleep(300);
    }, 30);
    await console_says('kill @e[type=marker,tag=ground]');
    await console_says(`forceload remove ${x} ${z}`);
    return Math.floor(Number(height));
}

/** A bot that has never seen anything, with its own connection. */
async function newBot(seed) {
    if (link) await link.close();
    link = new ClientLink({ port: RELAY_PORT, token });
    const body = new ClientBody(link);
    if (way !== 'main') {
        const { WAYS } = await import('../../tests/client/go_to/ways.js'), { getReady } = await import('../../src/body/calm/calm_walk.js');
        body.calm = { ...WAYS[way].calm, seed };
        getReady();
    }
    await link.listen();
    await until('the mod to connect', () => link.connected && body.state, 30);
    return new TaskRunner(body, TASKS);
}

async function walk(n) {
    const { title } = task, start = task.start.at;
    rmSync(path.join(saves, title), { recursive: true, force: true });
    spawnSync('unzip', ['-q', zip, '-d', saves]);
    await lib.oldWorld(title);
    await lib.focus();
    // between the places too, which the land has to be there for
    const steps = [start, ...places.map(({ at }) => at)].flatMap(([x, z], i, all) => i ? Array.from({ length: 5 }, (_, k) => ({ x: all[i - 1][0] + (x - all[i - 1][0]) * k / 4, z: all[i - 1][1] + (z - all[i - 1][1]) * k / 4 })) : []);
    await makeLand(lib, steps, until, 12);
    const goals = [];
    for (const { name, at: [x, z], y } of places) goals.push({ name, x, z, y: y ?? await heightAt(x, z) });
    const yaw = { south: 0, west: 90, north: 180, east: -90 }[task.start.facing];
    await console_says(`tp @a ${start[0] + 0.5} ${await heightAt(...start)} ${start[1] + 0.5} ${yaw} 0`);
    await sleep(8000);
    const runner = await newBot(1 + n * 7919);
    await sleep(1000);
    const file = await begin(lib), legs = [];
    for (const { name, x, y, z } of goals) {
        const began = Date.now(), stop = setTimeout(() => runner.stop('too long'), LONGEST_S * 1000);
        const said = await runner.run('goTo', { target: { block_loc: [x, y, z] }, closeness: NEAR }, { name: 'walker' }).catch(error => ({ message: error.message }));
        clearTimeout(stop);
        const now = await lib.status(), left = Math.hypot(now.x - x, now.y - y, now.z - z);
        legs.push({ name, seconds: (Date.now() - began) / 1000, left, health: now.health });
        console.log(`${way} ${n + 1}: ${left <= THERE ? 'there' : 'NOT THERE'}, ${name}, ${((Date.now() - began) / 1000).toFixed(1)} s${left <= THERE ? '' : `, ${left.toFixed(1)} blocks away: ${said.message}`}`);
        if (left > THERE) { // the next one is walked from where it begins, and what comes before this moment is no way of walking
            await console_says(`tp @a ${x + 0.5} ${y} ${z + 0.5}`);
            await sleep(2000);
        }
        await sleep(REST_MS);
    }
    await runner.release?.();
    await end(lib);
    await sleep(1500);
    copyFileSync(file, path.join(folder, `${way}-${n + 1}.mctr`));
    writeFileSync(path.join(folder, `${way}-${n + 1}.json`), JSON.stringify({ way, legs, pace: await lib.pace() }));
    await leave(lib);
}

async function main() {
    mkdirSync(folder, { recursive: true });
    useVersion('26.1');
    about('The bot goes from place to place in the world of a task, recorded as a person was');
    lib = await open({ options: ['renderDistance:12', 'fov:0.0', 'maxFps:120'] });
    for (let n = 0; n < times; n++) await walk(n);
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
}).finally(async () => {
    lib?.endGame();
    await link?.close();
    killAll();
    await sleep(1000);
    if (existsSync(saves)) rmSync(path.join(saves, task.title), { recursive: true, force: true });
    removeTemp();
    process.exit();
});
