// A look at a cow on the way past it. The numbers come from the game itself, tick by tick, and not from the mod.
//   PASSING=straight,bend,owner,enderman   only these scenes      PASSING_REPEAT=5   each this often

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { check, section, sleep, until } from '../lib/checks.js';
import { driver, server, status } from '../lib/game.js';
import { connectApp } from '../lib/outside.js';
import { game } from '../lib/places.js';
import { relay } from '../lib/relay.js';
import { build, goThere } from './travel.js';

export const order = 61;

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const yawTo = (a, b) => Math.atan2(-(b.x - a.x), b.z - a.z) * 180 / Math.PI;
export const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
const summon = (type, x, z) => `summon ${type} ${x} 0 ${z} {NoAI:1b,Silent:1b,PersistenceRequired:1b}`;

const SCENES = {
    // two to four blocks beside the way, by turns on either side
    straight: { to: [0, 0, 40], build: (i) => [summon('cow', [2, -3, 4, -2, 3, -4][i % 6], 20 + i % 3)], slowest: 5 },
    // the cow stands before a way that turns to the left, and the wall behind it ends the straight part
    bend: {
        to: [24, 0, 22], build: () => ['fill -3 0 -4 -3 2 25 stone', 'fill 3 0 -4 3 2 18 stone', 'fill 3 0 18 28 2 18 stone', 'fill -3 0 25 28 2 25 stone', summon('cow', -2, 13)], slowest: 3.4,
    },
};

/** What a look was like, out of the record: from the first aim at a point to the first along the way after it. */
export function looked(ticks, moments, mob) {
    const off = (t) => Math.hypot(wrap(yawTo(t, mob) - t.yaw), Math.atan2(t.eye - mob.y - mob.height * 0.8, Math.hypot(t.x - mob.x, t.z - mob.z)) * 180 / Math.PI - t.pitch);
    const [from, to] = moments;
    let on = 0, best = 0;
    for (const tick of ticks.slice(from, to + 2)) {
        on = off(tick) <= 5 ? on + 1 : 0;
        best = Math.max(best, on);
    }
    return best;
}

const kill = () => server('kill @e[type=!player]');
/** The number of the state that came last before each message to the mod, counted like the ticks of the record. */
const aims = (from) => relay.asked.filter(({ after, message }) => after >= from && message.op === 'aim')
    .map(({ after, message }) => ({ at: relay.from_mod.slice(from, after).filter(({ message: m }) => m.event === 'state').length, look: message.x !== undefined, yaw: message.yaw }));

async function walk(app, scene, i, watch) {
    await kill();
    const { to: [x, y, z] } = await build({ ...scene, build: scene.build(i) });
    const from = relay.from_mod.length;
    await driver('record', { on: true });
    const { answer } = await goThere(app, { block_loc: [x, y, z] }, 40, 1, watch ? { watch: { entity_type: watch } } : {});
    const { ticks } = await driver('record', { on: false });
    return { answer, ticks, aims: aims(from) };
}

function measure({ ticks, aims }) {
    const first = ticks.findIndex(({ keys }) => keys.includes('W')), last = ticks.findLastIndex(({ keys }) => keys.includes('W'));
    const speed = ticks.map((t, i) => i ? Math.hypot(t.x - ticks[i - 1].x, t.z - ticks[i - 1].z) * 20 : 0);
    const how = { ticks: last - first, released: ticks.slice(first, last).filter(({ keys }) => !keys.includes('W')).length };
    const begun = aims.filter(({ look }, i) => look && !aims[i - 1]?.look).length;
    const begin = aims.find(({ look }) => look);
    if (!begin) return { ...how, begun };
    const end = aims.find(({ look }, i) => !look && i > aims.indexOf(begin));
    const mob = ticks[begin.at]?.mobs.find(({ type }) => type === 'cow');
    const back = ticks.findIndex((t, i) => i > end.at && Math.abs(wrap(t.yaw - end.yaw)) < 5);
    return { ...how, begun, away: end.at - begin.at, on: looked(ticks, [begin.at, end.at], mob), back: back - end.at,
        turned: Math.max(...ticks.slice(begin.at, end.at + 3).map(t => Math.abs(wrap(t.yaw - ticks[begin.at].yaw)))),
        slowest: Math.min(...speed.slice(begin.at, end.at + 12)), aside: Math.max(...ticks.slice(begin.at, end.at + 12).map(t => Math.abs(t.x - ticks[begin.at].x))) };
}

