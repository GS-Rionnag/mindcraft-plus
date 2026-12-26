// What a task file must hold. Nothing here needs the game, so that tests/unit can ask it too.

import { readFileSync } from 'node:fs';

// words that would tell the player what is looked at
const HINTS = /\b(record|study|stud(y|ied)|measure|watch(ed)?|mouse|keys?|camera|sprint|jump|look(ing)? around|route|path|the way you|how you|bot|test)\b/i;
const at = (place) => Array.isArray(place) && place.length === 2 && place.every(Number.isInteger);

/** Reads a task and tells all that is wrong with it. */
export function readTask(file) {
    const task = JSON.parse(readFileSync(file, 'utf8'));
    const wrong = [];
    const must = (right, what) => { if (!right) wrong.push(what); };
    must(/^[a-z0-9-]{1,60}$/.test(task.id), 'id: up to 60 of a-z, 0-9 and -');
    must(/^[\w' ,-]{1,60}$/.test(task.title), 'title: up to 60 letters, it is the name of a folder too');
    must(typeof task.text === 'string' && task.text && task.text.length <= 1200, 'text: up to 1200 characters');
    must(Number.isSafeInteger(task.seed), 'seed: of the world, a whole number');
    must(at(task.start?.at) && ['north', 'east', 'south', 'west'].includes(task.start.facing), 'start: {"at": [x, z], "facing": "north"}');
    must(task.minutes > 0, 'minutes: how long about');
    must(task.hidden?.looks_at?.length && task.hidden.places?.length && task.hidden.places.every(place => place.name && at(place.at) && (place.y === undefined || Number.isInteger(place.y))), 'hidden: {"looks_at": [...], "places": [{"name", "at": [x, z]}]}');
    const hint = HINTS.exec(`${task.title} ${task.text}`);
    must(!hint, `title and text may not hint at what is looked at: "${hint?.[0]}"`);
    if (wrong.length) throw new Error(`${file}:\n  ${wrong.join('\n  ')}`);
    return task;
}

/** What goes into the world, for the mod to show. The hidden part and the places stay here. */
export const shown = ({ id, title, text }) => ({ id, title, text });
