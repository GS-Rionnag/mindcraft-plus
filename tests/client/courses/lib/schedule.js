// Which game plays which run when. All candidates are to play a course at about the same time, so that what else the PC does
// meets them alike.

const NEW_GAME = 45; // seconds, for a candidate with another mod
const NEW_BOT = 8;
const A_HEAT_LATER = 20; // what it is worth not to run ahead
const MOST_AHEAD = 3; // heats
const SOON = MOST_AHEAD + 1; // runs that a game with the right mod gets through sooner than another could be started: all that one candidate can have open

/** Every run there is to do. The runs of one course and repeat, one for each candidate, are a heat. */
export function plan(courses, candidates, first, repeats) {
    const jobs = [];
    let heat = 0;
    for (let repeat = first; repeat < first + repeats; repeat++) {
        for (const [i, course] of courses.entries()) {
            const turn = (repeat + i) % candidates.length; // nobody is always the first
            for (const candidate of [...candidates.slice(turn), ...candidates.slice(0, turn)]) jobs.push({ heat, course, repeat, candidate, tries: 0 });
            heat++;
        }
    }
    return jobs;
}

/**
 * The run a free game plays next. It is taken out of waiting.
 * @param {Object[]} waiting - runs, by heat.
 * @param {{mod, bots: string[], repeat, played: Map}} game - the mod it runs with, whose bots are up in it, which repeat it played
 *   last and how often it had each candidate.
 * @param {string[]} others - the mods of the other games.
 * @returns the run, or null when there is none, or none that is not better left to another game.
 */
export function next(waiting, game, others = []) {
    if (!waiting.length) return null;
    const oldest = Math.min(...waiting.map(({ heat }) => heat));
    let best = null;
    for (const job of waiting) {
        if (job.heat > oldest + MOST_AHEAD) continue;
        const { name, origin: { mod } } = job.candidate;
        const other_mod = game.mod !== null && game.mod !== mod;
        // with a new repeat candidates change games, so that none has the same one all the time. With another mod that would take too long
        const up = game.bots.includes(name) && game.repeat === job.repeat;
        const cost = (other_mod ? NEW_GAME : 0) + (up ? 0 : NEW_BOT) + A_HEAT_LATER * (job.heat - oldest) + (game.played.get(name) ?? 0) / 1000;
        if (!best || cost < best.cost) best = { cost, job };
    }
    const { mod } = best.job.candidate.origin;
    if (game.mod !== null && game.mod !== mod && others.includes(mod)) {
        const same = waiting.filter(job => job.heat <= oldest + MOST_AHEAD && job.candidate.origin.mod === mod).length;
        if (same <= SOON * others.filter(other => other === mod).length) return null;
    }
    waiting.splice(waiting.indexOf(best.job), 1);
    return best.job;
}

/** How many other games played while each run did, on average: what a run had to share the PC with. */
export function company(rows) {
    const timed = rows.filter(row => row.from);
    return new Map(timed.map(row => {
        const shared = timed.reduce((sum, other) => other === row ? sum : sum + Math.max(0, Math.min(row.to, other.to) - Math.max(row.from, other.from)), 0);
        return [row, shared / Math.max(1, row.to - row.from)];
    }));
}
