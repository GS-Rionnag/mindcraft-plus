// What a guest may write, checked. Both sides do it: the guests' program when it comes, and the owner's page when it takes it out of
// the box, as if nobody had looked at it before.

export const MOST = { text: 1000, lines: 40, points: 1500, name: 40, body: 48 * 1024 };
const FIELDS = new Map([['message', ['kind', 'text']], ['live', ['kind', 'text', 'live']], ['film', ['kind', 'text', 'film', 'from', 'to', 'lines']]]);
const MARKS = 4; // on one letter

/**
 * A text without anything that is not seen, or that changes how the rest is seen: no control characters, no signs that are hidden or
 * turn the direction, no private ones, no towers of accents. Lines end with \n only.
 */
export function clean(text) {
    return String(text).normalize('NFC').replaceAll(/\r\n?|[\u0085\p{Zl}\p{Zp}]/gu, '\n').replaceAll('\t', ' ')
        .replaceAll(/(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}\u2800]/gu, '')
        .replaceAll(new RegExp(`(\\p{M}{${MARKS}})\\p{M}+`, 'gu'), '$1').replaceAll(/[^\S\n]+/g, ' ').replaceAll(/ ?\n ?/g, '\n').replaceAll(/\n{3,}/g, '\n\n').trim();
}
/** A name on one line. The owner gives it. */
export const cleanName = (name) => [...clean(name).replaceAll(/\s+/g, ' ')].slice(0, MOST.name).join('').trim();

const only = (value, fields) => !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(field => fields.includes(field));
const frame = (value) => Number.isInteger(value) && value >= 0 && value < 1e7;
const share = (value) => typeof value === 'number' && value >= 0 && value <= 1;
const round = (value) => Math.round(value * 1e4) / 1e4;

function checkedLines(lines) {
    if (!Array.isArray(lines) || lines.length > MOST.lines) return null;
    let points = 0;
    for (const line of lines) {
        if (!only(line, ['frame', 'points']) || !frame(line.frame) || !Array.isArray(line.points) || !line.points.length) return null;
        points += line.points.length;
        if (points > MOST.points || !line.points.every(point => Array.isArray(point) && point.length === 2 && point.every(share))) return null;
    }
    return lines.map(({ frame: at, points: all }) => ({ frame: at, points: all.map(([x, y]) => [round(x), round(y)]) }));
}

/**
 * A note as it may be kept, built anew: {kind: 'message', text}, {kind: 'live', live, text} or {kind: 'film', film, from, to, lines, text}.
 * null when anything of it is not as it should be. film and live are names the public page made up.
 */
export function checkedNote(note) {
    const kind = note?.kind, fields = typeof kind === 'string' && FIELDS.get(kind);
    if (!fields || !only(note, fields) || typeof note.text !== 'string' || note.text.length > 4 * MOST.text) return null;
    const text = clean(note.text);
    if (text.length > MOST.text) return null;
    if (kind === 'film') {
        const lines = checkedLines(note.lines ?? []);
        if (!lines || typeof note.film !== 'string' || !/^[0-9a-f]{32}$/.test(note.film) || !frame(note.from) || !frame(note.to) || note.to < note.from || !text && !lines.length) return null;
        return { kind, film: note.film, from: note.from, to: note.to, lines, text };
    }
    if (!text) return null;
    return kind === 'live' ? typeof note.live === 'string' && /^[0-9a-f]{16}$/.test(note.live) ? { kind, live: note.live, text } : null : { kind, text };
}
