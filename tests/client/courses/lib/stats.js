// Tells whether one candidate did better than another, or was only luckier.
//
// The runs of a course are one group: courses differ far more from each other than candidates do, so runs are only ever
// compared with runs of the same course. The difference is the mean, over the courses, of the difference in mean score.

import { seeded } from '../../../challenges/lib/cell.js';

export const mean = (values) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;

/** The standard deviation of the runs, or null when there are too few to have one. */
export function deviation(values) {
    if (values.length < 2) return null;
    const middle = mean(values);
    return Math.sqrt(values.reduce((sum, value) => sum + (value - middle) ** 2, 0) / (values.length - 1));
}

const difference = (groups) => mean(groups.map(([a, b]) => mean(b) - mean(a)));

/** In how many ways the runs could have fallen to the two candidates. */
function arrangements(groups) {
    let ways = 1;
    for (const [a, b] of groups) for (let i = 1; i <= a.length; i++) ways *= (b.length + i) / i;
    return ways;
}

/**
 * @param {Array<[number[], number[]]>} groups - for each course, the scores of the first candidate and of the second.
 * @param {number} limit - how unlikely luck has to be before a difference is called one.
 * @returns {{difference, low, high, p, verdict} | null} The difference, second less first. low and high are where the
 *   middle 95 of 100 differences lie when the runs are drawn again from these. The real one is outside more often than 5
 *   times in 100, as few runs vary less than the bot does: 15 with 4 runs of one course, 8 with 8 runs of three. p is how often luck alone gives a difference at least this big. verdict is
 *   'better', 'worse', 'no difference shown' or 'too few runs'. Null when no course was run by both.
 */
export function compareScores(groups, limit = 0.05, draws = 5000) {
    groups = groups.filter(([a, b]) => a.length && b.length);
    if (!groups.length) return null;
    const rng = seeded(1); // the same runs always give the same answer
    const observed = difference(groups);

    // the interval: what would other runs like these have given
    const again = (values) => values.map(() => rng.pick(values));
    const drawn = Array.from({ length: draws }, () => difference(groups.map(([a, b]) => [again(a), again(b)]))).sort((x, y) => x - y);
    const low = drawn[Math.floor(draws * 0.025)];
    const high = drawn[Math.ceil(draws * 0.975) - 1];

    // luck: if both were the same, any run could as well have been the other's
    let as_big = 0;
    for (let i = 0; i < draws; i++) {
        const shuffled = groups.map(([a, b]) => {
            const all = [...a, ...b];
            for (let j = all.length - 1; j > 0; j--) {
                const k = rng.int(0, j);
                [all[j], all[k]] = [all[k], all[j]];
            }
            return [all.slice(0, a.length), all.slice(a.length)];
        });
        if (Math.abs(difference(shuffled)) >= Math.abs(observed) - 1e-9) as_big++;
    }
    const p = (as_big + 1) / (draws + 1);
    let verdict = 'no difference shown';
    // with so few runs even the clearest result there can be would not be unlikely enough
    if (2 / arrangements(groups) > limit) verdict = 'too few runs';
    else if (p <= limit) verdict = observed > 0 ? 'better' : 'worse';
    return { difference: observed, low, high, p, verdict };
}
