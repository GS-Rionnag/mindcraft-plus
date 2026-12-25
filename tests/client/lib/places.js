// Folders, files and ports of a test client.

import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const mod = path.join(root, 'client-mod');
export const game = path.join(mod, 'run/dev'); // the test client's own game folder
export const token = randomBytes(32).toString('hex');

// test clients in two worktrees can run at once when each has a slot of its own
const SLOT = 10 * Number(process.env.CLIENT_TEST_SLOT ?? 0);
export const MINDSERVER_PORT = 8097 + SLOT;
export const AGENT_PORT = 8796 + SLOT;
export const RELAY_PORT = 8797 + SLOT;
export const DRIVER_PORT = 8798 + SLOT;
export const WORLD_PORT = 8799 + SLOT; // where the second player of the test comes in

let temp = null; // made when it is first needed, so that --list leaves none behind

/** Writes a JSON file that is gone after the test, and returns its path. */
export function tempFile(name, content) {
    temp ??= mkdtempSync(path.join(tmpdir(), 'mindcraft-client-test-'));
    writeFileSync(path.join(temp, name), JSON.stringify(content));
    return path.join(temp, name);
}

export function removeTemp() {
    if (temp) rmSync(temp, { recursive: true, force: true });
    temp = null;
}
