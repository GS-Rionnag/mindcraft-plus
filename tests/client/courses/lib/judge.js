// Tells which candidate is better than the first. The owner's order: inside what a person's hands can do, unhurt, looking no
// odder, and then the time.

import { beyondHuman } from './limits.js';
import { compareScores, mean } from './stats.js';

const LESS_SAFE = 0.5; // of 100, on average. A candidate that arrives worse than that is not better, however fast
const MORE_NODS = 0.5; // a run
const MORE_JITTER = 0.5; // a second
const MORE_TURNING = 0.1; // of what the first turns
const MORE_ODD = 0.5; // a run
// how a run looks from outside, besides nods, turning and jitter. See moments.js
const ODD = { backs: 'turns back more', jerks: 'jerks its head more', let_go: 'lets go of keys more' };

// how steadily it holds the view on the way, see view.js: from which difference it counts, and the sign that is worse
const VIEW = {
    taken_back: { by: 1, worse: 1, says: difference => `it takes more turns back, ${signed(difference)} for 100 blocks` },
    taken_back_small: { by: 1, worse: 1, says: difference => `it takes more small turns back, ${signed(difference)} for 100 blocks` },
    turns: { by: 2, worse: 1, says: difference => `it turns more often, ${signed(difference)} for 100 blocks` },
    view_moves: { by: 0.05, worse: 1, says: difference => `its view moves more of the time, ${signed(100 * difference, 0)} of 100` },
    still_share: { by: 0.05, worse: -1, says: difference => `it holds its view still for less of the way at a time, ${signed(100 * difference, 0)} of 100` },
    looks_down: { by: 3, worse: 1, says: difference => `it looks further down while walking, ${signed(difference)}°` },
    looks_low: { by: 0.05, worse: 1, says: difference => `it looks more than 20° down for more of the way, ${signed(100 * difference, 0)} of 100` },
};

export const signed = (value, digits = 1) => (value > 0 ? '+' : '') + Number(value).toFixed(digits);

/** How well a run ended, from 0 to 100, whatever time it took: 50 and more for one that got there, and all of it for one unhurt. */
export function arrival({ success, progress = 0, deaths = 0, damage = 0, griefed = 0, flooded = 0 }) {
    const safety = Math.max(0, 1 - deaths * 0.5 - damage / 40);
    const care = Math.max(0, 1 - (griefed + flooded) / 10);
    return Math.round((success ? 50 + 50 * safety * care : 15 * progress * safety) * 10) / 10;
}

/** What a row has under a key, for two candidates: a pair of lists for each course. */
function pairs(rows, courses, first, second, key) {
    const of = (candidate, course) => rows.filter(row => row.candidate === candidate && row.course === course).map(row => typeof key === 'function' ? key(row) : row[key]);
    return courses.map(course => [of(first, course), of(second, course)]);
}

/**
 * The place of every run among those of both on its course, from 0 for the worst to 100 for the best: first by how it arrived,
 * and between two that arrived alike by the time. Runs that are the same in both share a place.
 */
function places(rows, courses, first, second) {
    const place = new Map();
    for (const course of courses) {
        const of = rows.filter(row => row.course === course && [first, second].includes(row.candidate));
        const compare = (a, b) => arrival(a) - arrival(b) || (a.success && b.success ? b.time - a.time : 0);
        for (const row of of) {
            const [below, same] = [of.filter(other => compare(other, row) < 0).length, of.filter(other => compare(other, row) === 0).length];
            place.set(row, of.length > 1 ? 100 * (below + (same - 1) / 2) / (of.length - 1) : 50);
        }
    }
    return place;
}

/**
 * How a candidate moves beside the first, as one sees it, where both get there.
 * @returns {{problem: string | null, says: string, known: boolean}} problem is in what way it looks odder. known is false
 *   when there is too little to tell that it does not nod more.
 */
function looksBeside(rows, courses, first, name, limit) {
    const known = rows.filter(row => row.nods !== null && row.nods !== undefined);
    const bad = (problem) => ({ problem, says: problem, known: true });
    const told = (result) => !!result && result.verdict !== 'too few runs';
    const compare = (key) => compareScores(pairs(known.filter(row => row.success), courses, first, name, key), limit);
    // with no course that both pass, all the runs have to do for the nods. How far it turned says nothing then
    const nods = compare('nods') ?? compareScores(pairs(known, courses, first, name, 'nods'), limit);
    if (nods && (nods.difference >= MORE_NODS || nods.verdict === 'better')) return bad(`it nods more, ${signed(nods.difference)} a run`);
    const turned = compare('turned');
    if (turned?.verdict === 'better' && turned.difference > MORE_TURNING * mean(known.filter(row => row.candidate === first && row.success).map(row => row.turned)))
        return bad(`it turns its head more, ${signed(turned.difference)}° a run`);
    const shaking = compare('jitter');
    if (shaking?.verdict === 'better' && shaking.difference > MORE_JITTER) return bad(`its view jitters more, ${signed(shaking.difference)} a second`);
    if (known.every(row => row.jerks !== undefined)) for (const [key, words] of Object.entries(ODD)) {
        const odd = compare(key);
        if (odd?.verdict === 'better' && odd.difference >= MORE_ODD) return bad(`it ${words}, ${signed(odd.difference)} a run`);
    }
    // a run with hardly any way has none of these
    for (const [key, { by, worse, says }] of Object.entries(VIEW)) {
        const held = compareScores(pairs(known.filter(row => row.success && row[key] !== undefined), courses, first, name, key), limit);
        if (held?.verdict === (worse > 0 ? 'better' : 'worse') && worse * held.difference >= by) return bad(says(held.difference));
    }
    if (!told(nods)) return { problem: null, says: 'not known', known: false };
    return { problem: null, says: told(turned) && told(shaking) ? 'no odder' : 'nods no more, the rest not known', known: true };
}

