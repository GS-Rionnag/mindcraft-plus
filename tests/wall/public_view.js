// What the public page says. Everything that goes out passes through gate(): it is built anew from the fields named here, each of the
// kind named here, so nothing that is added to the owner's page shows up by itself.

import { namesSeen, plain, secretIn } from './public_words.js';

const MOST_TEXT = 6000;

/** The kinds of values. Each gives null for what it does not know. */
const text = (value, names) => typeof value === 'string' && value.trim() && !secretIn(value, names) ? plain(value).trim().slice(0, MOST_TEXT) : null;
const number = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const yes = (value) => value === true;
/** A name the program made up itself. */
const name = (value) => typeof value === 'string' && /^[0-9a-f]{16,32}$/.test(value) ? value : null;
const key = (value) => typeof value === 'string' && /^(?:[A-Z]|[0-9]|Space|Shift|Ctrl|Left button|Right button|Middle button)$/.test(value) ? value : null;
const day = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? value : null;

/** The day of a time, here. Nobody is told when exactly the owner sat at the computer. */
export const dayOf = (at) => typeof at === 'number' && Number.isFinite(at) ? new Date(at).toLocaleDateString('sv-SE') : null;

/** How the newer run of a pair fits: at the same place, at the same place with something else to do, or from the start of that part. */
const how = (value) => ['same', 'other', 'start'].includes(value) ? value : null;

const STRETCH = { film: name, from_s: number, to_s: number };
const WISH = [{ say: text, since: day }];

/** What changes all the time. */
export const NOW = {
    runs: [{ id: name, about: text, part: { n: number, of: number, about: text }, doing: text, hands: yes, keys: [key], health: number, food: number, seconds: number, picture: name }],
    more: number, // that run without a picture
    reached: yes,
    live: yes, // whether the owner shows them at all
};

/** The rest of the page. */
export const PAGE = {
    films: [{
        id: name, poster: name, name: text, day, seconds: number, width: number, height: number, older: yes, big: yes, best: yes,
        step: number, times: [number], // times only when the frames are not evenly apart
        summary: text, notices: [text], chapters: [{ title: text, from: number, to: number, result: text, against: text }], pauses: [{ from: number, to: number, text }],
        notes: [{ from: number, to: number, text, ask: name }],
    }],
    asks: [{ id: name, guest: yes, day, about: text, film: name, picture: name, quotes: [{ text, from_s: number, to_s: number }], answers: [{ text }], pairs: [{ before: STRETCH, now: STRETCH, place: how }] }],
    wishes: { there: WISH, checked: WISH, built: WISH },
};

/** A value anew, with only what the form names. */
export function gate(form, value, names = null) {
    if (typeof form === 'function') return form(value, names);
    if (Array.isArray(form)) return Array.isArray(value) ? value.map(entry => gate(form[0], entry, names)).filter(entry => entry !== null) : [];
    if (!value || typeof value !== 'object') return null;
    return Object.fromEntries(Object.entries(form).map(([field, inner]) => [field, gate(inner, Object.hasOwn(value, field) ? value[field] : null, names)]));
}

// ---- what of the inner data goes where ----

const own_run = /^here\/\d{13}-\d+$/; // how the queue names a run it started itself

/** Whether the picture of a run is surely that of a game the queue started. */
export const isSure = (view) => view.by_queue ?? own_run.test(view.key);

/** Whether a run is one that visitors see: a bot that plays now. */
export const isShown = (view) => view.state === 'runs' && view.game === true && view.tool === false;

/** What a run is about, but not when that is taken from its command or from why the agent runs it. */
const aboutOf = (view) => (view.about_told ?? (view.why !== null && !/^Runs /.test(view.about))) ? view.about : null;

export function runForAll({ id, view, now = null, picture = null, names = null, time = Date.now() }) {
    const { part } = view;
    const told = aboutOf(view);
    const about = told && !secretIn(told, names) ? told : 'The bot plays in the real game';
    const said = part?.about ?? part?.name;
    return {
        id, about, part: part && { n: part.n, of: part.of, about: said === about ? null : said }, // a test of one part says the same twice
        doing: now?.doing ?? view.doing, hands: Array.isArray(now?.keys), keys: now?.keys, health: now?.health, food: now?.food,
        seconds: view.started ? Math.max(0, Math.round((time - view.started) / 1000)) : null, picture,
    };
}

