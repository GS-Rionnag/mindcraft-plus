// Tells which candidate is better than the first. The owner's order: inside what a person's hands can do, there and alive, unhurt,
// looking no odder, and then the time. What comes later never makes up for what comes before, and no course for another.

import { beyondHuman } from './limits.js';
import { compareScores, mean } from './stats.js';

const LESS_SAFE = 0.5; // of 100, on average. A candidate that arrives worse than that is not better, however fast
const RUNS_WORSE = 2; // failures or deaths more, on a course or in all, from which it is worse. One more can be bad luck
const HARM_WORSE = 2; // health more a run on a course, which is a heart
const HARM_NAMED = 0.05; // the same, from which it is worth a word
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
 * The place of every run among those of both on its course, from 0 for the worst to 100 for the best: first by whether it got there, then by
 * how often it died, then by how far it got and how much it was hurt, and between two that are alike in all that by the time. Runs that are the same in all share a place.
 */
function places(rows, courses, first, second) {
    const place = new Map();
    for (const course of courses) {
        const of = rows.filter(row => row.course === course && [first, second].includes(row.candidate));
        const compare = (a, b) => !!a.success - !!b.success || (b.deaths ?? 0) - (a.deaths ?? 0) || arrival(a) - arrival(b) || (a.success && b.success ? b.time - a.time : 0);
        for (const row of of) {
            const [below, same] = [of.filter(other => compare(other, row) < 0).length, of.filter(other => compare(other, row) === 0).length];
            place.set(row, of.length > 1 ? 100 * (below + (same - 1) / 2) / (of.length - 1) : 50);
        }
    }
    return place;
}

/**
 * The courses on which a candidate failed, died or was hurt more than the first, by itself and before anything else is looked at.
 * @returns {Array<{course, says, clear, doubt}>} clear is true where it is worse beyond luck, or by a lot. doubt is true for a single failure or death
 *   where the first had none: that settles nothing, one way or the other.
 */
