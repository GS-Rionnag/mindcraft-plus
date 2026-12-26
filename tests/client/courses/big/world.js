// The world of the big run: made once, packed, and opened anew for each day. The packed ones are in results/land/worlds and not in git.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { sleep, until } from '../../lib/checks.js';
import { driver, keepWorld, newWorld, oldWorld, status } from '../../lib/game.js';
import { game } from '../../lib/places.js';
import { box, build } from './land.js';
import { Land } from './search.js';

export const results = path.join(path.dirname(fileURLToPath(import.meta.url)), '../results/land');
const worlds = path.join(results, 'worlds');
export const saves = path.join(game, 'saves');

// a quiet day on which nothing comes by itself
const RULES = { spawn_mobs: false, advance_time: false, advance_weather: false, immediate_respawn: true, keep_inventory: true, spawn_phantoms: false,
    spawn_wandering_traders: false, spawn_patrols: false, send_command_feedback: false, respawn_radius: 0 };
const MORNING = 1000;
const PART = 4; // chunks kept loaded with one command

export const run = async (command) => (await driver('console', { command })).text;
/** Runs a command that must work. */
async function must(command) {
    const said = await run(command);
    if (/^(Unknown|Incorrect|Invalid|Expected|That position|Could not|No entity)|not loaded/m.test(said)) throw new Error(`${command}: ${said}`);
}

export const mapOf = (seed) => new Land(JSON.parse(gunzipSync(readFileSync(path.join(results, `${seed}.json.gz`)))));

/** All blocks of a box and the creatures in it: {hash, creatures}. */
export const digest = ([from, to]) => driver('digest', { from, to });

/** Makes the world of a site of search.js in the running game, and leaves the player at the start with the clock stopped. @returns what describes it */
export async function make(site) {
    await newWorld(site.seed);
    await must('gamerule mob_drops false');
    await must('gamerule random_tick_speed 0');
    await must('tick freeze'); // nothing grows, flows or walks until all is there
    const made = build(mapOf(site.seed), site);
    const area = box(made);
    const [[x1, , z1], [x2, , z2]] = area;
    const step = 16 * PART;
    const parts = [];
    for (let x = x1; x < x2 + step; x += step) for (let z = z1; z < z2 + step; z += step) parts.push(`${x} ${z} ${Math.min(x + step - 1, x2 + 15)} ${Math.min(z + step - 1, z2 + 15)}`);
    for (const part of parts) await run(`forceload add ${part}`);
    await until('the land to be there', async () => !/not loaded/.test(await run(`setblock ${x2} 319 ${z2} air`)) || await sleep(500), 60).catch(() => {});
    for (const [rule, value] of Object.entries(RULES)) await must(`gamerule ${rule} ${value}`);
    await must('weather clear');
    await must('difficulty easy');
    await must(`time set ${MORNING}`);
    for (const command of made.commands) await run(command);
    // what the game itself put there differs from time to time
    await run('kill @e[type=!player]');
    await must('tick step 40'); // they lie there for a second
    await sleep(3000);
    await run('kill @e[type=!player]');
    await must('gamerule mob_drops true');
    await must('gamerule random_tick_speed 3');
    for (const command of made.creatures) await must(command);
    const start = made.places.start;
    await must(`setworldspawn ${start.join(' ')}`);
    await must(`spawnpoint @a ${start.join(' ')}`);
    await must(`tp @a ${start[0] + 0.5} ${start[1]} ${start[2] + 0.5} ${{ south: 0, west: 90, north: 180, east: -90 }[site.over]} 0`);
    const { hash, creatures, columns, bare } = await digest(area);
    await run('forceload remove all');
    return { site, places: made.places, area, hash, creatures, columns, bare };
}

export const hashOf = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Saves the running world, leaves it and packs it under a name. */
export async function pack(name, { columns: _, bare: __, ...about }) {
    await run('tick unfreeze');
    await driver('leave').catch(() => {});
    await until('the title screen', async () => (await status()).x === undefined, 60);
    await sleep(1000);
    const folder = keepWorld();
    mkdirSync(worlds, { recursive: true });
    rmSync(path.join(saves, folder, 'session.lock'), { force: true });
    const { status: code, stderr } = spawnSync('tar', ['-czf', `${name}.tgz`, '-C', path.relative(worlds, path.join(saves, folder)), '.'], { cwd: worlds, encoding: 'utf8' });
    if (code) throw new Error(`The world was not packed: ${stderr}`);
    writeFileSync(path.join(worlds, `${name}.json`), JSON.stringify({ ...about, file: hashOf(path.join(worlds, `${name}.tgz`)) }, null, 2));
    rmSync(path.join(saves, folder), { recursive: true, force: true });
}

/** Unpacks a world and joins it. @param {string} name - of one in the folder worlds, also starts/<world>/<chapter>. @returns what describes it, and the folder it is played in. */
export async function open(name) {
    const about = JSON.parse(readFileSync(path.join(worlds, `${name}.json`), 'utf8'));
    if (hashOf(path.join(worlds, `${name}.tgz`)) !== about.file) throw new Error(`The world ${name} is not the one that was packed.`);
    const folder = `big-${path.basename(name)}-${Date.now()}`;
    const to = path.join(saves, folder);
    mkdirSync(to, { recursive: true });
    const { status: code, stderr } = spawnSync('tar', ['-xzf', `${path.basename(name)}.tgz`, '-C', path.relative(path.dirname(path.join(worlds, name)), to)], { cwd: path.dirname(path.join(worlds, name)), encoding: 'utf8' });
    if (code) throw new Error(`The world was not unpacked: ${stderr}`);
    await oldWorld(folder);
    return { ...about, folder };
}

/** For a run that makes its world where it is not packed yet. */
export const packed = (name) => existsSync(path.join(worlds, `${name}.tgz`));
