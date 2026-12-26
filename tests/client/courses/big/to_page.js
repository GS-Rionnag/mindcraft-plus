// Puts the filmed days of a run on another machine where the page of recordings finds them, once they are back on this PC:
//   node tests/client/courses/big/to_page.js results/<name>
// The page then shows the one that was named the latest there. A day whose film did not come along stays where it is.

import { cpSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { list, readRunJson, recordings_folder, show } from '../../recording/store.js';

/** @returns {{brought: string[], without: string[], latest: string | null}} the ids of the days: brought now or before, and those without their film. */
export function bring(from, to = recordings_folder()) {
    const days = list(from), id = (dir) => path.basename(dir);
    const [films, others] = [true, false].map(has => days.filter(dir => existsSync(path.join(dir, 'film.mp4')) === has));
    // notes of the owner may be in one that is there already
    for (const dir of films) if (!existsSync(path.join(to, id(dir)))) cpSync(dir, path.join(to, id(dir)), { recursive: true });
    const named = path.join(from, 'shown.json');
    const latest = existsSync(named) ? JSON.parse(readFileSync(named, 'utf8')).latest : null;
    const there = latest && films.some(dir => id(dir) === latest) ? latest : null;
    if (there) show(to, { latest: there });
    return { brought: films.map(id), without: others.filter(dir => readRunJson(dir).film).map(id), latest: there };
}

if (fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    if (!process.argv[2]) throw new Error('Name the folder in results/.');
    const { brought, without, latest } = bring(path.join(path.resolve(process.argv[2]), 'recordings'));
    console.log(`On the page: ${brought.join(', ') || 'none'}. The latest is ${latest ?? 'as it was'}.${without.length ? ` The film did not come along: ${without.join(', ')}.` : ''}`);
}
