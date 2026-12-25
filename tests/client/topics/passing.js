// A glance at a cow on the way past it. The numbers come from the game itself, tick by tick, and not from the mod.
//   PASSING=straight,bend,owner,enderman,hit,two,plain,round,post,owner_hit   only these scenes      PASSING_REPEAT=5   each this often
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

const FROM = Number(process.env.PASSING_FROM ?? 0); // the number of the first, so that parts of a series can run beside each other
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const yawTo = (a, b) => Math.atan2(-(b.x - a.x), b.z - a.z) * 180 / Math.PI;
export const median = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
export const summon = (type, x, z) => `summon ${type} ${x} 0 ${z} {NoAI:1b,Silent:1b,PersistenceRequired:1b}`;

const SCENES = {
    // two to four blocks beside the way, by turns on either side
    straight: { to: [0, 0, 40], build: (i) => [summon('cow', [2, -3, 4, -2, 3, -4][i % 6], 20 + i % 3)], slowest: 5 },
    // the cow stands before a way that turns to the left, and the wall behind it ends the straight part
    bend: {
        to: [24, 0, 31], slowest: 3.4,
        build: () => ['fill -6 0 -4 -6 2 36 stone', 'fill 5 0 -4 5 2 27 stone', 'fill 5 0 27 28 2 27 stone', 'fill -6 0 36 28 2 36 stone', summon('cow', -1, 20)],
    },
};

/** How near the crosshair came to a creature in a glance, in degrees, and for how many ticks it was well on the screen. */
export function looked(ticks, [from, to], mob) {
    const off = ticks.slice(from, to + 2).map(t => Math.hypot(wrap(yawTo(t, mob) - t.yaw), Math.atan2(t.eye - mob.y - mob.height / 2, Math.hypot(t.x - mob.x, t.z - mob.z)) * 180 / Math.PI - t.pitch));
    return { nearest: Math.min(...off), on: off.filter(degrees => degrees < 40).length };
}

export const kill = () => server('kill @e[type=!player]');
/** The number of the state that came last before each message to the mod, counted like the ticks of the record. */
const aims = (from) => relay.asked.filter(({ after, message }) => after >= from && message.op === 'aim')
    .map(({ after, message }) => ({ at: relay.from_mod.slice(from, after).filter(({ message: m }) => m.event === 'state').length, look: message.why === 'glance', strike: message.entity !== undefined, yaw: message.yaw }));

async function walk(app, scene, i, watch) {
    await kill();
    const { to: [x, y, z] } = await build({ ...scene, build: scene.build(i) });
    const from = relay.from_mod.length;
    await driver('record', { on: true });
    const { answer } = await goThere(app, { block_loc: [x, y, z] }, 40, 1, watch ? { watch: { entity_type: watch } } : {});
    const { ticks } = await driver('record', { on: false });
    return { answer, ticks, aims: aims(from) };
}

export function measure({ ticks, aims }) {
    const first = ticks.findIndex(({ keys }) => keys.includes('W')), last = ticks.findLastIndex(({ keys }) => keys.includes('W'));
    const speed = ticks.map((t, i) => i ? Math.hypot(t.x - ticks[i - 1].x, t.z - ticks[i - 1].z) * 20 : 0);
    const how = { ticks: last - first, released: ticks.slice(first, last).filter(({ keys }) => !keys.includes('W')).length };
    const begun = aims.filter(({ look }, i) => look && !aims[i - 1]?.look).length;
    const begin = aims.find(({ look }) => look);
    if (!begin) return { ...how, begun };
    const end = aims.find(({ look }, i) => !look && i > aims.indexOf(begin));
    const mob = ticks[begin.at]?.mobs.find(({ type }) => type === 'cow');
    // on the way it goes at that moment, which can be another than when the look ended
    const back = ticks.findIndex((t, i) => i > end.at && Math.abs(wrap(t.yaw - aims.findLast(({ at, look }) => !look && at < i).yaw)) < 5);
    return { ...how, begun, away: end.at - begin.at, ...looked(ticks, [begin.at, end.at], mob), back: back < 0 ? 99 : back - end.at,
        turned: Math.max(...ticks.slice(begin.at, end.at + 3).map(t => Math.abs(wrap(t.yaw - ticks[begin.at].yaw)))),
        slowest: Math.min(...speed.slice(begin.at, end.at + 12)), aside: Math.max(...ticks.slice(begin.at, end.at + 12).map(t => Math.abs(t.x - ticks[begin.at].x))) };
}

