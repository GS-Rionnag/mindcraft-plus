// Finds a moment of one run in another: the nearest place in the same chapter and task.

const NEAR = 4; // blocks

const chapterOf = (run, n) => run.chapters.find(({ from, to }) => n >= from && n <= to) ?? null;
/** The words of the last task that had begun by then. */
export const taskAt = (events, n) => events.findLast(event => event.kind === 'task' && event.n <= n)?.text ?? null;

/**
 * @param {{run, rows, events}} one - the recording the moment is in.
 * @param {{run, rows, events}} other - the one to look in.
 * @returns {{n: number, same: boolean} | null} same is false when no place is near enough, and n is then where the chapter
 *   begins. Null when the other did not play that chapter, or one of another edition.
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
        if (i < there.from || known !== task) continue;
        const off = Math.hypot(...at.map((value, axis) => value - other.rows[i].at[axis]));
        if (off > NEAR) continue;
        const cost = off + Math.abs((i - there.from) / Math.max(1, there.to - there.from) - part);
        if (!best || cost < best.cost) best = { n: i, cost };
    }
    return best ? { n: best.n, same: true } : { n: there.from, same: false };
}
