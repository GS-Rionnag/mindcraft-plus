// Another player: following them, giving them things, staying and getting away. Set PLAYERS_TIMES to do each scene that
// many times, and PLAYERS_SCENES to some of their names, as in PLAYERS_SCENES=walk,give.

import process from 'node:process';
import { check, section, sleep, until } from '../lib/checks.js';
import { FRIEND, friendJoins } from '../lib/friend.js';
import { KEY, driver, focus, server, status, tap } from '../lib/game.js';
import { connectApp, first } from '../lib/outside.js';
import { doing } from '../lib/wall.js';

export const about = 'The bot follows a friend without touching them, keeps out of their way, and throws them just what it was asked to give';

const times = Number(process.env.PLAYERS_TIMES ?? 1);
const only = process.env.PLAYERS_SCENES?.split(',');
const OTHERS = ['Bystander1', 'Bystander2'];
const ME = `@a[${[FRIEND, ...OTHERS].map(name => `name=!${name}`).join()}]`;
const BODY = 0.6; // blocks from the middle of one player to that of another when they touch

let app = null;
let friend = null;

const flat = (text) => text.replaceAll('\n', ' ').slice(0, 400);
const apart = (one, other) => Math.hypot(one.x - other.x, one.z - other.z);
const gap = async () => apart(await status(), friend.position());

/** Begins a task as an outside agent: {ended}. Unfocused, or the real mouse passing over the window stops it. */
async function begin(name, params) {
    const from = Date.now();
    const started = app.call(name, params);
    let over = false;
    started.then(() => { over = true; }, () => { over = true; });
    await until(`${name} to start or end`, async () => over || (await status()).bot, 15);
    if (Date.now() - from > 1500) console.log(`      ${name} took ${Date.now() - from} ms to begin`);
    await driver('focus_event', { focused: false });
    const ended = (async () => {
        let result = await started;
        while (result.text.includes('STILL RUNNING')) result = await app.call('wait');
        return { ...result, done: result.text.includes('is DONE') };
    })();
    ended.catch(() => {}); // reported by whoever waits for it
    return { ended };
}

const task = async (name, params) => (await begin(name, params)).ended;

/** Watches both while something goes on: the least and the most between them. */
async function watched(play) {
    const seen = { least: Infinity, most: 0, on: true, path: [], steps: [] };
    const from = Date.now();
    const watching = (async () => {
        while (seen.on) {
            const me = await status(), them = friend.position();
            const now = apart(me, them);
            seen.path.push(`${Date.now() - from}: ${me.x.toFixed(1)} ${me.z.toFixed(1)} looks ${me.yaw.toFixed(0)} ${me.pitch.toFixed(0)}, they ${them.x.toFixed(1)} ${them.z.toFixed(1)}`);
            seen.least = Math.min(seen.least, now);
            seen.steps.push({ ms: Date.now() - from, me, them });
            seen.most = Math.max(seen.most, now);
            await sleep(50);
        }
    })();
    try {
        await play();
    } finally {
        seen.on = false;
        await watching;
    }
    return seen;
}

/** How often it came to a stand while they walked on, but for its start. */
function stopsIn(steps) {
    let stops = 0, stood = true;
    for (let i = 3; i < steps.length; i++) {
        const [before, now] = [steps[i - 3], steps[i]];
        if (now.ms < 3000 || apart(before.them, now.them) < 0.3) continue;
        const stands = apart(before.me, now.me) < 0.1;
        if (stands && !stood) stops++;
        stood = stands;
    }
    return stops;
}

