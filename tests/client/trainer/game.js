// A test game with the trainer mod in it, beside client-mod or alone, and a world that has a task.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { sleep, until } from '../lib/checks.js';
import { game, root } from '../lib/places.js';

export const trainer = path.join(root, 'trainer-mod');
export const recordings = path.join(game, 'trainer-recordings');
export const F8 = 297;

const filesOf = (folder) => readdirSync(folder, { withFileTypes: true }).flatMap(one => one.isDirectory() ? filesOf(path.join(folder, one.name)) : [path.join(folder, one.name)]);

/** Builds the mod with its checks, or finds what was built of the same code. @returns the folder with trainer.jar, load.jar and alone.jar */
export function buildTrainer() {
    const hash = createHash('sha256');
    for (const part of ['build.gradle', 'gradle.properties', 'settings.gradle', 'read-only-allowed.txt', 'buildSrc/build.gradle', 'buildSrc/src', 'src']) {
        const at = path.join(trainer, part);
        for (const file of statSync(at).isDirectory() ? filesOf(at).sort() : [at]) hash.update(path.relative(trainer, file)).update(readFileSync(file));
    }
    const store = path.join(process.env.MINDCRAFT_TESTS_HOME ?? path.join(trainer, 'build'), 'trainer-jars', hash.digest('hex').slice(0, 16));
    if (existsSync(store)) return store;
    const fresh = `${store}.${process.pid}`;
    const wrapper = path.join(root, 'client-mod', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
    const [command, first] = process.platform === 'win32' ? [wrapper, []] : ['sh', [wrapper]];
    const own_java = process.env.MINDCRAFT_TESTS_HOME ? ['-Porg.gradle.java.installations.auto-detect=false'] : [];
    const { status, stdout, stderr } = spawnSync(command, [...first, '-p', trainer, '--console=plain', ...own_java, `-PtestJars=${fresh}`, 'testJars'],
        { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 2 ** 26 });
    if (status !== 0) throw new Error(`The trainer could not be built.\n${(stdout + stderr).slice(-3000)}`);
    if (!existsSync(store)) renameSync(fresh, store);
    else rmSync(fresh, { recursive: true, force: true });
    return store;
}

/** lib/game.js, which reads what java is to be told when it is first asked for. @param {boolean} alone - without client-mod. @param {boolean} load - with the hands that never rest */
export async function open({ alone = false, load = false, options = [] } = {}) {
    const jars = buildTrainer();
    const mods = ['trainer', ...alone ? ['alone'] : [], ...load ? ['load'] : []].map(name => path.join(jars, `${name}.jar`));
    process.env.CLIENT_TEST_JVM = [process.env.CLIENT_TEST_JVM, `-Dfabric.addMods=${mods.join(path.delimiter)}`].filter(word => word).join(' ');
    const lib = await import('../lib/game.js');
    let built = await lib.buildClient();
    if (alone) {
        const with_mod = `${path.join(path.dirname(built.file), 'mod')}${path.delimiter}`;
        const text = readFileSync(built.file, 'utf8');
        if (!text.includes(with_mod)) throw new Error('client-mod is not where it was in the class path of the test client.');
        mkdirSync(game, { recursive: true });
        const file = path.join(game, 'alone.args');
        writeFileSync(file, text.replace(with_mod, ''));
        built = { ...built, file };
    }
    await lib.startGame({ built, options });
    await lib.driver('pause_unfocused', { on: false }); // the world stands still in a paused game
    return lib;
}

export const TASK = { id: 'try', title: 'The lost sheep', text: 'Somewhere behind the hills a sheep is said to wait for you. Go and see how it is, and be back when you feel like it.' };

/** Makes a world, puts a task into it and joins it again, since the trainer looks for one when a world opens. @returns its name */
export async function taskWorld(lib, seed, task = TASK) {
    await lib.newWorld(seed);
    const name = lib.keepWorld();
    writeFileSync(path.join(game, 'saves', name, 'trainer-task.json'), JSON.stringify(task));
    await leave(lib);
    await lib.oldWorld(name);
    await lib.focus();
    return name;
}

export async function leave(lib) {
    await lib.driver('leave').catch(() => {});
    await until('the title screen', async () => { const now = await lib.status(); return now.x === undefined && now.screen === 'TitleScreen'; }, 60);
    await sleep(500);
}

export const made = () => existsSync(recordings) ? readdirSync(recordings).sort().map(name => path.join(recordings, name)) : [];

/** Presses the key that begins a recording. @returns the new file */
export async function begin(lib) {
    const before = made();
    await lib.tap(F8);
    return until('the recording to begin', () => made().find(file => !before.includes(file)), 5);
}

export async function end(lib) {
    await lib.tap(F8);
    await sleep(500);
}

export const here = fileURLToPath(new URL('.', import.meta.url));
