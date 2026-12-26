import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { describe, readLimits } from '../../../src/body/practice/limits.js';
import { check, section, sleep, until } from '../lib/checks.js';
import { KEY, bot, driver, press, release, status } from '../lib/game.js';
import { nod } from '../lib/nod.js';
import { connectApp } from '../lib/outside.js';
import { root } from '../lib/places.js';
import { G, crossed, dig, late, lastWalk, presses, putAt, record, tricks, unseenTaps } from '../lib/tricks.js';
import { TUNNELS } from '../lib/tunnels.js';
import { doing } from '../lib/wall.js';
import { goThere } from './travel.js';

// The tunnel run: the walker taps jump under a low roof it has seen. Each run is through a tunnel nobody has been in, and
// runs with and without the trick take turns.
//   TUNNEL=straight,stop   only these: a tunnel of lib/tunnels.js, or stop for the owner taking over in mid-tap
//   TUNNEL_REPEAT=4        runs of each kind
//   TRICKS_RACE=1          with the hands for a race, not those of a person. MINDCRAFT_LIMITS=file: with other limits than
//                          those in human_limits.json
//   TUNNEL=limits          other numbers in the file while it runs. It writes to the file MINDCRAFT_LIMITS names

export const about = 'The bot runs through low tunnels and hits its head on the roof on purpose, because that is quicker';
export const manual = true; // it takes minutes

const RESULTS = path.join(root, 'results/tunnel');
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

export async function runThrough(app, name, mode, place) {
    const { to: [x, y, z], under } = TUNNELS[name];
    await putAt(place, name === 'bends' ? 1 : 0.5, 0.5);
    await tricks(mode);
    const seen = await record(() => goThere(app, { block_loc: [place[0] + x, G + y, place[1] + z] }, 40, 0.6));
    const { rows, result: { answer } } = seen;
    // somebody at this computer: neither a pass nor a failure of the trick, and the bot rightly does nothing more
    if (answer.text.includes('The owner took the controls')) throw new Error('Somebody used the window. This run says nothing, play it again.');
    const begin = rows.findIndex(row => row.keys.includes('forward'));
    const end = rows.findLastIndex(row => row.keys.includes('forward'));
    const now = rows.at(-1);
    const taps = presses(rows);
    const walk = mode === 'off' ? null : lastWalk();
    // from one tap to the next at most, and how far the view turned while it tapped. The first blocks are for getting its bearings
    const steady = rows.slice(taps[0], taps.at(-1)).filter(row => row.z > place[1] + (under?.[0] ?? 0) + 3.5).map(row => ((row.yaw + 180) % 360 + 360) % 360 - 180);
    return {
        pause: Math.max(0, ...taps.slice(1).map((t, i) => t - taps[i])), turned: steady.length ? Math.max(...steady) - Math.min(...steady) : 0,
        name, mode, whole: (end - begin) / 20, roof: under && name !== 'bends' ? (crossed(rows, place[1] + under[1] + 0.5) - crossed(rows, place[1] + under[0])) / 20 : null,
        there: answer.text.includes('DONE') && Math.hypot(now.x - place[0] - x - 0.5, now.z - place[1] - z - 0.5) < 1.5, answer: answer.text.slice(0, 300),
        hurt: Math.max(...rows.map(row => row.health)) - Math.min(...rows.map(row => row.health)),
        taps: taps.length, tapped_at: taps.map(t => [rows[t].x - place[0], rows[t].z - place[1]]), nods: nod(rows.map(row => row.pitch)),
        unseen: unseenTaps(seen), late: walk && late(walk, rows), rows, reasons: walk?.reasons,
        // to go over its decisions again without the game
        messages: process.env.TUNNEL_KEEP && mode !== 'off' ? seen.messages.map(({ message }) => message).filter(({ event }) => event) : undefined,
    };
}

