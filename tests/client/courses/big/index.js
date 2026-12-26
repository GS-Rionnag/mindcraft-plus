// The big run: one long day, told loosely. It has chapters, which are found afterwards in what was written down, and how it ended.

import { createHash } from 'node:crypto';

/** What the bot is told, and nothing else. */
export const GOAL = 'This is your house. Get ready for your first night.';

const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const AWAY = 14; // blocks from the first tree, from which it has left the trees
const HOME = 6; // blocks from the start that count as home
const FLOORS = 5; // blocks up or down that are still the house
const OUT = 25; // from home, so far it must have been before it can set out for it

/** The chapters in the order one would expect. begins(day, row, task) tells whether one begins with a row of a recording, and task is what the bot was told in it. Another order, or one that never comes, is a result and no fault. */
export const CHAPTERS = [
    { id: 'house', title: 'At the old house', about: ['start', 'door'], begins: () => true },
    { id: 'stream', title: 'Over the stream', about: ['gap', 'over'], begins: ({ places, width }, { at, state }) => flat(at, places.gap) <= width / 2 + 1 || !!(state & 2) && flat(at, places.gap) < 30 },
    { id: 'tree', title: 'The first tree', about: ['wood'], begins: (day, { target, keys }) => /_log$/.test(target?.block ?? '') && !!(keys & 128) },
    { id: 'hill', title: 'Up the hill', about: ['wood', 'front'], begins: ({ begun, places }, { at }) => !!begun.tree && flat(at, begun.tree.at) > AWAY && flat(at, places.front) < flat(begun.tree.at, places.front) },
    { id: 'mine', title: 'The old mine', about: ['front', 'room'], begins: ({ places }, { at }) => flat(at, places.front) < 3.5 },
    { id: 'deeper', title: 'Digging for more', about: ['room'], begins: (day, row, task) => !!task?.startsWith('digDown') },
    { id: 'furnace', title: 'At the furnace', about: [], begins: (day, { screen }) => /Furnace/.test(screen ?? '') },
    { id: 'dusk', title: 'The way home', about: ['front', 'over', 'door'], begins: ({ places }, { at }, task) => {
        const to = task?.match(/^goTo.*?\[(-?\d+),(-?\d+),(-?\d+)\]/)?.slice(1).map(Number);
        return !!to && flat(to, places.start) <= HOME && flat(at, places.start) > OUT;
    } },
    { id: 'home', title: 'Back home', about: ['start', 'chest'], begins: ({ begun, places }, { at }) => !!begun.dusk && flat(at, places.door) < 2.5 },
];

/** Finds the chapters of a day, row by row, also while it is played. */
export class Story {
    /** @param {Object} world - of world.js. If it was saved at the start of a chapter, it says which had begun before: {id: {at}}. */
    constructor({ places, site, begun = {} }) {
        Object.assign(this, { places, width: site.width, begun: { ...begun } });
    }

    /** @param {Object} row - of the recording. @param {string} [task] - given to the bot in it. @returns {string[]} the chapters that begin with it */
    next(row, task) {
        const now = CHAPTERS.filter(({ id, begins }) => !this.begun[id] && begins(this, row, task)).map(({ id }) => id);
        for (const id of now) this.begun[id] = { at: row.at };
        return now;
    }
}

/**
 * The chapters of a day that was played, in the order they came.
 * @param {Object[]} rows @param {Object[]} events - both of the recording. @param {Object} world - of world.js. @param {string} [result] - how the day ended, which is how its last chapter did.
 */
export function chaptersOf(rows, events, world, result = 'home') {
    const { places, hash, chapter } = world;
    const story = new Story(world);
    const tasks = new Map(events.filter(({ kind }) => kind === 'task').map(({ n, text }) => [n, text]));
    const found = chapter ? [[chapter, 0]] : []; // the one it was saved in
    rows.forEach((row, i) => { for (const id of story.next(row, tasks.get(i))) found.push([id, i]); });
    return found.map(([id, from], i) => {
        const { title, about } = CHAPTERS.find(chapter => chapter.id === id);
        // until there are saved starts, a chapter is as old as the whole land
        const edition = createHash('sha256').update(JSON.stringify([hash, about.map(name => places[name])])).digest('hex').slice(0, 12);
        return { id, title, edition, from, to: (found[i + 1]?.[1] ?? rows.length) - 1, result: i < found.length - 1 || wentWell(result) ? 'done' : result };
    });
}

/** @param {string} result - of a day, or of a chapter played alone. */
export const wentWell = (result) => /^(home$|went on to )/.test(result);

/** Near the start, and neither in a mine under it nor on a hill over it. */
export const isHome = (at, { places }) => flat(at, places.start) <= HOME && Math.abs(at[1] - places.start[1]) <= FLOORS;

/** How a day whose goal has ended went. Who dies stands at home again at once. @param {{deaths: number, out: boolean}} how - out: whether it was away from home since the last death. */
export function howItEnded(at, world, { deaths, out }) {
    if (!isHome(at, world)) return 'ended away from home';
    return !deaths ? 'home' : out ? 'home, after dying' : 'home only by dying';
}