/** It was on the screen, and this time the head did not turn for it, which people do too. */
const seen = ({ answer }) => /You saw cow .* without turning/.test(answer.text);

async function compare(app, name, repeat) {
    section(`passing: ${name}, with and without a look`);
    const scene = SCENES[name], all = { without: [], with: [] };
    for (let i = FROM; i < FROM + repeat; i++) {
        for (const kind of i % 2 ? ['with', 'without'] : ['without', 'with']) {
            const run = await walk(app, scene, i, kind === 'with' && 'cow');
            const how = measure(run);
            all[kind].push(how);
            writeFileSync(path.join(game, `passing-${name}-${kind}-${i + 1}.json`), JSON.stringify(run));
            const arrived = run.answer.text.includes('DONE');
            const ok = arrived && how.released === 0 && (kind === 'without' || seen(run) || how.begun === 1 && how.on >= 2 && how.back >= 0 && how.back <= 10 && how.slowest >= scene.slowest);
            check(`${name} ${kind} ${i + 1}`, ok, JSON.stringify(how, (key, value) => typeof value === 'number' ? Math.round(value * 100) / 100 : value) + (ok ? '' : ` ${run.answer.text.replaceAll('\n', ' ').slice(0, 300)}`));
        }
    }
    const [plain, look] = [all.without, all.with].map(list => median(list.map(({ ticks }) => ticks)));
    check(`${name}: the median is at most 5% slower with the look`, look <= plain * 1.05, `${plain} and ${look} ticks`);
}

/** Husks at these places, counted from an origin. They come at the player by themselves. @returns their ids */
export async function bringHusks([ox, oz], places) {
    for (const [x, z] of places) await server(`summon husk ${ox + x + 0.5} -60 ${oz + z + 0.5} {Silent:1b,PersistenceRequired:1b,CanPickUpLoot:0b,IsBaby:0b}`);
    await driver('record', { on: true });
    await sleep(150);
    const { ticks } = await driver('record', { on: false });
    return ticks.at(-1).mobs.filter(({ type }) => type === 'husk').map(({ id }) => id);
}
// how far beside the way it starts, and how far on
const COMES = [[1, 26], [-1, 26], [2, 27], [-2, 27], [1, 28], [-1, 28]];

