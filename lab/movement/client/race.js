// Lets plain sprinting and the learned rule run the same courses in the real client, from the same starts, and compares
// each run with what the simulator promised for it. The rule sees the state the mod sends and plays through the mod's keys
// and mouse.
//
// node C:/Users/giris/.orca/bots/mindcraft/skills/client-slot/client-slot.mjs -- node lab/movement/client/race.js low high
//     --times 5       how often each way runs each course
//     --plans         also the one that plans on the way (corners.js), with another seed each time
//     --styles a,b    which ones run: plain held sprinter learned plans. plain,learned if not given
//     --hands person  with keys pressed as a person presses them (person.js), and --tapping slow for 5 presses a second
//
// Every run is written to results/movement-lab/race-<course>.json, the failed ones too. With --styles or --hands the name
// has those in it.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { FLOOR, build } from '../courses.js';
import { Planner, tryPlanner } from '../corners.js';
import { STYLES, handed, readRule, shifted, tryRule } from '../distil.js';
import { random } from '../learn.js';
import { handsOf, rhythmFor } from '../person.js';
import { arrival } from '../play.js';
import { Rule } from '../rule.js';
import { Sprinter, readSprinter, trySprinter } from '../sprinter.js';
import { RESULTS } from '../train.js';
import { Way } from '../way.js';
import { Client } from './real.js';

function judge(course, ticks) {
    const from = ticks.findIndex(tick => tick.keys);
    const run = ticks.slice(from);
    let last = ticks[Math.max(0, from - 1)];
    const hurt = run.reduce((sum, tick, t) => sum + Math.max(0, (run[t - 1] ?? last).health - tick.health), 0);
    for (const [t, tick] of run.entries()) {
        const part = arrival(course.goal, last.x, last.z, tick);
        if (part >= 0 && tick.y > FLOOR - 0.01) return { arrived: true, ticks: t + part, hurt, hits: run.slice(0, t + 1).filter(one => one.hit_ceiling).length, path: run.slice(0, t + 1) };
        last = tick;
    }
    return { arrived: false, ticks: run.length, hurt, hits: run.filter(one => one.hit_ceiling).length, path: run };
}

/** One that plays the course, and the time the simulator promises for it. */
function player(style, course, way, time, hands, tapping) {
    const { settings } = readRule(), { beats, press } = rhythmFor(hands, tapping), how = () => handsOf(hands, tapping, time);
    const seed = time + 1, { hop, held } = STYLES[style] ?? {};
    if (style === 'plans') return { promised: tryPlanner(course, way, { seed, ...how() }), rule: new Planner(course, way, { seed, ...how() }) };
    const given = how();
    const rule = style === 'sprinter' ? new Sprinter(course, readSprinter(), given) : new Rule(course, settings[style], hop ? beats : {}, { held, ...given, press });
    const act = handed((t, state) => rule.act(t, state), given);
    return { promised: style === 'sprinter' ? trySprinter(course, way, readSprinter(), null, how()) : tryRule(course, way, settings[style], beats, style, null, { ...how(), press }), rule: { act } };
}

async function race(client, name, { times, styles, hands, tapping, file }) {
    const plain_course = build(name), way = new Way(plain_course), chance = random(77);
    const rows = [];
    await client.build(plain_course);
    for (let time = 0; time < times; time++) {
        const course = shifted(plain_course, chance);
        for (const style of styles) {
            const { promised, rule } = player(style, course, way, time, hands, tapping);
            const limit = Math.ceil(way.left(course.start) / 0.14) + 40;
            client.course = course;
            let last = null, done = false;
            const ticks = await client.rule((state, t) => {
                if (last && !done) done = arrival(course.goal, last.x, last.z, state) >= 0 || state.y < FLOOR - 1.5;
                last = state;
                return done ? null : { ...rule.act(t, state) };
            }, limit);
            const run = { course: name, style, hands, tapping, time, promised: promised.arrived ? promised.ticks : null, ...judge(course, ticks) };
            rows.push(run);
            console.log(`${name.padEnd(15)} ${style.padEnd(8)} ${hands.padEnd(6)} ${run.arrived ? `${(run.ticks / 20).toFixed(2)} s` : 'FAILED'}  promised ${promised.arrived ? (promised.ticks / 20).toFixed(2) : 'failure'}  ceiling hits ${run.hits}  hurt ${run.hurt}`);
        }
    }
    writeFileSync(path.join(RESULTS, `race-${name}${file}.json`), JSON.stringify(rows));
}

async function main() {
    const args = process.argv.slice(2);
    const option = (option_name, other) => { const at = args.indexOf(option_name); return at < 0 ? other : args.splice(at, 2)[1]; };
    const times = Number(option('--times', 5)), hands = option('--hands', 'exact'), tapping = option('--tapping', 'fast'), chosen = option('--styles', null);
    const plans = args.includes('--plans');
    if (plans) args.splice(args.indexOf('--plans'), 1);
    const styles = chosen?.split(',') ?? ['plain', 'learned', ...plans ? ['plans'] : []];
    const file = chosen || hands !== 'exact' ? `-${hands}-${tapping}-${styles.join('-')}` : '';
    mkdirSync(RESULTS, { recursive: true });
    const client = new Client();
    try {
        await client.open();
        for (const name of args) await race(client, name, { times, styles, hands, tapping, file });
    } finally {
        await client.close();
    }
}

main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
