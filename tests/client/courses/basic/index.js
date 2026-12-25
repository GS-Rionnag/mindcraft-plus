// Simple courses for a bot that plays through a real client: one thing each, from what it could do first to what it could
// not yet. The fields of a course are described at the top of tests/challenges/courses/pathfinder/index.js.
//
// flat_walk and walled_off also check the runner: a bot that can walk passes the one every time, and nobody can pass the
// other.

import { clutter, room } from '../../../challenges/lib/parts.js';
import { seeded } from '../../../challenges/lib/cell.js';

export const settings = { title: 'basic client courses' };

export const courses = [
    {
        name: 'flat_walk', tags: ['walk'], timeout: 40, about: 'Walk 20 over open, level ground',
        size: [25, 5, 9], start: [2, 1, 4], goal: { reach: [22, 1, 4] }, kit: [],
        build(b) { room(b, 24, 4, 8); },
    },
    {
        name: 'walled_off', tags: ['impossible'], timeout: 40, about: 'Nobody can pass this: the goal is behind a wall right across that cannot be broken or climbed',
        size: [25, 5, 9], start: [2, 1, 4], goal: { reach: [22, 1, 4] }, kit: [],
        build(b) {
            room(b, 24, 4, 8);
            b.fill(12, 1, 1, 12, 3, 7, 'bedrock');
        },
    },
    {
        name: 'diagonal', tags: ['walk'], timeout: 40, about: 'Walk 24 slantwise, so that the way is not along the blocks',
        size: [25, 5, 21], start: [2, 1, 2], goal: { reach: [21, 1, 17] }, kit: [],
        build(b) { room(b, 24, 4, 20); },
    },
    {
        name: 'flowers', tags: ['walk'], timeout: 40, about: 'Walk 20 through grass and flowers, which are in view but not in the way',
        size: [25, 5, 9], start: [2, 1, 4], goal: { reach: [22, 1, 4] }, kit: [],
        build(b) {
            room(b, 24, 4, 8, 'grass_block');
            clutter(b, seeded(5), [4, 1, 20, 7], 1, 60, ['short_grass', 'dandelion', 'poppy', 'fern']);
        },
    },
    {
        name: 'around_wall', tags: ['walk', 'way'], timeout: 60, about: 'Around a wall in the middle, with room on both sides',
        size: [25, 5, 13], start: [2, 1, 6], goal: { reach: [22, 1, 6] }, kit: [],
        build(b) {
            room(b, 24, 4, 12);
            b.fill(12, 1, 3, 12, 3, 9, 'bedrock');
        },
    },
    {
        name: 'around_corner', tags: ['walk', 'way'], timeout: 60, about: 'Along a passage that turns twice, so that the goal is out of sight until the end',
        size: [21, 5, 13], start: [2, 1, 2], goal: { reach: [18, 1, 10] }, kit: [],
        build(b) {
            room(b, 20, 4, 12);
            b.fill(1, 1, 1, 19, 3, 11, 'bedrock');
            b.carve(1, 1, 1, 10, 3, 3);
            b.carve(8, 1, 1, 10, 3, 11);
            b.carve(8, 1, 9, 19, 3, 11);
        },
    },
    {
        name: 'steps_up', tags: ['jump'], timeout: 60, about: 'Up three steps of one block each, with room between them',
        size: [25, 9, 7], start: [2, 1, 3], goal: { reach: [22, 4, 3] }, kit: [],
        build(b) {
            room(b, 24, 8, 6);
            b.fill(8, 1, 1, 23, 1, 5, 'stone');
            b.fill(13, 2, 1, 23, 2, 5, 'stone');
            b.fill(18, 3, 1, 23, 3, 5, 'stone');
        },
    },
    {
        name: 'steps_down', tags: ['drop'], timeout: 60, about: 'Down three drops of one block each',
        size: [25, 9, 7], start: [2, 4, 3], goal: { reach: [22, 1, 3] }, kit: [],
        build(b) {
            room(b, 24, 8, 6);
            b.fill(1, 1, 1, 7, 3, 5, 'stone');
            b.fill(8, 1, 1, 12, 2, 5, 'stone');
            b.fill(13, 1, 1, 17, 1, 5, 'stone');
        },
    },
    {
        name: 'one_gap', tags: ['jump'], timeout: 60, about: 'Jump one gap a block wide, with a long run-up. Falling in costs time and not a life: steps lead back out',
        size: [25, 9, 7], start: [2, 4, 3], goal: { reach: [22, 4, 3] }, kit: [],
        build(b) {
            room(b, 24, 8, 6);
            b.fill(1, 1, 1, 23, 3, 5, 'stone');
            b.carve(12, 1, 1, 12, 3, 5);
            b.set(12, 1, 1, 'stone'); // two steps in a corner, back out on the near side
            b.carve(11, 3, 1, 11, 3, 1);
        },
    },
    {
        name: 'doorway', tags: ['walk', 'way'], timeout: 60, about: 'Through a doorway one block wide that is not straight ahead',
        size: [25, 5, 9], start: [2, 1, 2], goal: { reach: [22, 1, 4] }, kit: [],
        build(b) {
            room(b, 24, 4, 8);
            b.fill(12, 1, 1, 12, 3, 7, 'bedrock');
            b.carve(12, 1, 6, 12, 2, 6);
        },
    },
];