/** Runs past husks that come at it, and hits those that are named. */
async function hits(app, name, repeat) {
    section(`passing: ${name === 'two' ? 'two husks' : name === 'plain' ? 'a husk that is not to be hit' : name === 'round' ? 'round a husk that comes' : name === 'post' ? 'round a husk that stands on the way' : 'one husk'}`);
    await server('difficulty easy');
    const all = [], round = ['round', 'post'].includes(name);
    for (let i = 0; i < repeat; i++) {
        await kill();
        const n = i + FROM;
        const [x, z] = COMES[n % COMES.length];
        const { origin, to } = await build({ to: [0, 0, 45], build: [] });
        await server('effect clear @a');
        await server('effect give @a instant_health 1 5 true');
        await server('item replace entity @a hotbar.0 with iron_sword');
        const ids = await bringHusks(origin, name === 'two' ? [[x, z], [-x, z + 9]] : [[x, z]]);
        if (name === 'post') await server('execute as @e[type=husk] run data merge entity @s {NoAI:1b}');
        const from = relay.from_mod.length;
        await driver('record', { on: true });
        const { answer } = await goThere(app, { block_loc: to }, 40, 1, name === 'plain' ? {} : round ? { round: ids } : { hit: ids });
        const { ticks } = await driver('record', { on: false });
        const run = { answer, ticks, aims: aims(from), ids };
        writeFileSync(path.join(game, `passing-${name}-${n + 1}.json`), JSON.stringify(run));
        const how = fight(run);
        all.push(how);
        const ok = answer.text.includes('DONE') && how.released === 0 && how.swings === how.hurt.length && (round ? how.swings === 0 && how.lost === 0 && how.nearest > (name === 'post' ? 3 : 1.9) : name === 'plain' ? how.swings === 0 : how.hurt.length === ids.length && how.hurt.every(({ high }) => high > 0.3 && high < 0.75));
        check(`${name} ${n + 1}, ${x} beside`, ok, JSON.stringify(how) + (ok ? '' : ` ${answer.text.replaceAll('\n', ' ').slice(0, 400)}`));
    }
    const blows = all.flatMap(({ hurt }) => hurt), wide = blows.filter(({ aside }) => aside >= 28);
    console.log(`      ${name}: ${wide.length} of ${blows.length} hit from 28 degrees or more, hit back after ${wide.filter(({ hit_back }) => hit_back).length} of these and ${blows.filter(({ aside, hit_back }) => aside < 28 && hit_back).length} of the others`);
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
        const mob = at(i - 1, id);
        // how far from the middle of it the crosshair was when the click came, and how far from the way
        const middle = wrap(yawTo(ticks[i - 1], mob) - ticks[i - 1].yaw);
        // and how high on it, from 0 at the feet to 1
        const { x, z, eye, pitch } = ticks[i - 1];
        const high = (eye - Math.tan(pitch * Math.PI / 180) * (Math.hypot(mob.x - x, mob.z - z) - 0.2) - mob.y) / mob.height;
        return [{ id, damage: round(at(i - 1, id).health - at(i, id).health), away: round(away[0]), thrown: round(Math.max(...thrown)), met_again: again < 0 ? null : again, aside: round(Math.abs(wrap(ticks[i - 1].yaw))), middle: round(Math.abs(middle)), high: round(high), hit_back: ticks.slice(i, i + 80).filter((t, n) => n && t.health < ticks[i + n - 1].health).length, slowest: round(Math.min(...ticks.slice(i, i + 25).map((_, n) => i + n < last ? speed(i + n) : 9))) }];
    });
    return { ticks: last - first, released: ticks.slice(first, last).filter(({ keys }) => !keys.includes('W')).length, swings: clicks.length, hurt, nearest: round(Math.min(...ticks.flatMap(t => t.mobs.filter(({ id }) => ids.includes(id)).map(mob => Math.hypot(mob.x - t.x, mob.z - t.z))))), wide: round(Math.max(...ticks.map(t => Math.abs(t.x - ticks[0].x)))), lost: round(ticks[0].health - Math.min(...ticks.map(({ health }) => health))) };
}