async function race(app, name, repeat) {
    section(`tunnel: ${name}, with and without the trick`);
    const runs = [], hands = process.env.TRICKS_RACE === '1' ? 'race' : 'person';
    console.log(`      hands: ${hands}, ${describe(readLimits()[hands])}`);
    for (let i = 0; i < repeat * 2; i++) {
        doing(`${i % 2 ? 'It taps jump under the roof' : 'It only runs, to compare'}, time ${(i >> 1) + 1} of ${repeat}`);
        const one = await runThrough(app, name, i % 2 ? 'on' : 'off', await dig(name));
        runs.push(one);
        console.log(`      ${one.mode.padEnd(3)} ${one.whole.toFixed(2)} s${one.roof === null ? '' : `, ${one.roof.toFixed(2)} under the roof`}, ${one.taps} taps${one.late ? `, ${one.late.late} late ${one.late.long} long ${one.late.lost} lost` : ''}, nods ${one.nods.toFixed(1)}${one.mode === 'on' ? `, longest from tap to tap ${one.pause} ticks, view turned ${one.turned.toFixed(1)}` : ''}${one.reasons ? `\n          it did not fit: ${Object.entries(one.reasons).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([why, n]) => `${why} (${n})`).join(', ')}` : ''}${one.there ? '' : ` DID NOT ARRIVE: ${one.answer}`}`);
    }
    mkdirSync(RESULTS, { recursive: true });
    writeFileSync(path.join(RESULTS, `${name}-${hands}-${Date.now()}.json`), JSON.stringify(runs));
    const [off, on] = ['off', 'on'].map(mode => runs.filter(run => run.mode === mode));
    check(`${name}: all arrive unhurt`, runs.every(run => run.there && run.hurt === 0));
    check(`${name}: no tap with the trick off, or under a roof that was not seen`, off.every(run => !run.taps) && on.every(run => !run.unseen));
    check(`${name}: the head nods no more than without it`, Math.max(...on.map(run => run.nods)) <= Math.max(...off.map(run => run.nods)) + 1);
    if (!TUNNELS[name].under) {
        check(`${name}: no tap at all`, on.every(run => !run.taps));
        return;
    }
    const gain = (of) => 1 - median(on.map(of)) / median(off.map(of));
    const whole = gain(run => run.whole);
    if (name === 'bends') check('bends: at least 15% sooner there', whole >= 0.15, `${(whole * 100).toFixed(0)}%`);
    else check(`${name}: at least 25% less time under the roof`, gain(run => run.roof) >= 0.25, `${(gain(run => run.roof) * 100).toFixed(0)}%, the whole way ${(whole * 100).toFixed(0)}%`);
    if (name === 'rises') check('rises: no tap after the roof rises', on.every(run => run.tapped_at.every(([, z]) => z < TUNNELS.rises.under[1] + 1)));
    const pauses = on.map(run => run.pause);
    if (name === 'bends') check('bends: soon taps again after a corner', median(pauses) <= 18, `ticks from tap to tap at most: ${pauses}`);
    if (name === 'straight' || name === 'narrow') {
        check(`${name}: no tap is missed after the first`, pauses.every(ticks => ticks <= 8), `ticks from tap to tap at most: ${pauses}`);
        check(`${name}: the view turns by no more than 1 degree`, on.every(run => run.turned <= 1), on.map(run => run.turned.toFixed(1)).join(', '));
    }
    const gaps = {};
    for (const { rows } of on) presses(rows).forEach((t, i, all) => { if (i && t - all[i - 1] < 12) gaps[t - all[i - 1]] = (gaps[t - all[i - 1]] ?? 0) + 1; });
    const most = Math.max(...on.flatMap(({ rows }) => presses(rows).map((t, _, all) => all.filter(other => other <= t && t - other < 20).length)));
    check(`${name}: never more presses in a second than the limit`, most <= Math.max(1, readLimits()[hands].presses_per_second), `${most} at most. Ticks from one to the next: ${JSON.stringify(gaps)}`);
    const sum = (what) => on.reduce((all, run) => all + run.late[what], 0);
    const bad = sum('late') + sum('long') + sum('lost');
    check(`${name}: fewer than 5% of the taps come late`, bad < 0.05 * sum('taps'), `${sum('late')} pressed late, ${sum('long')} let go late, ${sum('lost')} lost, of ${sum('taps')}`);
}

