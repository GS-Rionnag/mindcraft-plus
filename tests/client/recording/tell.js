// Tells a stretch of a run in lines, one for each tick in which something changed. It says what was, and never guesses why.

import { KEYS, KEY, STATE } from '../courses/lib/ticks.js';
import { BREAK } from '../courses/lib/motion.js';
import { turnBetween } from '../courses/lib/limits.js';

const TICK_S = 0.05;
const STANDING = 0.02; // blocks in a tick
const TURNING = 0.7; // degrees in a tick
const ENDED = 3; // ticks without a turn, after which it is over
const SHORT = 2; // degrees of a turn that is not worth a line

const fmt = (value, digits = 1) => Number(value).toFixed(digits);
const names = (keys) => KEYS.filter(name => keys & KEY[name]);
const all = (list) => list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list.join('');

export function targetText(target) {
    if (!target) return 'nothing';
    if (target.block) return `${target.block} ${target.at.join(' ')}`;
    const { height, sideways } = target.spot ?? {};
    return `${target.kind} ${fmt(target.distance)} blocks off${height === undefined ? '' : `, ${fmt(height, 2)} up its body and ${fmt(Math.abs(sideways), 2)} to the ${sideways < 0 ? 'left' : 'right'}`}`;
}

const place = (target) => target ? target.block ? `${target.block} ${target.at}` : `${target.id}` : '';

function eventText({ kind, text, data = {} }) {
    const who = kind === 'order' && data.by?.length ? ` (${data.by.map(({ name, file, line }) => `${name}, ${file}:${line}`).join('; ')})` : '';
    switch (kind) {
        case 'broke': return `the ${data.block} at ${data.at.join(' ')} breaks`;
        case 'blow': return `hits ${data.foe} with ${data.weapon}: ${data.damage} damage, ${fmt(100 * data.charge, 0)}% charged${data.critical ? ', critical' : ''}${data.killed ? ', and kills it' : ''}`;
        case 'aim': return `the crosshair is ${fmt(data.height, 2)} up its body, ${fmt(data.distance)} blocks off`;
        case 'harm': return `loses ${data.damage} health to ${data.by ?? data.cause}`;
        case 'order': return `${text}${who}`;
        case 'chapter': return `-- ${text} --`;
        case 'question': return 'asks what to do next';
        case 'answer': return `is told: ${text}`;
        case 'task': return `begins: ${text}`;
        case 'report': return `reports: ${text.replace(/\s+/g, ' ').slice(0, 300)}`;
        case 'stuck': return `was stuck: ${text}`;
        default: return `${kind}${text ? `: ${text}` : ''}`;
    }
}

/**
 * @param {Object[]} rows - of the whole recording.
 * @param {Object[]} events - of the whole recording.
 * @param {number} from - the first row to tell of, and to the last.
 * @returns {string[]} lines such as "31.90 s  row 638  holds W and attack, 3.1 blocks a second".
 */
export function tell(rows, events, from = 0, to = rows.length - 1) {
    const lines = [];
    const last = Math.min(to, rows.length - 1);
    const at = new Map();
    for (const event of events) if (event.n >= from && event.n <= last) at.set(event.n, [...at.get(event.n) ?? [], event]);
    const put = (n) => !!(rows[n].flags & BREAK); // it was put there, or came back to life
    const moves = (n) => n > 0 && !put(n) && Math.hypot(...rows[n].at.map((value, axis) => value - rows[n - 1].at[axis])) > STANDING;
    // for how long it goes on as it is, up to the end of the stretch
    const lasts = (n, test) => { let end = n; while (end < last && test(end + 1)) end++; return (end - n + 1) * TICK_S; };
    const turn = (n) => n > 0 && !put(n) ? turnBetween(rows[n - 1], rows[n]) : [0, 0];
    let turned_to = from - 1;
    for (let n = Math.max(0, from); n <= last; n++) {
        const [row, before] = [rows[n], n > from ? rows[n - 1] : null];
        const said = (at.get(n) ?? []).map(eventText);
        if (!before || row.keys !== before.keys) {
            const [now, then] = [names(row.keys), before ? names(before.keys) : []];
            const gone = then.filter(name => !now.includes(name));
            const come = now.filter(name => !then.includes(name));
            const text = [];
            if (come.length) text.push(`${before ? 'presses' : 'holds'} ${all(come)}`);
            if (gone.length) text.push(`lets go of ${all(gone)}`);
            // what stayed down is worth saying only when something did
            if (before && now.length > come.length) text.push(`holds ${all(now)}`);
            if (!before && !now.length) text.push('no key is down');
            said.push(text.join(', '));
        }
        if (!before || moves(n) !== moves(n - 1)) {
            const long = lasts(n, k => moves(k) === moves(n));
            if (moves(n)) said.push(`moves for ${fmt(long, 2)} s, ${fmt(Math.hypot(...[0, 2].map(axis => rows[Math.min(last, n + Math.round(long / TICK_S) - 1)].at[axis] - row.at[axis])))} blocks`);
            else if (long >= 0.1) said.push(`stands still for ${fmt(long, 2)} s`);
        }
        if (n > turned_to && Math.hypot(...turn(n)) > TURNING) {
            let [end, still] = [n, 0];
            const sum = turn(n);
            for (let k = n + 1; k <= last && still < ENDED; k++) {
                const by = turn(k);
                if (Math.hypot(...by) > TURNING) [end, still] = [k, 0];
                else still++;
                sum[0] += by[0];
                sum[1] += by[1];
            }
            turned_to = end;
            const ways = [];
            if (Math.abs(sum[0]) >= SHORT) ways.push(`${fmt(Math.abs(sum[0]), 0)}° to the ${sum[0] < 0 ? 'left' : 'right'}`);
            if (Math.abs(sum[1]) >= SHORT) ways.push(`${fmt(Math.abs(sum[1]), 0)}° ${sum[1] < 0 ? 'up' : 'down'}`);
            if (ways.length) said.push(`turns ${all(ways)} in ${fmt((end - n + 1) * TICK_S, 2)} s, to ${fmt(Math.abs(rows[end].pitch), 0)}° ${rows[end].pitch < 0 ? 'above' : 'below'} the horizon`);
        }
        if (before) {
            if (row.target !== undefined && place(row.target) !== place(before.target) || place(before.target) && row.target === undefined) said.push(`crosshair on ${targetText(row.target)}`);
            if (row.health !== before.health) said.push(`health ${row.health > before.health ? 'up' : 'down'} to ${fmt(row.health)}`);
            if (row.slot !== before.slot) said.push(`takes slot ${row.slot} in hand`);
            if (row.screen !== before.screen) said.push(row.screen ? `the screen ${row.screen} opens` : 'the screen closes');
            if (row.ground !== before.ground) said.push(row.ground ? 'lands' : 'leaves the ground');
            const bumps = (one) => !!((one.state ?? 0) & STATE.bump);
            if (bumps(row) && !bumps(before)) said.push('runs into something');
        } else if (row.target) said.push(`crosshair on ${targetText(row.target)}`);
        const text = said.filter(one => one);
        if (text.length) lines.push(`${fmt(n * TICK_S, 2).padStart(7)} s  row ${n}  ${text.join('; ')}`);
    }
    return lines;
}