/** Follows past two other players who stand on the way, and whom the friend goes round. */
async function pastOthers() {
    const others = [];
    try {
        for (const [i, name] of OTHERS.entries()) {
            others.push(await friendJoins(name));
            await server(`tp ${name} 0.5 -60 ${[10.5, 17.5][i]}`);
        }
        await sleep(1000);
        let least = Infinity, on = true;
        const watching = (async () => {
            while (on) {
                const me = await status();
                least = Math.min(least, ...others.map(other => apart(me, other.position())));
                await sleep(50);
            }
        })();
        let wrong = null;
        try {
            wrong = await followed(() => friend.go([[0.5, 7], [2.3, 10.5], [0.5, 14], [-1.3, 17.5], [0.5, 21], [0.5, 30]]), { most: 16 });
        } finally {
            on = false;
            await watching;
        }
        console.log(`      ${least.toFixed(1)} blocks from the nearest of the others`);
        return wrong ?? (least >= BODY ? null : `it came as near to somebody else as ${least.toFixed(1)} blocks`);
    } finally {
        for (const other of others) other.leave();
    }
}

/** Follows while the friend does something, and stops then. What is wrong with it, or null. */
async function followed(play, { most = 14, end = 6, passes = false, paced = false } = {}) {
    const { ended } = await begin('follow', { target: { player: FRIEND } });
    let over = null;
    let near_after = 0;
    ended.then(result => { over = result; }, () => {});
    const seen = await watched(async () => {
        await play();
        const stood = Date.now();
        await until('it to be near them', async () => over || await gap() <= end, 10).catch(() => {});
        near_after = (Date.now() - stood) / 1000;
        await sleep(2000);
    });
    const last = await gap();
    const early = over;
    await app.call('stop');
    await app.call('resume', { restart_task: false });
    await ended;
    const now = await status();
    const numbers = `${seen.least.toFixed(1)} to ${seen.most.toFixed(1)} blocks apart, ${last.toFixed(1)} at the end, near them ${near_after.toFixed(1)} s after they stood`;
    // who comes past the bot has to have been near it, or this shows nothing
    const stops = paced ? stopsIn(seen.steps) : 0;
    if (paced) console.log(`      it stood still ${stops} times while they walked`);
    const good = !early && !stops && (!passes || seen.least < 2) && seen.least >= BODY && seen.most <= most && last <= end && !now.down.length;
    if (good) console.log(`      ${numbers}`);
    else console.log(seen.path.filter((_, i) => i % 3 === 0).map(line => `        ${line}`).join('\n'));
    return good ? null : `${numbers}, held ${now.down}${early ? `, ended early: ${flat(early.text)}` : ''}`;
}

/** The owner presses a key in the middle of a task. What is wrong then, or null. */
async function takenOver(ended) {
    await driver('focus_event', { focused: true });
    await tap(KEY.W);
    const now = await status();
    const { text } = await ended;
    await app.call('resume', { restart_task: false });
    return !now.bot && !now.down.length && text.includes('owner took the controls') ? null : `bot ${now.bot}, held ${now.down}, ${first(text)}`;
}

const mine = async (name) => Number((await app.call('inventory')).text.match(new RegExp(`^- ${name}: (\\d+)`, 'm'))?.[1] ?? 0);

/** Gives 3 of 5 bread, with a stick that is to stay. */
const gives = (x, y, z, extra = []) => [[`tp ${FRIEND} ${x} ${y} ${z}`, `give ${ME} bread 5`, `give ${ME} stick 1`, ...extra], async () => {
    const { done, text } = await task('givePlayer', { player_name: FRIEND, items: { bread: 3 } });
    await sleep(500);
    const has = [friend.has('bread'), await mine('bread'), await mine('stick')];
    return done && has.join() === '3,2,1' ? null : `the friend has ${has[0]} bread, the bot ${has[1]} and ${has[2]} sticks: ${flat(text)}`;
}];

const away = (distance) => async () => {
    const from = await status();
    const { done, text } = await task('moveAway', { distance });
    const now = await status();
    const went = apart(from, now);
    return done && went >= distance - 0.2 && went < distance + 4 && Math.abs(now.y + 60) < 0.01 ? null : `${went.toFixed(1)} blocks at y ${now.y.toFixed(1)}: ${flat(text)}`;
};