/** What the owner wrote in a letter, each with its place in the film: [{text, from_s, to_s}]. */
export const quotesOf = (entry) => entry.film ? entry.film.notes.map(note => ({ text: note.text, from_s: note.from_s, to_s: note.to_s })).filter(quote => quote.text)
    : entry.text ? [{ text: entry.text }] : [];

/**
 * What was answered to a letter, the oldest first: [{at, text}].
 * @param {Object[]} notes - the notes of its film, which can carry answers of their own.
 */
export const answersOf = (entry, notes = []) => [
    ...(entry.answers ?? []).map(answer => ({ at: Date.parse(answer.at) || null, text: answer.text })),
    ...notes.filter(note => note.letter === entry.id).flatMap(note => note.states ?? []).filter(state => state.text && ['understood', 'changing', 'look', 'kept'].includes(state.state)).map(({ at, text: said }) => ({ at, text: said })),
].sort((a, b) => a.at - b.at);

/** Letters that are prompts: sent, and not what the owner says to an answer. */
export const isAsk = (entry) => entry.state === 'sent' && !entry.note;

/** What the test of a letter was about, and whether its picture is shown: by the same rules as for one that is live. Older letters do not say it. */
export const aboutOfLetter = (entry) => !entry.film && entry.test?.about_told === true ? entry.test.about : null;
export const hasPicture = (entry) => entry.picture === true && !entry.moment?.old && !entry.film && entry.test?.by_queue === true;

/** Ordinary words in these texts that are names here too. */
export const seenIn = (texts, names) => [...new Set(texts.flatMap(words => namesSeen(words, names)))];

/**
 * What of a letter is held back: [{what, why, found}]. If the owner's own words are, none of it is shown.
 */
export function heldBack(entry, notes, names) {
    const look = (what, words) => { const secret = words && secretIn(words, names); return secret ? [{ what, ...secret }] : []; };
    return [...quotesOf(entry).flatMap(quote => look('your note', quote.text)), ...answersOf(entry, notes).flatMap(answer => look('an answer', answer.text)), ...look('what the test is about', aboutOfLetter(entry))];
}

/** A letter for everyone, or null when it is not for them. answers: those the owner allowed. */
export function askForAll({ id, entry, answers = [], film = null, picture = null, pairs = [], names }) {
    const quotes = quotesOf(entry);
    if (!isAsk(entry) || !quotes.length || quotes.some(quote => secretIn(quote.text, names))) return null;
    // one that is held back leaves no gap, as the owner is told on their page
    return { id, guest: !!entry.guest, day: dayOf(entry.at), about: aboutOfLetter(entry), film, picture: hasPicture(entry) ? picture : null, quotes, answers: answers.filter(answer => !secretIn(answer.text, names)), pairs };
}

/** When each frame shows, in short: the seconds of a frame if all are as long. */
function framesOf(times) {
    const step = times.length > 1 ? (times.at(-1) - times[0]) / (times.length - 1) : 0.05;
    return times.every((at, i) => Math.abs(at - i * step) < 0.002) ? { step } : { times: times.map(at => Math.round(at * 10000) / 10000) };
}

/**
 * A film for everyone.
 * @param {Object} listed - as the owner's page lists it
 * @param {Object} known - everything the owner's page knows about it
 * @param {{id, poster, width, height, times, end}} kept - the copy that is given out
 * @param {Map<string, {id, texts}>} asks - the letters that are shown, by their inner id. texts: what they say
 */
export function filmForAll({ listed, known, kept, asks }) {
    const { run } = known;
    return {
        id: kept.id, poster: kept.poster, name: listed.name, day: dayOf(listed.at), seconds: kept.end, width: kept.width, height: kept.height, older: !!listed.older, big: !!listed.run, best: !!listed.best, ...framesOf(kept.times),
        summary: run?.summary, notices: run?.warnings, pauses: run?.pauses, chapters: run?.chapters?.map(({ title, from, to, result, against }) => ({ title, from, to, result, against })),
        // only notes in a letter that is shown, and only as they were when it was allowed
        notes: (known.notes ?? []).filter(note => note.text && asks.get(note.letter)?.texts.includes(note.text)).map(({ from, to, text: said, letter }) => ({ from, to, text: said, ask: asks.get(letter).id })),
    };
}