async function compare(app, name, repeat) {
    section(`passing: ${name}, with and without a look`);
    const scene = SCENES[name], all = { without: [], with: [] };
    for (let i = 0; i < repeat; i++) {
        for (const kind of i % 2 ? ['with', 'without'] : ['without', 'with']) {
            const run = await walk(app, scene, i, kind === 'with' && 'cow');
            const how = measure(run);
            all[kind].push(how);
            writeFileSync(path.join(game, `passing-${name}-${kind}-${i + 1}.json`), JSON.stringify(run));
            const arrived = run.answer.text.includes('DONE');
            const ok = arrived && how.released === 0 && (kind === 'without' || how.begun === 1 && how.on >= 6 && how.slowest >= scene.slowest);
            check(`${name} ${kind} ${i + 1}`, ok, JSON.stringify(how, (key, value) => typeof value === 'number' ? Math.round(value * 100) / 100 : value) + (ok ? '' : ` ${run.answer.text.replaceAll('\n', ' ').slice(0, 300)}`));
        }
    }
    const [plain, look] = [all.without, all.with].map(list => median(list.map(({ ticks }) => ticks)));
    check(`${name}: the median is at most 5% slower with the look`, look <= plain * 1.05, `${plain} and ${look} ticks`);
}

/** The owner moves the mouse at some moment of the look, and lets it go on at once. */
async function owner(app, repeat) {
    section('passing: the owner takes the mouse during the look');
    for (let i = 0; i < repeat; i++) {
        await kill();
        const { to: [x, y, z] } = await build({ to: [0, 0, 40], build: [summon('cow', 3, 20)] });
        const from = relay.from_mod.length;
        await driver('move', { x: 500, y: 300 });
        await driver('record', { on: true });
        const going = app.call('goTo', { target: { block_loc: [x, y, z] }, closeness: 1, watch: { entity_type: 'cow' } });
        await until('the look', () => aims(from).some(({ look }) => look), 15);
        const wait = Math.random() * 1100;
        await sleep(wait);
        await driver('move', { x: 503 + i, y: 300 });
        const now = await status();
        const asked = relay.asked.length;
        await app.call('resume').catch(() => {});
        await going;
        await until('the walk to go on', async () => (await status()).down.includes('key.forward'), 5).catch(() => {});
        await sleep(700);
        const { ticks } = await driver('record', { on: false });
        const stop = ticks.findIndex(({ bot }, n) => !bot && ticks[n - 1]?.bot);
        const pressed = ticks.slice(stop).filter(({ bot, keys }) => !bot && keys);
        const old = relay.asked.slice(asked).filter(({ message }) => message.op === 'aim' && message.x !== undefined);
        check(`stop ${i + 1}, ${Math.round(wait)} ms into it`, !now.bot && now.down.length === 0 && pressed.length === 0 && old.length === 0 && ticks.at(-1).keys.includes('W'),
            `held then: ${now.down.join() || 'nothing'}, held while the owner had control: ${pressed.length} ticks, looks after it: ${old.length}, after resume: ${ticks.at(-1).keys}`);
        await app.call('stop');
        await sleep(100);
    }
}

/** Past an enderman that it was asked to look at, which it does not. */
async function enderman(app, repeat) {
    section('passing: an enderman beside the way');
    await server('difficulty easy');
    for (let i = 0; i < repeat; i++) {
        const { answer, ticks, aims } = await walk(app, { to: [0, 0, 30], build: () => [summon('enderman', 3, 16)] }, i, 'enderman');
        check(`enderman ${i + 1}`, answer.text.includes('DONE') && aims.every(({ look }) => !look) && ticks.every(({ health }) => health === 20), answer.text.split('\n').find(line => line.includes('look')) ?? '');
    }
    await server('difficulty peaceful');
}

export async function run() {
    const names = process.env.PASSING?.split(',') ?? ['straight', 'bend', 'owner'];
    const repeat = Number(process.env.PASSING_REPEAT ?? 2);
    const app = await connectApp();
    for (const name of names) {
        if (SCENES[name]) await compare(app, name, repeat);
        else await { owner, enderman }[name](app, repeat);
    }
    await kill();
    await app.call('stop');
}
