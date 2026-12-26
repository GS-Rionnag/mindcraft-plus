// Finds the courses: those of this folder, and those of tests/challenges.

import { voxelize } from '../../../challenges/lib/cell.js';
import { getCourses, loadSuite, suiteNames } from '../../../challenges/lib/suite.js';
import * as basic from '../basic/index.js';
import * as round from '../round/index.js';

export const names = () => ['basic', 'round', ...suiteNames()];

/** Suites whose courses are made from seeds, so that there can be new ones for an exam. */
export const hasSeeds = (name) => name === 'round';

/** @param {{name: string, seeds: number[]}} which - seeds are for suites that are made from them. */
export async function suiteOf({ name, seeds }) {
    const settings = { difficulty: 'easy', time: 'noon', mob_griefing: true };
    if (name === 'round') return { name, courses: round.courses(seeds), settings: { ...settings, ...round.settings } };
    if (name === 'basic') return { name, courses: basic.courses, settings: { ...settings, ...basic.settings } };
    const suite = await loadSuite(name);
    // what several agents run together needs several agents
    return { ...suite, courses: suite.courses.filter(course => !course.agents) };
}

/** What a course is made of, whatever its name. Two of the same are one course. */
const madeOf = (course) => JSON.stringify([course.family, course.start, course.goal, [...voxelize(course).grid].sort()]);

/**
 * Seeds for an exam, whose courses are none of those that were trained on and no two alike.
 * @param {{name, count, kinds: Set<string>, seen: Object[], draw: function(): number}} what - seen are the courses trained on, of kinds the families.
 */
export async function freshSeeds({ name, count, kinds, seen, draw }) {
    const known = new Set(seen.map(madeOf));
    const seeds = [];
    for (let tries = 0; seeds.length < count; tries++) {
        if (tries > 200 * count) throw new Error(`There are not enough different courses of ${[...kinds].join(', ')} for an exam.`);
        const seed = draw();
        const made = (await suiteOf({ name, seeds: [seed] })).courses.filter(({ family }) => kinds.has(family)).map(madeOf);
        if (made.some(one => known.has(one))) continue;
        made.forEach(one => known.add(one));
        seeds.push(seed);
    }
    return seeds;
}

/** Those with one of the names and one of the tags, if any are given. A family stands for its course of every seed. */
export function choose(suite, wanted, tags) {
    const all = wanted.flatMap(name => {
        const family = suite.courses.filter(course => course.family === name);
        return family.length ? family.map(course => course.name) : [name];
    });
    return getCourses(all, tags, suite.courses);
}
