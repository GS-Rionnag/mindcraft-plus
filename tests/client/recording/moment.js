// Finds a moment of one run in another: the nearest place in the same chapter, and of several the one where it did the same.

const NEAR = 4; // blocks
// what another task costs, in blocks. Its words name the goal, which differs by a block from run to run: goTo [158,63,40] and [158,63,42]
const OTHER_GOAL = 0.5;
const OTHER_TASK = 2;

const chapterOf = (run, n) => run.chapters.find(({ from, to }) => n >= from && n <= to) ?? null;
/** The words of the last task that had begun by then. */
export const taskAt = (events, n) => events.findLast(event => event.kind === 'task' && event.n <= n)?.text ?? null;
/** What kind of task it is: its first word. */
const kindOf = (task) => task?.trim().split(/\s/)[0] ?? null;

/**
 * @param {{run, rows, events}} one - the recording the moment is in.
 * @param {{run, rows, events}} other - the one to look in.
 * @returns {{n: number, same: boolean, other_task: boolean} | null} same is false when no place is near enough, and n is then where the
 *   chapter begins. other_task: it was at that place, but did something else there. Null when the other did not play that chapter, or
 *   one of another edition.
 */
export function sameMoment(one, n, other) {
    const chapter = chapterOf(one.run, n);
    const there = chapter && other.run.chapters.find(({ id }) => id === chapter.id);
    if (!there || there.edition !== chapter.edition) return null;
    const task = taskAt(one.events, n);
    const { at } = one.rows[n];
    // of two times at the same place, the one after as long a part of the chapter is meant
    const part = (n - chapter.from) / Math.max(1, chapter.to - chapter.from);
    let best = null;
    let known = null;
    let next = 0;
    for (let i = 0; i <= there.to && i < other.rows.length; i++) {
        while (next < other.events.length && other.events[next].n <= i) {
            if (other.events[next].kind === 'task') known = other.events[next].text;
            next++;
        }
        if (i < there.from) continue;
        const off = Math.hypot(...at.map((value, axis) => value - other.rows[i].at[axis]));
        if (off > NEAR) continue;
        const other_task = kindOf(known) !== kindOf(task);
        const cost = off + Math.abs((i - there.from) / Math.max(1, there.to - there.from) - part) + (known === task ? 0 : other_task ? OTHER_TASK : OTHER_GOAL);
        if (!best || cost < best.cost) best = { n: i, cost, other_task };
    }
    return best ? { n: best.n, same: true, other_task: best.other_task } : { n: there.from, same: false, other_task: false };
}
