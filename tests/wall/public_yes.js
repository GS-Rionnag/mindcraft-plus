// What the owner has allowed everyone to see. A yes counts for exactly what they saw: a hash of the words, and of the whole file of a
// film. When one of them changes it waits for a new yes. Both programs work it out from here: the owner's page to ask, the public
// page to obey, so that a fault in the first alone shows nothing.
//
// settings.shown is {"ask <letter>" | "film <id>" | "wish <hash>": {what, texts, answers, key} | {no: true}}. key is made up at each
// yes, and all public addresses are made from it, so what was hidden and is shown again has new ones.

import { createHash, createHmac, randomBytes } from 'node:crypto';
import { answersOf, quotesOf, aboutOfLetter, hasPicture } from './public_view.js';
import { secretIn } from './public_words.js';

export const hashOf = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);
/** The public address of something, which tells nothing about it. */
export const addressFor = (key, what) => createHmac('sha256', key).update(what).digest('hex').slice(0, 32);

const quotesAsSeen = (entry) => quotesOf(entry).map(({ text, from_s, to_s }) => [text, from_s ?? null, to_s ?? null]);
export const askHash = (entry) => hashOf(['ask', entry.id, entry.at, quotesAsSeen(entry), aboutOfLetter(entry), hasPicture(entry)]);
export const answerHash = (entry, { text }) => hashOf(['answer', entry.id, text]);
export const wishHash = ({ say }) => hashOf(['wish', say]);
/** All words that go out with a film. known.run is what recordings.about() gives. */
export const filmWords = ({ name }, run) => [name, run?.summary, ...run?.warnings ?? [], ...(run?.pauses ?? []).map(({ text }) => text), ...(run?.chapters ?? []).flatMap(({ title, result, against }) => [title, result, against])]
    .filter(text => typeof text === 'string' && text);
export const filmTextsHash = (listed, run) => hashOf(['film', filmWords(listed, run)]);

/**
 * Which of these texts are held back now. It belongs to a yes: the owner was told that they stay off, so when one of them would not any
 * more, because a list of words or names has changed, they are asked again.
 */
const offOf = (texts, names) => hashOf(texts.filter(text => text && secretIn(text, names)));
export const askOff = (entry, answers, names) => offOf([aboutOfLetter(entry), ...[...quotesOf(entry), ...answers].map(({ text }) => text)], names);
export const filmOff = (listed, run, names) => offOf(filmWords(listed, run), names);
export const wishOff = ({ say }, names) => offOf([say], names);

/** The yes for a letter: {key, answers: those that may be shown}, or null. */
export function yesToAsk(shown, entry, notes, names) {
    const yes = shown[`ask ${entry.id}`];
    if (!yes?.key || yes.what !== askHash(entry)) return null;
    const answers = answersOf(entry, notes).filter(answer => yes.answers?.includes(answerHash(entry, answer)));
    return yes.off === askOff(entry, answers, names) ? { key: yes.key, answers } : null;
}

/** The yes for a film: {key, sha}, where sha is the hash its file must have, or null. */
export function yesToFilm(shown, listed, run, names) {
    const yes = shown[`film ${listed.id}`];
    return yes?.key && typeof yes.what === 'string' && yes.texts === filmTextsHash(listed, run) && yes.off === filmOff(listed, run, names) ? { key: yes.key, sha: yes.what } : null;
}

/** Which films may be copied: the hash each file must have, and its id. */
export const filmsAllowed = (shown) => new Map(Object.entries(shown).filter(([name, yes]) => name.startsWith('film ') && yes?.key && /^[0-9a-f]{64}$/.test(yes.what)).map(([name, { what }]) => [what, name.slice(5)]));

export function yesToWish(shown, wish, names) {
    const yes = shown[`wish ${wishHash(wish)}`];
    return !!yes?.key && yes.off === wishOff(wish, names);
}

/**
 * Something the owner is asked about: {id, kind, title, texts, answers, picture, parts, see}. see changes with anything of it.
 * @param {Object} parts - what a yes writes down
 */
export function itemOf(kind, id, { title = null, texts = [], answers = [], picture = false, parts }) {
    return { id: `${kind} ${id}`, kind, title, texts, answers, picture, parts, see: hashOf(parts) };
}

/** How it stands with it: "yes", "no", "new" when it was never asked, or "more" when something of it was allowed and has changed since. */
export function standOf(shown, { id, parts }) {
    const was = shown[id];
    if (was?.no) return 'no';
    if (!was?.key) return 'new';
    return was.what === parts.what && was.texts === parts.texts && was.off === parts.off && (parts.answers ?? []).every(answer => was.answers?.includes(answer)) ? 'yes' : 'more';
}

/** What a yes writes down. The addresses stay when only answers were added. */
export const yesFor = (was, { parts }) => ({ ...parts, key: was?.key && was.what === parts.what ? was.key : randomBytes(16).toString('hex') });
