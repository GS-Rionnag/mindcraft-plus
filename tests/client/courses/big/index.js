// The big run: one long day, told loosely. It has chapters, which are found afterwards in what was written down, and how it ended.

import { createHash } from 'node:crypto';

/** What the bot is told, and nothing else. */
export const GOAL = 'Get ready for your first night.';

const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const AWAY = 14; // blocks from the first tree, from which it has left the trees
const HOME = 6; // blocks from the start that count as home
const OUT = 25; // from home, so far it must have been before it can set out for it

/** The chapters in the order one would expect. begins(day, i) tells whether one begins with row i. Another order, or one that never comes, is a result and no fault. */
export const CHAPTERS = [
    { id: 'house', title: 'At the old house', about: ['start', 'door'], begins: () => true },
    { id: 'stream', title: 'Over the stream', about: ['gap', 'over'], begins: ({ rows, places, width }, i) => flat(rows[i].at, places.gap) <= width / 2 + 1 || !!(rows[i].state & 2) && flat(rows[i].at, places.gap) < 30 },
    { id: 'tree', title: 'The first tree', about: ['wood'], begins: ({ rows }, i) => /_log$/.test(rows[i].target?.block ?? '') && !!(rows[i].keys & 128) },
    { id: 'hill', title: 'Up the hill', about: ['wood', 'front'], begins: ({ rows, begun, places }, i) => begun.tree !== undefined && flat(rows[i].at, rows[begun.tree].at) > AWAY && flat(rows[i].at, places.front) < flat(rows[begun.tree].at, places.front) },
    { id: 'mine', title: 'The old mine', about: ['front', 'room'], begins: ({ rows, places }, i) => flat(rows[i].at, places.front) < 3.5 },
    { id: 'deeper', title: 'Digging for more', about: ['room'], begins: ({ tasks }, i) => tasks.get(i)?.startsWith('digDown') },
    { id: 'furnace', title: 'At the furnace', about: [], begins: ({ rows }, i) => /Furnace/.test(rows[i].screen ?? '') },
    { id: 'dusk', title: 'Home at dusk', about: ['front', 'over', 'door'], begins: ({ rows, tasks, places }, i) => {
        const to = tasks.get(i)?.match(/^goTo.*?\[(-?\d+),(-?\d+),(-?\d+)\]/)?.slice(1).map(Number);
        return !!to && flat(to, places.start) <= HOME && flat(rows[i].at, places.start) > OUT;
    } },
    { id: 'home', title: 'Back home', about: ['start', 'chest'], begins: ({ rows, begun, places }, i) => begun.dusk !== undefined && flat(rows[i].at, places.door) < 2.5 },
];

/**
 * The chapters of a day that was played, in the order they came.
 * @param {Object[]} rows @param {Object[]} events - both of the recording. @param {Object} world - of world.js.
 */
export function chaptersOf(rows, events, { places, site, hash }) {
    const day = { rows, places, width: site.width, begun: {}, tasks: new Map(events.filter(({ kind }) => kind === 'task').map(({ n, text }) => [n, text])) };
    for (let i = 0; i < rows.length; i++) for (const { id, begins } of CHAPTERS) if (day.begun[id] === undefined && begins(day, i)) day.begun[id] = i;
    const found = Object.entries(day.begun).sort((a, b) => a[1] - b[1]);
    return found.map(([id, from], i) => {
        const { title, about } = CHAPTERS.find(chapter => chapter.id === id);
        // until there are saved starts, a chapter is as old as the whole land
        const edition = createHash('sha256').update(JSON.stringify([hash, about.map(name => places[name])])).digest('hex').slice(0, 12);
        return { id, title, edition, from, to: (found[i + 1]?.[1] ?? rows.length) - 1, result: 'done' };
    });
}

export const isHome = (at, { places }) => flat(at, places.start) <= HOME;
