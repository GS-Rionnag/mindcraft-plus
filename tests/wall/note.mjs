// Says what becomes of a note of the owner to a film. They read it on the page, so write it for them: plain words, no code terms.
//
// Usage: node note.mjs <number> <state> "<text>" [--picture <file.jpg|png>] [--run <id of the newer run>]
//        node note.mjs <number>          shows the note and what became of it
//
//   understood   what you saw in the film, why it is so, and what will be different, in three sentences. A picture is shown as "Like this?"
//   changing     it is being changed
//   look         look again: how often it was so before, and now. Needs --run, a newer film of this moment
//   kept         it is about what the bot decides, and is kept for the real brain
//
// Only the owner says "good" or "not yet", on the page.

import { copyFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { STATES, findNote, readJson, recordings_folder, setState } from './note_file.mjs';

const words = process.argv.slice(2);
const option = (name) => words.includes(name) ? words.splice(words.indexOf(name), 2)[1] : undefined;
const [picture, run] = [option('--picture'), option('--run')];
const [number, state, text] = words;

function say(what) {
    console.error(what);
    process.exit(2);
}

const found = /^\d+$/.test(number ?? '') ? findNote(number) : say('Usage: node note.mjs <number> <state> "<text>" [--picture <file>] [--run <id>]');
if (!found) say(`There is no note ${number} in ${recordings_folder}`);
if (!state) {
    console.log(JSON.stringify(found.note, null, 2));
} else {
    if (STATES[state]?.by !== 'agent') say(`An agent can set: ${Object.keys(STATES).filter(name => STATES[name].by === 'agent').join(', ')}`);
    if (!text?.trim()) say('Say it in words, for the owner');
    const newer = run && readJson(path.join(recordings_folder, run, 'run.json'));
    if (run && !newer) say(`There is no run ${run} in ${recordings_folder}`);
    if (state === 'look' && !(newer?.began > readJson(path.join(recordings_folder, found.run, 'run.json'))?.began)) say('"look" needs --run with a run that is newer than the one of the note');
    let kept = null;
    if (picture) {
        const type = path.extname(picture).toLowerCase();
        if (!existsSync(picture) || !['.jpg', '.png'].includes(type)) say(`Not a picture: ${picture}`);
        kept = `${state}-${found.note.states.length}${type}`;
        copyFileSync(picture, path.join(found.dir, kept));
    }
    if (state === 'look' && !newer.chapters?.some(({ id }) => id === found.note.chapter)) console.log(`${run} did not play the chapter of this note (${found.note.chapter}). The owner is shown its beginning, and told so.`);
    setState(number, state, { text: text.trim(), ...kept && { picture: kept }, ...run && { run } });
    console.log(`Note ${number}: ${state}`);
}
