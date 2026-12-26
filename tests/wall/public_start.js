// How the public program is started, so that it could do little even if somebody took it over.

import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { docs, public_folder } from './public_state.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const guest_folder = process.env.TEST_GUEST_DIR || `${public_folder}-guests`; // beside it, since the public program may read all that is in the other

/** What it is told of the environment it is started from, in which there may be keys: only what it needs. */
export function publicEnv(env) {
    return Object.fromEntries(Object.entries(env).filter(([name]) => /^(?:SystemRoot|PATH|LOCALAPPDATA|USERPROFILE|USERNAME|TEMP|TEST_\w+)$/i.test(name)));
}

/**
 * What node may do for it: read its own folder, the public one and the docs of this repository, whose words are no names, and write only
 * state.json. So it can neither start a program nor change what the owner allowed. Node has no such flag for the network.
 * @param {string} folder - has to be there already.
 */
export function publicFlags(folder = public_folder) {
    return ['--permission', ...[here, path.join(here, '../../package.json'), folder, ...docs].map(place => `--allow-fs-read=${place}`), `--allow-fs-write=${path.join(folder, 'state.json')}*`];
}

/** The same for the guests' program. It is told no name of the user, and where its folder is. */
export function guestEnv(env, folder = guest_folder) {
    return { ...Object.fromEntries(Object.entries(env).filter(([name]) => /^(?:SystemRoot|TEMP|TEST_GUEST_PORT|TEST_PUBLIC_HOSTS|TEST_WALL_DEBUG)$/i.test(name))), TEST_GUEST_DIR: folder };
}

/**
 * What node may do for it: read its own folder, the page for everyone and what the owner's page tells it, and write only into its box.
 * It cannot read the settings of the public page, in which all names are that nobody may know, nor what the owner's page keeps of the guests.
 * @param {string} folder - with box in it, has to be there already.
 */
export function guestFlags(folder = guest_folder) {
    const guests = path.join(here, 'guests');
    // node looks for package.json in each folder above a module
    const reads = [guests, path.join(here, 'public'), path.join(here, 'public_limits.js'), ...['.', '..', '../..'].map(up => path.join(here, up, 'package.json')), path.join(folder, 'out.json'), path.join(folder, 'box')];
    return ['--permission', '--disallow-code-generation-from-strings', ...reads.map(place => `--allow-fs-read=${place}`), `--allow-fs-write=${path.join(folder, 'box')}`];
}