/** The owner changes a number and saves. Nothing is started again. */
async function limits(app) {
    section('other limits, saved while it runs');
    const file = process.env.MINDCRAFT_LIMITS;
    if (!file) throw new Error('MINDCRAFT_LIMITS has to name a file it may write to');
    const sets = readLimits();
    const runs = [await runThrough(app, 'straight', 'off', await dig('straight'))];
    for (const presses_per_second of [7, 5, 3]) {
        writeFileSync(file, JSON.stringify({ ...sets, person: { ...sets.person, presses_per_second } }));
        const one = await runThrough(app, 'straight', 'on', await dig('straight'));
        const at = presses(one.rows);
        one.most = Math.max(...at.map(t => at.filter(other => other <= t && t - other < 20).length));
        runs.push(one);
        check(`${presses_per_second} a second: it is there unhurt, and never taps more often than that`, one.there && !one.hurt && one.most <= presses_per_second && one.taps > 5, `${one.whole.toFixed(2)} s, ${one.roof.toFixed(2)} under the roof, plain ${runs[0].whole.toFixed(2)} and ${runs[0].roof.toFixed(2)}; ${one.taps} taps, ${one.most} in a second at most, ${one.late.late + one.late.long + one.late.lost} late`);
    }
    writeFileSync(file, JSON.stringify(sets));
    mkdirSync(RESULTS, { recursive: true });
    writeFileSync(path.join(RESULTS, `limits-${Date.now()}.json`), JSON.stringify(runs));
    check('slower limits take longer, and all are quicker than plain', runs[1].roof < runs[2].roof && runs[2].roof < runs[3].roof && runs[3].roof < runs[0].roof);
}

const TOUCHES = [
    ['the mouse', async () => { await driver('move', { x: 500, y: 300 }); await driver('move', { x: 503, y: 300 }); }, () => {}],
    ['a key', () => press(KEY.TAB), () => release(KEY.TAB)],
    ['a click', () => driver('button', { button: 2, action: 1 }), () => driver('button', { button: 2, action: 0 })],
    ['the wheel', () => driver('scroll'), () => {}],
];

/** The owner takes over at random moments and lets it go on at once. */
async function stops(app, times) {
    section(`the owner takes over ${times} times while it taps, and lets it go on at once`);
    doing('The owner touches the keys or the mouse in the middle of its tapping, and lets it go on');
    await tricks('on');
    let done = 0, in_mid_tap = 0;
    const bad = [];
    while (done < times) {
        const place = await dig('straight');
        await putAt(place, 0.5, 0.5);
        const { rows } = await record(async () => {
            let task = app.call('goTo', { target: { block_loc: [place[0], G, place[1] + 53] }, closeness: 0.6 });
            for (let i = 0; i < 5 && done < times; i++) {
                await until('it to run', async () => { const now = await status(); return now.bot && now.down.includes('key.sprint') && now.z > place[1] + 8; });
                await sleep(100 + Math.random() * 500);
                const [, touch, after] = TOUCHES[done++ % TOUCHES.length];
                await touch();
                await after();
                await task;
                task = app.call('resume');
                await bot(true);
            }
            await task;
        });
        // each time the owner had it
        rows.forEach((row, t) => {
            if (row.bot || !rows[t - 1]?.bot) return;
            const back = rows.findIndex((later, i) => i > t && later.bot);
            if (rows[t - 1].keys.includes('jump')) in_mid_tap++;
            const theirs = rows.slice(t, back < 0 ? undefined : back);
            if (theirs.some(one => one.keys.length)) bad.push(`held ${theirs.flatMap(one => one.keys)} after a stop`);
            const views = theirs.slice(1).map(one => `${one.yaw} ${one.pitch}`);
            if (new Set(views).size > 1) bad.push(`the view went on after a stop: ${[...new Set(views)].join(' | ')}`);
            if (back < 0) return;
            const again = rows.slice(back, back + 20);
            const jump = again.findIndex(one => one.keys.includes('jump')), sprint = again.findIndex(one => one.keys.includes('sprint'));
            if (jump >= 0 && (sprint < 0 || jump <= sprint)) bad.push('it jumped before it ran again');
        });
        if (Math.abs(rows.at(-1).z - place[1] - 53.5) > 1.5) bad.push(`it ended at ${rows.at(-1).z - place[1]}`);
    }
    check(`${times} times nothing goes on, and nothing old is pressed when it plays again`, bad.length === 0, `${in_mid_tap} of them with jump down${bad.length ? `: ${bad.join('; ')}` : ''}`);
}

export async function run() {
    const names = process.env.TUNNEL?.split(',') ?? [...Object.keys(TUNNELS), 'stop'];
    const app = await connectApp();
    for (const name of names) {
        if (name === 'stop') await stops(app, Number(process.env.TUNNEL_STOPS ?? 20));
        else if (name === 'limits') await limits(app);
        else await race(app, name, Number(process.env.TUNNEL_REPEAT ?? 2));
    }
    await tricks('off');
    await app.call('stop');
}