/**
 * A candidate beside the first.
 * @param {Object[]} rows - all runs, those with an error too.
 * @param {number} limit - how unlikely luck has to be before a difference is called one.
 * @returns {{name, kind, verdict, score, place, time, faster, looks}} kind is 'better', 'worse', 'same', 'few' for too few runs,
 *   'no' for one that something keeps from being better, or 'none' when no course was run by both. verdict says it in words.
 */
function compare(rows, courses, first, name, limits, limit) {
    const valid = rows.filter(row => !row.error);
    const score = compareScores(pairs(valid, courses, first, name, 'score'), limit);
    if (!score) {
        const own = rows.find(row => row.candidate === name && row.error);
        const never = own && !valid.some(row => row.candidate === name);
        return { name, kind: 'none', verdict: never ? `**it has no valid run**: ${own.error}` : 'no course was run by both' };
    }
    const order = places(valid, courses, first, name);
    const place = compareScores(pairs(valid, courses, first, name, row => order.get(row)), limit);
    // runs with an error are in no mean, so who has them where it is hard would look good for it. Whose fault they are cannot
    // be told: a mod can bring the game down, slow the PC, or take its own input for the owner's
    // and course by course, as errors of the first elsewhere do not make up for those on the hard one
    const errors = (candidate, course) => rows.filter(row => row.candidate === candidate && row.course === course && row.error).length;
    const erring = (one, other) => courses.filter(course => errors(one, course) > errors(other, course))
        .map(course => `${errors(one, course)} on ${course}, where ${other} had ${errors(other, course)}`).join('; ');
    const more = erring(name, first), fewer = erring(first, name);
    const has = (candidate, course) => valid.some(row => row.candidate === candidate && row.course === course);
    const missing = courses.filter(course => has(first, course) && !has(name, course));
    const unsettled = more ? `it had more errors: ${more}` : missing.length ? `it has no valid run of ${missing.join(', ')}` : null;

    const beyond = (candidate) => valid.filter(row => row.candidate === candidate).map(row => limits && beyondHuman(row, limits)).filter(text => text);
    const share = (candidate) => beyond(candidate).length / valid.filter(row => row.candidate === candidate).length;
    const inhuman = share(name) > share(first) ? `beyond a person: ${beyond(name)[0]}, in ${beyond(name).length} runs` : null;
    const ended = compareScores(pairs(valid, courses, first, name, arrival), limit);
    const less_safe = ended.difference < -LESS_SAFE ? `it got there less often or more hurt, ${signed(ended.difference)} of 100` : null;
    const looks = looksBeside(valid, courses, first, name, limit);
    const time = compareScores(pairs(valid.filter(row => row.success), courses, first, name, 'time'), limit);

    const { verdict: found } = place;
    let [kind, verdict] = { 'better': ['better', '**better**'], 'worse': ['worse', '**worse**'], 'too few runs': ['few', '**too few runs**'] }[found] ?? ['same', '**no difference shown**'];
    if (found !== 'worse' && unsettled) [kind, verdict] = ['no', `**not settled: ${unsettled}** (${found} otherwise)`];
    else if (found === 'worse' && fewer && !more) [kind, verdict] = ['no', `**not settled: ${first} had more errors: ${fewer}** (worse otherwise)`];
    else if (found === 'better') {
        const but = inhuman ?? less_safe ?? looks.problem;
        if (but) [kind, verdict] = ['no', `**not better: ${but}** (better otherwise)`];
        else {
            verdict += ended.verdict === 'better' ? ', gets there more often or less hurt' : ', as safe and faster';
            if (!looks.known) verdict += ', but how it moves its head is not known';
        }
    }
    const but = unsettled ?? inhuman ?? less_safe ?? looks.problem;
    return { name, kind, verdict, score, place, time, faster: time?.verdict === 'worse', but, looks: looks.says };
}

/** All candidates but the first beside it. @param {Object} run - what results.json holds. */
export function compareAll({ candidates, courses, rows, options }) {
    const [first, ...others] = candidates.map(({ name }) => name);
    const limit = 0.05 / Math.max(1, others.length); // the more that are tried, the sooner one of them is lucky
    return others.map(name => compare(rows, courses, first, name, options.limits, limit));
}

/** The names of those that are better, the best first. */
export const winners = (compared) => compared.filter(({ kind }) => kind === 'better').sort((a, b) => b.place.difference - a.place.difference).map(({ name }) => name);