/** Gets away with the friend right in front of it. */
const awayFrom = (distance) => async () => {
    let wrong = null;
    const { least } = await watched(async () => { wrong = await away(distance)(); });
    return wrong ?? (least > 1.8 ? null : `came as near to them as ${least.toFixed(1)} blocks`);
};

/** What each builds, and what it does: null when it went well, else what went wrong. */
const SCENES = {
    walk: [[`tp ${FRIEND} 0.5 -60 4.5`], () => followed(() => friend.go([[0.5, 14], [9, 14], [9, 4]]))],
    run: [[`tp ${FRIEND} 0.5 -60 4.5`], () => followed(() => friend.go([[-3.5, 13], [-14, 13], [-14, 0]], { sprint: true }))],
    // as people travel. They are hardly ever seen on the ground then
    'run and jump': [[`tp ${FRIEND} 0.5 -60 4.5`], () => followed(() => friend.go([[0.5, 14], [-14, 13], [-14, -12], [10, -12]], { sprint: true, jumps: true }), { most: 20 })],
    'walks far': [[`tp ${FRIEND} 0.5 -60 4.5`], () => followed(() => friend.go([[0.5, 60]]), { paced: true })],
    sneaks: [[`tp ${FRIEND} 0.5 -60 4.5`], () => followed(() => friend.go([[0.5, 16]], { sneak: true }), { paced: true })],
    'past two others': [[`tp ${FRIEND} 0.5 -60 4.5`], pastOthers],
    'turns round': [[`tp ${FRIEND} 0.5 -60 4.5`], () => followed(() => friend.go([[0.5, 18], [0.5, -10]]))],
    // the friend jumps it, and it finds a way of its own
    gap: [[`tp ${FRIEND} 0.5 -60 4.5`, 'fill -7 -63 8 7 -61 9 air'], () => followed(async () => {
        await friend.go([[0.5, 7.5, 'jump'], [0.5, 15]], { sprint: true });
        await sleep(4000);
    }, { most: 20 })],
    'behind a wall': [[`tp ${FRIEND} 0.5 -60 4.5`, 'fill -8 -60 8 3 -57 8 stone'], () => followed(() => friend.go([[5, 7], [5, 10], [-5, 11]]))],
    'towards it': [[`tp ${FRIEND} 0.5 -60 6.5`], () => followed(() => friend.go([[0.5, -6]]), { passes: true })],
    'in a passage': [[`tp ${FRIEND} 0.5 -60 9.5`, 'fill -1 -60 0 -1 -58 12 stone', 'fill 1 -60 0 1 -58 12 stone'], () => followed(() => friend.go([[0.5, -5]]), { passes: true })],
    lost: [[`tp ${FRIEND} 0.5 -60 6.5`], async () => {
        const { ended } = await begin('follow', { target: { player: FRIEND } });
        await sleep(1500);
        await server(`tp ${FRIEND} 300 -60 300`);
        const { done, text } = await ended;
        return !done && text.includes(FRIEND) && /0\.5, -60\.0, 6\.5|\(0, -60, 6\)/.test(text) ? null : flat(text);
    }],
    'the owner stops it following': [[`tp ${FRIEND} 0.5 -60 4.5`], async () => {
        const { ended } = await begin('follow', { target: { player: FRIEND } });
        const walk = friend.go([[0.5, 17]]);
        await until('walking', async () => (await status()).down.includes('key.forward'));
        const wrong = await takenOver(ended);
        await walk;
        return wrong;
    }],
    stay: [[`tp ${FRIEND} 3.5 -60 4.5`], async () => {
        const from = await status();
        const began = Date.now();
        const { done, text } = await task('stay', { seconds: 3 });
        const now = await status();
        const took = (Date.now() - began) / 1000;
        return done && took >= 3 && took < 5 && apart(from, now) < 0.01 && now.yaw === from.yaw ? null : `${took} s: ${flat(text)}`;
    }],
    'the owner stops it staying': [[`tp ${FRIEND} 3.5 -60 4.5`], async () => {
        const { ended } = await begin('stay', {});
        await sleep(1000);
        return takenOver(ended);
    }],
    away: [[`tp ${FRIEND} 3.5 -60 4.5`], away(8)],
    'away from who is in front': [[`tp ${FRIEND} 0.5 -60 4.5`], awayFrom(8)],
    // open only to the west, past a pit
    'away from between walls': [[`tp ${FRIEND} 3.5 -60 8.5`, 'fill -4 -60 -3 3 -57 -3 stone', 'fill 3 -60 -3 3 -57 3 stone', 'fill -4 -60 3 3 -57 3 stone',
        'fill -3 -63 -2 -3 -61 0 air'], away(8)],
    give: gives(4.5, -60, 7.5),
    'give to somebody close': gives(0.5, -60, 1.5),
    'give to somebody higher': gives(2.5, -58, 6.5, ['fill 1 -60 5 5 -60 9 stone', 'fill 1 -59 6 5 -59 9 stone']),
    'the owner stops it giving': [[`tp ${FRIEND} 0.5 -60 12.5`, `give ${ME} bread 5`], async () => {
        const { ended } = await begin('givePlayer', { player_name: FRIEND, items: { bread: 3 } });
        await until('walking', async () => (await status()).down.includes('key.forward'));
        const wrong = await takenOver(ended);
        const has = await mine('bread');
        return wrong ?? (has === 5 ? null : `${has} bread left`);
    }],
};

