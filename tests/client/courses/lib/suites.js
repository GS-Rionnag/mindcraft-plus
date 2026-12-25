// Finds the courses: those of this folder, and those of tests/challenges.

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

/** Those with one of the names and one of the tags, if any are given. A family stands for its course of every seed. */
export function choose(suite, wanted, tags) {
    const all = wanted.flatMap(name => {
        const family = suite.courses.filter(course => course.family === name);
        return family.length ? family.map(course => course.name) : [name];
    });
    return getCourses(all, tags, suite.courses);
}
