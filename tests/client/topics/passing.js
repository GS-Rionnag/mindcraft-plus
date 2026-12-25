// A look at a cow on the way past it. The numbers come from the game itself, tick by tick, and not from the mod.
//   PASSING=straight,bend,owner,enderman,hit,two,plain,owner_hit   only these scenes      PASSING_REPEAT=5   each this often
// The bot hits only the husks the test names to it.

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

const husk = (x, z, more = '') => `summon husk ${x} 0 ${z} {Silent:1b,PersistenceRequired:1b,CanPickUpLoot:0b,IsBaby:0b${more}}`;
// how far beside the way it starts, and how far on
const COMES = [[1, 26], [-1, 26], [2, 27], [-2, 27], [1, 28], [-1, 28]];

/** Runs past husks that come at it, and hits those that are named. */
async function hits(app, name, repeat) {
    section(`passing: ${name === 'two' ? 'two husks' : name === 'plain' ? 'a husk that is not to be hit' : 'one husk'}`);
    await server('difficulty easy');
    const all = [];
    for (let i = 0; i < repeat; i++) {
        await kill();
        const n = i + Number(process.env.PASSING_FROM ?? 0);
        const [x, z] = COMES[n % COMES.length];
        const { origin, to } = await build({ to: [0, 0, 45], build: [] });
        await server('effect clear @a');
        await server('effect give @a instant_health 1 5 true');
        await server('item replace entity @a hotbar.0 with iron_sword');
        const placed = (text) => text.replace(/husk (-?\d+) 0 (\d+)/, (_, a, b) => `husk ${origin[0] + Number(a) + 0.5} -60 ${origin[1] + Number(b) + 0.5}`);
        await server(placed(husk(x, z)));
        if (name === 'two') await server(placed(husk(-x, z + 9)));
        await driver('record', { on: true });
        await sleep(150);
        const { ticks: [first] } = await driver('record', { on: false });
        const ids = first.mobs.filter(({ type }) => type === 'husk').map(({ id }) => id);
        const from = relay.from_mod.length;
        await driver('record', { on: true });
        const { answer } = await goThere(app, { block_loc: to }, 40, 1, name === 'plain' ? {} : { hit: ids });
        const { ticks } = await driver('record', { on: false });
        const run = { answer, ticks, aims: aims(from), ids };
        writeFileSync(path.join(game, `passing-${name}-${n + 1}.json`), JSON.stringify(run));
        const how = fight(run);
        all.push(how);
        const ok = answer.text.includes('DONE') && how.released === 0 && how.swings === how.hurt.length && (name === 'plain' ? how.swings === 0 : how.hurt.length === ids.length);
        check(`${name} ${n + 1}, ${x} beside`, ok, JSON.stringify(how) + (ok ? '' : ` ${answer.text.replaceAll('\n', ' ').slice(0, 400)}`));
    }
    console.log(`      ${name}: ${all.filter(({ hurt }) => hurt.length).length} of ${repeat} hit, median ${median(all.map(({ ticks }) => ticks))} ticks`);
    await server('difficulty peaceful');
}

/** What came of it: the clicks, who lost health by them, and what became of the runner and of who was hit. */
function fight({ ticks, ids }) {
    const first = ticks.findIndex(({ keys }) => keys.includes('W')), last = ticks.findLastIndex(({ keys }) => keys.includes('W'));
    const round = (value) => Math.round(value * 100) / 100;
    const clicks = ticks.flatMap(({ keys }, i) => keys.includes('L') && !ticks[i - 1]?.keys.includes('L') ? [i] : []);
    const at = (i, id) => ticks[i]?.mobs.find(mob => mob.id === id);
    const speed = (i) => Math.hypot(ticks[i].x - ticks[i - 1].x, ticks[i].z - ticks[i - 1].z) * 20;
    const hurt = ids.flatMap(id => {
        const i = ticks.findIndex((_, n) => n > 0 && at(n, id)?.health < at(n - 1, id)?.health);
        if (i < 0) return [];
        const away = ticks.slice(i, i + 60).map((t, n) => at(i + n, id) ? Math.hypot(at(i + n, id).x - t.x, at(i + n, id).z - t.z) : 99);
        const thrown = ticks.slice(i, i + 25).map((t, n) => at(i + n, id) ? Math.hypot(at(i + n, id).x - at(i - 1, id).x, at(i + n, id).z - at(i - 1, id).z) : 0);
        const again = away.findIndex((d, n) => n > 5 && d < 1.2);
        return [{ id, damage: round(at(i - 1, id).health - at(i, id).health), away: round(away[0]), thrown: round(Math.max(...thrown)), met_again: again < 0 ? null : again, slowest: round(Math.min(...ticks.slice(i, i + 25).map((_, n) => i + n < last ? speed(i + n) : 9))) }];
    });
    return { ticks: last - first, released: ticks.slice(first, last).filter(({ keys }) => !keys.includes('W')).length, swings: clicks.length, hurt, lost: round(ticks[0].health - Math.min(...ticks.map(({ health }) => health))) };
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
        else if (['hit', 'two', 'plain'].includes(name)) await hits(app, name, repeat);
        else await { owner, enderman }[name](app, repeat);
    }
    await kill();
    await app.call('stop');
}
