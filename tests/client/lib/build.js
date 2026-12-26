// Builds the test client once, for all games that are started with the same code, and gives what java needs to start one.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { kill, sleep, start } from './checks.js';
import { mod } from './places.js';

// on a machine where every run has a new copy of the code, the builds are kept for all of them
const store = process.env.MINDCRAFT_TESTS_HOME ? path.join(process.env.MINDCRAFT_TESTS_HOME, 'dev-client') : path.join(mod, 'build/dev-client');
const OURS = ['build.gradle', 'gradle.properties', 'settings.gradle', 'src/dev']; // what goes into a build besides the mod
const MODS = ['src/main', 'input-only-allowed.txt'];

function contentOf(hash, file) {
    if (statSync(file).isDirectory()) {
        for (const name of readdirSync(file).sort()) {
            hash.update(name + '\0');
            contentOf(hash, path.join(file, name));
        }
    } else {
        hash.update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
    }
}

/** A name for the code and the options a build is made of. */
function nameOf(args) {
    const hash = createHash('sha256').update([process.platform, ...args.filter(arg => !arg.startsWith('-PmodSource='))].join('\0'));
    const other = args.find(arg => arg.startsWith('-PmodSource='))?.slice('-PmodSource='.length).replaceAll('"', '');
    for (const part of OURS) contentOf(hash, path.join(mod, part));
    for (const part of MODS) contentOf(hash, path.join(other ?? mod, part));
    return hash.digest('hex').slice(0, 16);
}

function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return error.code === 'EPERM';
    }
}

/** Two builds in one project get in each other's way. */
async function alone(work) {
    const lock = path.join(mod, 'build/dev-client.lock');
    mkdirSync(path.dirname(lock), { recursive: true });
    for (;;) {
        try {
            const file = openSync(lock, 'wx');
            writeFileSync(file, String(process.pid));
            closeSync(file);
            break;
        } catch (error) {
            if (!['EEXIST', 'EPERM', 'EBUSY'].includes(error.code)) throw error;
            try {
                const pid = Number(readFileSync(lock, 'utf8'));
                if (pid ? !alive(pid) : Date.now() - statSync(lock).mtimeMs > 10000) rmSync(lock, { force: true });
            } catch { /* let go meanwhile */ }
            await sleep(200);
        }
    }
    try {
        return await work();
    } finally {
        rmSync(lock, { force: true });
    }
}

/**
 * Builds the test client, or finds the build that was made of the same code before.
 * @param {string[]} args - for gradlew, such as -PmodSource="folder" for another version of the mod, and tasks to do as well.
 * @returns {Promise<{java, file, main, args, seconds}>} for startGame({ built }). seconds is how long it took.
 */
export async function buildClient({ args = [] } = {}) {
    const began = Date.now();
    const file = path.join(store, 'by-code', `${nameOf(args)}.json`);
    const known = () => {
        if (!existsSync(file)) return null;
        const built = JSON.parse(readFileSync(file, 'utf8'));
        if (!existsSync(built.java) || !existsSync(built.file)) return null;
        utimesSync(file, new Date(), new Date()); // so that one can see which are still used
        return { ...built, seconds: (Date.now() - began) / 1000 };
    };
    return known() ?? await alone(async () => {
        const now = known(); // another run may just have made it
        if (now) return now;
        mkdirSync(path.dirname(file), { recursive: true });
        const wrapper = path.join(mod, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
        if (process.platform !== 'win32') spawnSync('chmod', ['+x', wrapper]);
        const answer = `${file}.${process.pid}.new`; // two workspaces may build the same into one store
        // a machine with a folder of its own for tests has its own Java there as well
        const own_java = process.env.MINDCRAFT_TESTS_HOME ? ['-Porg.gradle.java.installations.auto-detect=false'] : [];
        const gradle = start(`"${wrapper}"`, ['--console=plain', ...own_java, ...args, `"-PdevClientStore=${store}"`, `"-PdevClientAnswer=${answer}"`, 'devClient'], { cwd: mod, shell: true });
        const code = await new Promise(resolve => { gradle.on('close', resolve); });
        kill(gradle);
        if (code || !existsSync(answer)) throw new Error(`The test client could not be built.\n${gradle.text.slice(-3000)}`);
        renameSync(answer, file);
        return known();
    });
}
