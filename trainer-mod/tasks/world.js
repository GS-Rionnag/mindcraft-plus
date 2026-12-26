// Makes the world of a task, ready to be unpacked into the saves folder of a game:
//   node trainer-mod/tasks/world.js trainer-mod/tasks/letter.json
//   node trainer-mod/tasks/world.js trainer-mod/tasks/letter.json --walk    the bot then goes from place to place in it, and a picture is taken at each
// It goes to trainer-mod/worlds/<id>.zip, with one folder in it, named like the task. It is the land of the seed as in the tests of the bot, and what the places build.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import nbt from 'prismarine-nbt';
import { gzipSync } from 'node:zlib';
import { ClientBody } from '../../src/body/client_body.js';
import { ClientLink } from '../../src/body/client_link.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { useVersion } from '../../src/utils/mcdata.js';
import { killAll, sleep, until } from '../../tests/client/lib/checks.js';
import { RELAY_PORT, game, removeTemp, token } from '../../tests/client/lib/places.js';
import { F8, leave, open, trainer } from '../../tests/client/trainer/game.js';
import { readTask, shown } from './check.js';

// a quiet morning that stays, without anything that harms
const RULES = { advance_time: false, advance_weather: false, spawn_phantoms: false, spawn_wandering_traders: false, spawn_patrols: false, immediate_respawn: true, keep_inventory: true, respawn_radius: 0 };
const MORNING = 1000;
const AROUND = 112; // blocks kept loaded around a place while it is built: a village reaches that far
const BAD = /^(Unknown|Incorrect|Invalid|Expected|That position|Could not|No entity|Failed|There is no)|not loaded|<--\[HERE\]/m;

const [file] = process.argv.slice(2).filter(word => !word.startsWith('--'));
const walk = process.argv.includes('--walk');
const task = readTask(file);
const saves = path.join(game, 'saves');
const out = path.join(trainer, 'worlds');
const zip = path.join(out, `${task.id}.zip`);
let lib = null;

async function must(command) {
    const { text } = await lib.driver('console', { command });
    if (BAD.test(text)) throw new Error(`${command}: ${text}`);
    return text;
}
/** On the ground at a place, under the leaves. */
const there = ([x, z], command) => `execute positioned ${x} 0 ${z} positioned over motion_blocking_no_leaves run ${command}`;

async function build() {
    await lib.newWorld(task.seed);
    for (const [rule, value] of Object.entries(RULES)) await must(`gamerule ${rule} ${value}`);
    await must('weather clear');
    await must(`time set ${MORNING}`);
    for (const { name, at: [x, z], y, build = [] } of task.hidden.places.filter(place => place.build)) {
        const area = `${x - AROUND} ${z - AROUND} ${x + AROUND} ${z + AROUND}`;
        await must(`forceload add ${area}`);
        await until(`the land at ${name}`, async () => (await Promise.all([[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]].map(([i, j]) => lib.driver('console', { command: `execute if loaded ${x + i * AROUND} 0 ${z + j * AROUND}` })))).every(({ text }) => /passed/.test(text)) || await sleep(500), 90);
        const ground = y ?? await heightAt(x, z); // before anything is built there
        for (const command of build) await must(`execute positioned ${x} ${ground} ${z} run ${command}`);
        await must(`forceload remove ${area}`);
        console.log(`built: ${name}`);
    }
    await lib.driver('console', { command: 'kill @e[type=item]' });
    const turn = { south: 0, west: 90, north: 180, east: -90 }[task.start.facing];
    const start = task.start.at.map(one => one + 0.5);
    await must(`tp @a ${start[0]} 200 ${start[1]} ${turn} 0`);
    await sleep(1500);
    await must(there(start, 'tp @a ~ ~ ~'));
    await must(there(task.start.at, `setworldspawn ~ ~ ~ ${turn} 0`));
    await sleep(1000);
    const made = lib.keepWorld();
    await leave(lib);
    return made;
}

