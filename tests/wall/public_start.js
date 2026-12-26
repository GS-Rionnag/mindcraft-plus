// How the public program is started, so that it could do little even if somebody took it over.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { docs, public_folder } from './public_state.js';

const here = path.dirname(fileURLToPath(import.meta.url));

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