/** The owner moves the mouse at some moment of the look, or of the hit, and lets it go on at once. */
async function owner(app, repeat, hit = false) {
    section(`passing: the owner takes the mouse during the ${hit ? 'hit' : 'look'}`);
    if (hit) await server('difficulty easy');
    let refused = 0;
    for (let i = FROM; i < FROM + repeat; i++) {
        await kill();
        const { origin, to: [x, y, z] } = await build({ to: [0, 0, 40], build: hit ? [] : [summon('cow', 3, 20)] });
        let more = { watch: { entity_type: 'cow' } };
        if (hit) {
            await server('effect clear @a');
            await server('effect give @a instant_health 1 5 true');
            await server('item replace entity @a hotbar.0 with iron_sword');
            more = { hit: await bringHusks(origin, [COMES[i % COMES.length]]) };
        }
        const from = relay.from_mod.length;
        await driver('move', { x: 500, y: 300 });
        await driver('record', { on: true });
        const going = app.call('goTo', { target: { block_loc: [x, y, z] }, closeness: 1, ...more });
        const began = await until(hit ? 'the turn to the husk' : 'the look', () => aims(from).some(({ look, strike }) => look || strike), 9).catch(() => false);
        if (!began) { // it may refuse, which is no stop to test: again
            if (++refused > 8) throw new Error('it never began');
            await app.call('stop');
            await going;
            await driver('record', { on: false });
            i--;
            continue;
        }
        const wait = Math.random() * (hit ? 600 : 1100);
        await sleep(wait);
        // the first move after the cursor was grabbed may be the grab's own
        await driver('move', { x: 503 + i, y: 300 });
        await driver('move', { x: 506 + i, y: 300 });
        const now = await status();
        const asked = relay.asked.length;
        await going;
        const resumed = app.call('resume'); // which answers when the walk is over
        await until('the walk to go on', async () => (await status()).down.includes('key.forward'), 5).catch(() => {});
        await sleep(700);
        const { ticks } = await driver('record', { on: false });
        writeFileSync(path.join(game, `passing-owner${hit ? '-hit' : ''}-${i + 1}.json`), JSON.stringify({ ticks }));
        const stop = ticks.findIndex(({ bot }, n) => !bot && ticks[n - 1]?.bot);
        const pressed = ticks.slice(stop).filter(({ bot, keys }) => !bot && keys);
        const old = relay.asked.slice(asked).filter(({ message }) => message.op === 'aim' && (message.why === 'glance' || message.entity !== undefined));
        const late = ticks.slice(stop).filter(({ keys }) => keys.includes('L')).length;
        check(`stop ${i + 1}, ${Math.round(wait)} ms into it`, stop > 0 && !now.bot && now.down.length === 0 && pressed.length === 0 && old.length === 0 && late === 0 && ticks.at(-1).keys.includes('W'),
            `let go at tick ${stop} of ${ticks.length}, the bot in control right after: ${now.bot}, held then: ${now.down.join() || 'nothing'}, held while the owner had control: ${pressed.length} ticks, aims at it afterwards: ${old.length}, clicks: ${late}, after resume: ${ticks.at(-1).keys}`);
        await app.call('stop');
        await resumed;
        await sleep(100);
    }
    console.log(`      ${refused} times it did not begin`);
    if (hit) await server('difficulty peaceful');
}

/** Past an enderman that it was asked to look at, which it does not. */
async function enderman(app, repeat) {
    section('passing: an enderman beside the way');
    await server('difficulty easy');
    for (let i = 0; i < repeat; i++) {
        await server('effect clear @a');
        await server('effect give @a instant_health 1 5 true');
        const run = await walk(app, { to: [0, 0, 30], build: () => [summon('enderman', 3, 16)] }, i, 'enderman');
        const { answer, ticks, aims } = run;
        writeFileSync(path.join(game, `passing-enderman-${i + 1}.json`), JSON.stringify(run));
        check(`enderman ${i + 1}`, answer.text.includes('DONE') && aims.every(({ look }) => !look) && ticks.every(({ health }) => health >= ticks[0].health),
            `looks: ${aims.filter(({ look }) => look).length}, health from ${ticks[0].health} to ${Math.min(...ticks.map(({ health }) => health))}, ${answer.text.split('\n').find(line => line.includes('look')) ?? answer.text.slice(0, 200)}`);
    }
    await server('difficulty peaceful');
}

export async function run() {
    const names = process.env.PASSING?.split(',') ?? ['straight', 'bend', 'owner'];
    const repeat = Number(process.env.PASSING_REPEAT ?? 2);
    const app = await connectApp();
    for (const name of names) {
        if (SCENES[name]) await compare(app, name, repeat);
        else if (['hit', 'two', 'plain', 'round', 'post'].includes(name)) await hits(app, name, repeat);
        else if (name === 'owner_hit') await owner(app, repeat, true);
        else await { owner, enderman }[name](app, repeat);
    }
    await kill();
    await app.call('stop');
}