/** The world as it goes to a player: with a name, the task, and without whoever built it. */
async function pack(made) {
    const folder = path.join(saves, task.title);
    rmSync(folder, { recursive: true, force: true });
    renameSync(path.join(saves, made), folder);
    const level = path.join(folder, 'level.dat');
    const { parsed } = await nbt.parse(readFileSync(level));
    const data = parsed.value.Data.value;
    data.LevelName = nbt.string(task.title);
    for (const name of ['Player', 'singleplayer_uuid']) delete data[name];
    writeFileSync(level, gzipSync(nbt.writeUncompressed(parsed)));
    for (const name of ['session.lock', 'level.dat_old', 'playerdata', 'players', 'stats', 'advancements']) rmSync(path.join(folder, name), { recursive: true, force: true });
    writeFileSync(path.join(folder, 'trainer-task.json'), JSON.stringify(shown(task), null, 2));
    mkdirSync(out, { recursive: true });
    rmSync(zip, { force: true });
    const { status, stderr, error } = spawnSync('zip', ['-qr', zip, task.title], { cwd: saves, encoding: 'utf8' });
    if (status !== 0) throw new Error(`The world was not packed: ${stderr ?? error}`);
    rmSync(folder, { recursive: true, force: true });
    console.log(`packed: ${zip}`);
}

/** Opens what was packed, as a player would, and has the bot go from place to place, recorded. */
async function tryIt(body, runner) {
    spawnSync('unzip', ['-q', zip, '-d', saves]);
    await lib.oldWorld(task.title);
    await lib.focus();
    await until('the body', () => body.state, 30);
    const shot = async (name) => {
        await sleep(3000); // for the land to be drawn
        await lib.driver('screenshot', { name: `${task.id}-${name.replaceAll(/\W+/g, '-')}.png` });
        await sleep(500);
    };
    await shot('0 begin');
    await lib.tap(F8);
    const began = Date.now();
    let number = 0, short = 0;
    for (const { name, at: [x, z], y: given } of task.hidden.places) {
        await must(`forceload add ${x} ${z}`);
        const y = given ?? await heightAt(x, z);
        const leg = Date.now();
        let said = '', left = Infinity;
        for (let again = 0; again < 3 && left > 6; again++) {
            runner.allow();
            said = await runner.run('goTo', { target: { block_loc: [x, y, z] }, closeness: 3 }).catch(error => error.message);
            const now = await lib.status();
            left = Math.hypot(now.x - x, given === undefined ? 0 : now.y - y, now.z - z);
        }
        if (left > 6) short++;
        console.log(`${left > 6 ? 'NOT THERE' : 'there'}: ${name}, ${Math.round((Date.now() - leg) / 1000)} s, ${left.toFixed(1)} blocks away. ${left > 6 ? JSON.stringify(said).slice(0, 400) : ''}`);
        await shot(`${++number} ${name}`);
        if (left > 6) { // the next leg is looked at from where it begins
            await must(`tp @a ${x + 0.5} ${y} ${z + 0.5}`);
            await shot(`${number} ${name} itself`);
        }
    }
    await lib.tap(F8);
    await sleep(1000);
    console.log(`the bot went to ${number - short} of ${number} places in ${Math.round((Date.now() - began) / 1000)} s`);
}

/** The feet of who stands there. */
async function heightAt(x, z) {
    await until('the ground', async () => /passed/.test((await lib.driver('console', { command: `execute if loaded ${x} 0 ${z}` })).text) || await sleep(200), 30);
    await must('kill @e[type=marker,tag=ground]').catch(() => {});
    await must(there([x, z], 'summon marker ~ ~ ~ {Tags:["ground"]}'));
    const text = await must('data get entity @e[type=marker,tag=ground,limit=1] Pos[1]');
    await must('kill @e[type=marker,tag=ground]');
    return Math.floor(Number(/-?[\d.]+(?=d?$)/.exec(text.trim())[0]));
}

async function main() {
    const link = new ClientLink({ port: RELAY_PORT, token });
    useVersion('26.1');
    const body = new ClientBody(link);
    const runner = new TaskRunner(body, TASKS);
    await link.listen();
    lib = await open({ options: ['renderDistance:12'] });
    await pack(await build());
    if (walk) await tryIt(body, runner);
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
}).finally(async () => {
    lib?.endGame();
    killAll();
    await sleep(500);
    if (existsSync(saves)) rmSync(path.join(saves, task.title), { recursive: true, force: true });
    lib?.removeWorld();
    removeTemp();
    process.exit();
});