async function build(commands) {
    await focus();
    await app.call('stop');
    friend.stop();
    await server(`tp ${ME} 0.5 -60 0.5 0 0`);
    await server(`tp ${FRIEND} 18.5 -60 18.5`);
    for (const line of ['fill -20 -60 -20 20 -48 20 air', 'fill -20 -61 -20 20 -61 20 grass_block', 'fill -20 -63 -20 20 -62 20 dirt',
        'kill @e[type=!player]', 'clear @a', ...commands]) await server(line);
    // once more, now that what it stands on is there
    await server(commands.find(line => line.startsWith(`tp ${FRIEND} `)));
    await server(`tp ${ME} 0.5 -60 0.5 0 0`);
    // the friend may not know yet where it was put, and would take itself for somewhere else
    const place = commands.map(line => line.match(new RegExp(`^tp ${FRIEND} (\\S+) (\\S+) (\\S+)$`))).find(match => match).slice(1).map(Number);
    await until('the friend to stand at its place', async () => {
        const { x, y, z } = friend.position();
        const there = await driver('console', { command: `execute positioned ${place.join(' ')} if entity @a[name=${FRIEND},distance=..0.3]` });
        return Math.hypot(x - place[0], y - place[1], z - place[2]) < 0.3 && there.text.includes('passed');
    }, 10);
    await sleep(500);
}

export async function run() {
    section('another player');
    app = await connectApp();
    friend = await friendJoins();
    try {
        for (const [name, [commands, play]] of Object.entries(SCENES)) {
            if (only && !only.includes(name)) continue;
            let good = 0, touched = 0;
            const took = [];
            for (let i = 0; i < times; i++) {
                await build(commands);
                doing(`${name}, time ${i + 1} of ${times}`);
                const from = Date.now();
                const wrong = await play().catch(error => error.message);
                // the real mouse or keyboard was used in the window, which says nothing about the bot
                if (wrong?.includes('owner took the controls') && !name.startsWith('the owner') && ++touched <= 5) {
                    console.log(`      ${name}, time ${i + 1}: someone touched the window, once more`);
                    i--;
                    continue;
                }
                took.push(Math.round((Date.now() - from) / 1000));
                if (wrong === null) {
                    good++;
                    continue;
                }
                console.log(`      ${name}, time ${i + 1}: ${wrong}`);
                await driver('screenshot', { name: `players-${name.replaceAll(' ', '-')}-${i + 1}.png` });
            }
            check(`${name}, ${good} of ${times}`, good === times, `${took.join(', ')} s`);
        }
        check('nobody hurt the friend', !friend.hurt, friend.hurt);
    } finally {
        friend.leave();
    }
    await focus();
}
