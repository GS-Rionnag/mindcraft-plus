// Two mends to the rule. It gets the rhythm for ceilings 4 and 5 high, read from the learner's tapes like the others. And
// it gets rhythms for a person's unsteady fingers: every rhythm is tried on the practice courses, and the best is kept.
//
// node lab/movement/mend.js        needs results/movement-lab/ceilings.json (train.js ceilings). Changes learned_rule.json

import { readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from './courses.js';
import { jumpsOf, readRule, shifted, tryRule } from './distil.js';
import { random } from './learn.js';
import { handsOf } from './person.js';
import { readBeats } from './rule.js';
import { RESULTS } from './train.js';
import { Way } from './way.js';

os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
const PRACTICE = { 2: ['low', 'low_b'], 3: ['high', 'high_b'], 9: ['open', 'open_b'] }, RUNS = 60;
const { settings, beats: first } = readRule();
const higher = readBeats(jumpsOf(JSON.parse(readFileSync(path.join(RESULTS, 'ceilings.json'), 'utf8')))).beats;
const beats = { ...higher, ...first }, person = {};
console.log('rhythm by ceiling', beats);

const courses = Object.fromEntries(Object.entries(PRACTICE).map(([high, names]) => [high, names.map(name => { const course = build(name); return { course, way: new Way(course) }; })]));
for (const tapping of ['fast', 'slow']) {
    person[tapping] = { beats: {}, press: {} };
    for (const high of Object.keys(PRACTICE)) {
        const tried = [];
        for (const press of [2, 3, 4, 5]) for (let beat = press + 1; beat <= (high === '2' ? 9 : 16); beat++) {
            let ticks = 0;
            for (const { course, way } of courses[high]) for (let i = 0; i < RUNS; i++) {
                const at = shifted(course, random(500 + i));
                ticks += tryRule(at, way, settings.learned, { [high]: beat }, 'learned', null, { ...handsOf('person', tapping, i), press: { [high]: press } }).score / RUNS;
            }
            tried.push({ ticks, beat, press });
        }
        tried.sort((a, b) => a.ticks - b.ticks);
        console.log(tapping, 'ceiling', high, tried.slice(0, 5).map(({ ticks, beat, press }) => `every ${beat} held ${press}: ${ticks.toFixed(1)}`).join('  '));
        // of those that are as good as the best, the one with the fewest presses
        const { beat, press } = tried.filter(one => one.ticks < tried[0].ticks * 1.005).sort((a, b) => b.beat - a.beat || a.ticks - b.ticks)[0];
        for (const like of high === '9' ? [4, 5, 9] : [high]) {
            person[tapping].beats[like] = beat;
            person[tapping].press[like] = press;
        }
    }
}
console.log(JSON.stringify(person));
writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'learned_rule.json'), JSON.stringify({ beats, person, settings }, null, 4) + '\n');