function worseOn(rows, courses, first, name, limit) {
    const found = [];
    for (const course of courses) {
        const [ours, theirs] = [name, first].map(candidate => rows.filter(row => row.candidate === candidate && row.course === course));
        if (!ours.length || !theirs.length) continue;
        const failed = (of) => of.filter(row => !row.success).length;
        const died = (of) => of.reduce((sum, row) => sum + (row.deaths ?? 0), 0);
        const parts = [];
        let [clear, doubt] = [false, false];
        for (const [count, says] of [[failed, (bad, of) => `got there in ${of.length - bad} of ${of.length}`], [died, bad => `died ${bad} times`]]) {
            const [mine, other] = [count(ours), count(theirs)];
            const more = mine / ours.length - other / theirs.length;
            if (more <= 0) continue;
            parts.push(`${says(mine, ours)}, ${first} ${says(other, theirs)}`);
            if (more * ours.length >= RUNS_WORSE - 1e-9) clear = true;
            else if (other === 0) doubt = true;
        }
        const harm = compareScores([[theirs, ours].map(of => of.map(row => row.damage ?? 0))], limit);
        if (harm.difference > HARM_NAMED) {
            parts.push(`hurt ${signed(harm.difference)} a run`);
            if (harm.verdict === 'better' || harm.difference >= HARM_WORSE) clear = true; // more of it
        }
        if (parts.length) found.push({ course, says: `${course} (${parts.join('; ')})`, clear, doubt });
    }
    return found;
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
    for (const [key, words] of Object.entries(ODD)) {
        // a run nothing was recorded of has none of these, and says nothing about the others
        const odd = compareScores(pairs(known.filter(row => row.success && row[key] !== undefined), courses, first, name, key), limit);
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
    const alone = courses.filter(course => has(name, course) && !has(first, course));
    const unsettled = more ? `it had more errors: ${more}` : missing.length ? `it has no valid run of ${missing.join(', ')}`
        : alone.length ? `${first} has no valid run of ${alone.join(', ')}, so nothing is known of them` : null;

    const beyond = (candidate) => valid.filter(row => row.candidate === candidate).map(row => limits && beyondHuman(row, limits)).filter(text => text);
    const share = (candidate) => beyond(candidate).length / valid.filter(row => row.candidate === candidate).length;
    const inhuman = share(name) > share(first) ? `beyond a person: ${beyond(name)[0]}, in ${beyond(name).length} runs` : null;
    const ended = compareScores(pairs(valid, courses, first, name, arrival), limit);
    // each by itself: less harm would else make up for a death, and one course for another
    const got_worse = worseOn(valid, courses, first, name, limit);
    const clearly = got_worse.filter(({ clear }) => clear);
    const [failing, dying] = [row => row.success ? 0 : 1, row => row.deaths ?? 0].map(key => compareScores(pairs(valid, courses, first, name, key), limit));
    // by how many runs in all, if it had as many on each course as the first
    const runs = valid.filter(row => row.candidate === name).length;
    const [more_failures, more_deaths] = [failing, dying].map(({ difference }) => difference * runs);
    const less_safe = clearly.length ? `it fails, dies or is hurt more on ${clearly.map(({ says }) => says).join(', ')}`
        : more_failures >= RUNS_WORSE - 1e-9 ? `it fails more often, ${signed(100 * failing.difference)} of 100 runs`
        : more_deaths >= RUNS_WORSE - 1e-9 ? `it dies more often, ${signed(dying.difference, 2)} a run`
        : ended.difference < -LESS_SAFE && more_failures <= 0 && more_deaths <= 0 ? `it is hurt more, ${signed(ended.difference)} of 100` : null;
    const doubts = got_worse.filter(({ doubt }) => doubt);
    const doubt = doubts.length ? `one run went wrong on ${doubts.map(({ says }) => says).join(', ')}` : more_failures > 0 || more_deaths > 0 ? 'it failed or died once more than the first' : null;
    const surely_worse = [failing, dying].some(({ verdict }) => verdict === 'better'); // more of it
    const looks = looksBeside(valid, courses, first, name, limit);
    const time = compareScores(pairs(valid.filter(row => row.success), courses, first, name, 'time'), limit);

    const found = surely_worse ? 'worse' : place.verdict;
    let [kind, verdict] = { 'better': ['better', '**better**'], 'worse': ['worse', '**worse**'], 'too few runs': ['few', '**too few runs**'] }[found] ?? ['same', '**no difference shown**'];
    if (found !== 'worse' && unsettled) [kind, verdict] = ['no', `**not settled: ${unsettled}** (${found} otherwise)`];
    else if (found === 'worse' && fewer && !more) [kind, verdict] = ['no', `**not settled: ${first} had more errors: ${fewer}** (worse otherwise)`];
    else if (found === 'better') {
        const but = inhuman ?? less_safe ?? looks.problem;
        if (but) [kind, verdict] = ['no', `**not better: ${but}** (better otherwise)`];
        else if (doubt) [kind, verdict] = ['no', `**not settled: ${doubt}. Play more runs** (better otherwise)`];
        else {
            const faster = time?.verdict === 'worse';
            verdict += ended.verdict === 'better' ? ', gets there more often or less hurt' : got_worse.length ? faster ? ', faster' : '' : faster ? ', as safe and faster' : ', and no less safe';
            if (!looks.known) verdict += ', but how it moves its head is not known';
        }
    }
    // a course that got worse is named whatever the verdict, once
    const unsaid = got_worse.filter(({ says }) => !verdict.includes(says));
    if (unsaid.length) verdict += `; worse on ${unsaid.map(({ says }) => says).join(', ')}`;
    const but = unsettled ?? inhuman ?? less_safe ?? looks.problem ?? doubt;
    return { name, kind, verdict, score, place, time, faster: time?.verdict === 'worse', but, looks: looks.says };
}

/** The name of a run in the plan of a race. */
export const planned = (candidate, course, repeat) => `${candidate} ${course} ${repeat}`;

/** The runs of the plan that were not played. A race from before there were plans has none. @param {Object} run - what results.json holds. */
export function missingOf({ plan = [], rows }) {
    const played = new Set(rows.map(({ candidate, course, repeat }) => planned(candidate, course, repeat)));
    return plan.filter(one => !played.has(one));
}

/** All candidates but the first beside it. @param {Object} run - what results.json holds. */
export function compareAll(run) {
    const { candidates, courses, rows, options } = run;
    const [first, ...others] = candidates.map(({ name }) => name);
    // whoever stops a race when it looks good has chosen what comes out
    const missing = missingOf(run);
    if (missing.length) return others.map(name => ({ name, kind: 'none', verdict: `**no verdict: the race was not finished**, ${missing.length} of ${run.plan.length} runs were not played` }));
    const limit = 0.05 / Math.max(1, others.length); // the more that are tried, the sooner one of them is lucky
    const code = (name) => JSON.stringify(['src', 'mod', 'rest'].map(part => candidates.find(one => one.name === name)[part]));
    return others.map(name => {
        const told = compare(rows, courses, first, name, options.limits, limit);
        // a folder that was meant to hold another version was once the same one, and was called better
        if (code(name) !== code(first) || !candidates.find(one => one.name === name).src) return told;
        return { ...told, kind: 'same', verdict: `**the same code as ${first}**, so whatever differs is luck. By luck it would be called: ${told.verdict.replaceAll('**', '')}` };
    });
}

/** The names of those that are better, the best first. */
export const winners = (compared) => compared.filter(({ kind }) => kind === 'better').sort((a, b) => b.place.difference - a.place.difference).map(({ name }) => name);
