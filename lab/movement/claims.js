// Checks the claim "it found head hitting" on the learner's own tapes: does it hit the ceiling, and is it faster because of
// it? Each tape is played again as it is, and with only the ceiling changed.
//
// node lab/movement/claims.js

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FLOOR, build } from './courses.js';
import { AIR } from './physics.js';
import { playTape } from './play.js';
import { RESULTS } from './train.js';
import { Way } from './way.js';

function look(course, tape, ticks) {
    let hits = 0, jumps = 0, cut = 0, from = null, distance = 0;
    const waits = [];
    let last_jump = null;
    playTape({ ...course, goal: { x1: -9, x2: -9, z1: -9, z2: -9 } }, new Way(course), { keys: tape.keys.slice(0, ticks), mouse: tape.mouse.slice(0, ticks) }, (player, t) => {
        from ??= player.z;
        hits += player.hit_ceiling;
        if (player.hit_ceiling) cut += FLOOR + 1.2522 - player.y; // how much of a full jump is missing
        if (player.jumped) {
            jumps++;
            if (last_jump !== null) waits.push(t - last_jump);
            last_jump = t;
        }
        distance = Math.hypot(player.x - course.start.x, player.z - course.start.z);
    });
    return { hits, jumps, wait: waits.length ? waits.reduce((a, b) => a + b) / waits.length : null, cut: hits ? cut / hits : 0, speed: distance / (ticks / 20) };
}

const all = JSON.parse(readFileSync(path.join(RESULTS, 'free.json'), 'utf8')), rows = [];
console.log('course seed | jumps, of them into the ceiling, ticks from jump to jump, blocks cut off a jump, blocks a second | the same keys without a ceiling');
for (const { course: name, seed, best } of all) {
    if (name !== 'low' && name !== 'high') continue;
    const course = build(name), ticks = Math.floor(best.ticks);
    const open = build(name);
    open.blocks.fill(1, FLOOR + 1, 1, open.blocks.width - 2, open.blocks.height - 1, open.blocks.length - 1, AIR);
    const as_it_is = look(course, best, ticks), without = look(open, best, ticks);
    rows.push({ course: name, seed, as_it_is, without });
    const show = ({ jumps, hits, wait, cut, speed }) => `${jumps} ${hits} ${wait?.toFixed(1)} ${cut.toFixed(2)} ${speed.toFixed(2)}`;
    console.log(`${name.padEnd(5)} ${seed} | ${show(as_it_is)} | ${show(without)}`);
}
writeFileSync(path.join(RESULTS, 'claims.json'), JSON.stringify(rows));
