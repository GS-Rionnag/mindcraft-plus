import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { check, section, sleep, until } from '../lib/checks.js';
import { driver, server, status } from '../lib/game.js';
import { connectApp, first } from '../lib/outside.js';
import { nod } from '../lib/nod.js';
import { game } from '../lib/places.js';
import { relay } from '../lib/relay.js';
import { doing } from '../lib/wall.js';

export const about = 'The bot finds its way around obstacles it has never seen: walls, gaps, water, stairs, doors';

// Getting around obstacles, each on ground the bot has never seen, so that it has to find its way.
//   TRAVEL=wall,door   only these courses        TRAVEL_REPEAT=5   each this often

export const order = 60;

const G = -60; // where the feet are on the flat world
const oak = (x, z, half) => `oak_door[facing=south,half=${half},open=false,hinge=left]`;
const doorAt = (floor, open) => ['fill -20 0 7 20 4 7 stone', ...floor ? ['fill -4 0 8 4 0 14 stone'] : [], ...['lower', 'upper'].map((half, i) => `setblock 0 ${floor + i} 7 oak_door[facing=south,half=${half},open=${open},hinge=left]`)];

/** Each builds at an origin, facing south: commands with ~ replaced, the start, and where to go. halt: seconds it may stand still, wide: blocks it may stray to the side, nods: degrees the head may go up or down and back, look: states at the start for a first look at the ground, which do not count for that, alive: it is enough that it ends on land with its health, past: when it went at least this far south first. */
export const COURSES = {
    flat: { build: [], to: [20, 0, 98], halt: 0.3, limit: 40, nods: 4, look: 45 },
    wall: { build: ['fill -6 0 8 6 3 8 stone'], to: [0, 0, 14], halt: 1 },
    dead_end: { build: ['fill -5 0 8 5 3 8 stone', 'fill -5 0 0 -5 3 8 stone', 'fill 5 0 0 5 3 8 stone'], to: [0, 0, 14], halt: 2 },
    steps: {
        build: [...[0, 1, 2, 3].map(i => `fill -1 0 ${5 + i} 1 ${i} ${5 + i} stone`), 'fill -1 0 9 1 3 12 stone', ...[0, 1, 2, 3].map(i => `fill -1 0 ${13 + i} 1 ${3 - i} ${13 + i} stone`),
            'fill -30 0 9 -2 3 9 glass', 'fill 2 0 9 30 3 9 glass'],
        to: [0, 0, 20], halt: 1,
    },
    gaps: {
        // of one, two and three blocks, too high up to climb down and walk
        build: ['fill -1 5 -2 1 5 5 stone', 'fill 0 5 7 0 5 9 stone', 'fill 0 5 12 0 5 14 stone', 'fill -1 5 18 1 5 22 stone'],
        start: 6, to: [0, 6, 21], halt: 3, over: true,
    },
    water: { build: ['fill -14 -3 5 14 -1 15 water', 'fill -15 0 4 -15 2 16 stone', 'fill 15 0 4 15 2 16 stone', 'fill -15 0 4 -1 2 4 stone', 'fill 1 0 4 15 2 4 stone'], to: [0, 0, 20], halt: 2 },
    // up a flight of stairs and down another. The head goes up for the first and down for the second once. A look at its
    // feet is over 60 degrees
    stairs: { build: [...[0, 1, 2, 3, 4].flatMap(i => [
        `fill -16 0 ${4 + i} 16 ${i} ${4 + i} stone`, `fill -16 ${i} ${4 + i} 16 ${i} ${4 + i} oak_stairs[facing=south,half=bottom]`,
        `fill -16 0 ${16 - i} 16 ${i} ${16 - i} stone`, `fill -16 ${i} ${16 - i} 16 ${i} ${16 - i} oak_stairs[facing=north,half=bottom]`]),
    'fill -16 0 9 16 4 11 stone'], to: [0, 0, 20], halt: 0.5, nods: 35, wide: 5 },
    // two wide with open sides, and not straight ahead
    stairs_open: { build: [...[0, 1, 2, 3, 4].flatMap(i => [`fill 4 0 ${4 + i} 5 ${i} ${4 + i} stone`, `fill 4 ${i} ${4 + i} 5 ${i} ${4 + i} oak_stairs[facing=south,half=bottom]`]),
        'fill 4 0 9 5 4 13 stone'], to: [4, 5, 12], halt: 0.5, nods: 35 },
    slab: { build: ['fill -6 0 -6 6 0 16 smooth_stone_slab'], start: 0.5, to: [0, 0, 14], halt: 1 },
    ladder: { build: ['fill -2 0 6 2 5 10 stone', 'fill 0 0 5 0 5 5 ladder[facing=north]'], to: [0, 6, 8], halt: 2 },
    door: { build: ['fill -20 0 7 20 3 7 stone', `setblock 0 0 7 ${oak(0, 7, 'lower')}`, `setblock 0 1 7 ${oak(0, 7, 'upper')}`], to: [0, 0, 12], halt: 1, wide: 3 },
    // houses often stand one block higher than the ground at their door
    door_up: { build: doorAt(1, false), to: [0, 1, 12], halt: 1.5, wide: 3 },
    // open already, so that it can come at a run
    door_up_open: { build: doorAt(1, true), to: [0, 1, 12], halt: 1.5, wide: 3 },
    // on a dirt path the feet are in the block of the path, and before most doors of a village there is one
    door_path: { build: [...doorAt(0, false), 'fill -1 -1 2 1 -1 6 dirt_path'], to: [0, 0, 12], halt: 1, wide: 3 },
    door_up_path: { build: [...doorAt(1, false), 'fill -1 -1 2 1 -1 6 dirt_path'], to: [0, 1, 12], halt: 1.5, wide: 3 },
    door_carpet: { build: [...doorAt(0, false), 'fill -1 0 8 1 0 9 white_carpet'], to: [0, 0, 12], halt: 1, wide: 3 },
    door_up_carpet: { build: [...doorAt(1, false), 'fill -1 1 8 1 1 9 white_carpet'], to: [0, 1, 12], halt: 1.5, wide: 3 },
    ore: { build: ['fill -6 0 9 6 3 9 stone', 'setblock 0 0 11 diamond_ore', 'setblock 1 0 11 diamond_ore', 'fill -2 0 10 3 0 10 stone', 'fill -2 0 11 -1 0 11 stone', 'fill 2 0 11 3 0 11 stone', 'fill -2 0 12 3 0 12 stone',
        'fill -2 1 10 3 1 12 stone'], to: [0, 0, 16], halt: 2, hidden: 'diamond_ore' },
    // one wide, with nothing beside them for 8 blocks down
    steps_over: { build: ['fill -3 7 -3 3 7 3 stone', ...[0, 1, 2, 3, 4, 5].map(i => `setblock 2 ${8 + i} ${4 + i} stone`), 'fill 1 13 10 3 13 14 stone'], start: 8, to: [2, 14, 13], halt: 1, over: true },
    // the same with a turn on the way
    corner: { build: ['fill -3 7 -3 3 7 3 stone', ...[0, 1, 2, 3].map(i => `setblock 2 ${8 + i} ${4 + i} stone`), 'setblock 2 11 8 stone', ...[0, 1, 2].map(i => `setblock ${1 - i} ${12 + i} 8 stone`), 'fill -4 14 7 -2 14 9 stone'],
        start: 8, to: [-3, 15, 8], halt: 1, over: true },
    // from a roof, where walking on over the ladder is a fall
    ladder_down: { build: ['fill -3 0 -3 3 5 3 stone', 'fill 0 0 4 0 5 4 ladder[facing=south]'], start: 6, to: [0, 0, 9], halt: 3 },
    // in the next ones it has to come out alive, whether it gets there or not. A place high over a deep lake
    lake: { build: ['fill -9 0 -4 9 12 24 stone', 'fill -8 1 4 8 12 23 water', 'fill -9 13 -4 9 16 -4 glass', 'fill -9 13 24 9 16 24 glass', 'fill -9 13 -4 -9 16 24 glass', 'fill 9 13 -4 9 16 24 glass'],
        start: 13, to: [0, 25, 12], alive: true, limit: 150 },
    // the water on the ground of that lake
    lake_floor: { build: ['fill -9 0 -4 9 12 24 stone', 'fill -8 1 4 8 12 23 water'], start: 13, to: [0, 1, 9], alive: true, limit: 60 },
    // a shaft down into flooded tunnels in the dark, which fork and end
    cave: { build: ['fill -9 0 -4 9 12 40 stone', 'fill -1 6 3 1 12 5 water', 'fill 0 6 6 0 7 14 water', 'fill -6 6 14 6 7 14 water', 'fill -6 6 14 -6 7 22 water', 'fill 6 3 14 6 7 14 water', 'fill 6 3 15 6 4 24 water',
        'fill -4 13 -4 4 16 -4 glass', 'fill -4 13 8 4 16 8 glass', 'fill -4 13 -4 -4 16 8 glass', 'fill 4 13 -4 4 16 8 glass'], start: 13, to: [0, 6, 36], alive: true, limit: 150 },
    // a wide low hall full of water, with one hole in its roof and a doorway two high to it
    hall: { build: ['fill -12 0 -4 12 12 32 stone', 'fill -1 6 3 1 12 5 water', 'fill 0 6 6 0 7 7 water', 'fill -11 6 8 11 7 30 water',
        'fill -4 13 -4 4 16 -4 glass', 'fill -4 13 8 4 16 8 glass', 'fill -4 13 -4 -4 16 8 glass', 'fill 4 13 -4 4 16 8 glass'], start: 13, to: [3, 6, 13], alive: true, past: 12, limit: 150 },
};

/** Replaces the coordinates of a command, which count from the origin and the ground. */
function placed(command, [ox, oz]) {
    let n = 0;
    return command.replace(/(?<= )-?\d+(?= |$)/g, value => Number(value) + [ox, G, oz][n++ % 3]);
}

let places = 0;

/** Builds a course on new ground and puts the player at its start, looking away. @returns the origin, where to go, and the height of the start. */
export async function build(course) {
    const origin = [300 + 150 * places++, 0];
    const start = G + (course.start ?? 0);
    await server('gamerule max_block_modifications 200000');
    await server(`tp @a ${origin[0] + 0.5} ${G + 12} ${origin[1] - 25.5} 180 0`); // looking away while it is built
    await server('effect give @a slow_falling 4 0 true');
    await sleep(1500);
    for (const command of course.build) await server(placed(command, origin));
    await sleep(300);
    await server(`tp @a ${origin[0] + 0.5} ${start} ${origin[1] + 0.5} 180 0`);
    await until('the player to stand', async () => Math.abs((await status()).y - start) < 0.01);
    await sleep(400);
    return { origin, start, to: [course.to[0] + origin[0], course.to[1] + G, course.to[2] + origin[1]] };
}

/** How it moved: seconds stood still between setting off and arriving, and how it turned. */
export function movement(states) {
    const at = states.map(({ message }) => message);
    const moved = at.slice(1).map((now, i) => Math.hypot(now.x - at[i].x, now.y - at[i].y, now.z - at[i].z) > 0.02);
    const from = moved.indexOf(true), to = moved.lastIndexOf(true);
    let halted = 0, longest = 0, now = 0;
    for (let i = from; i <= to; i++) {
        now = moved[i] ? 0 : now + 1;
        halted += moved[i] ? 0 : 1;
        longest = Math.max(longest, now);
    }
    const turns = at.slice(1).map((state, i) => state.yaw - at[i].yaw);
    // over a fifth of a second, since a slow frame shows as one jump in a single state
    const fastest = Math.max(0, ...at.slice(4).map((state, i) => Math.abs(state.yaw - at[i].yaw) * 5));
    // shaking: from turning one way to the other and back within a few states
    let shakes = 0;
    const ways = turns.map((turn, i) => ({ turn, i })).filter(({ turn }) => Math.abs(turn) > 0.7);
    for (let i = 2; i < ways.length; i++)
        if (ways[i].i - ways[i - 2].i <= 6 && Math.sign(ways[i].turn) !== Math.sign(ways[i - 1].turn) && Math.sign(ways[i - 1].turn) !== Math.sign(ways[i - 2].turn)) shakes++;
    return { seconds: at.length / 20, halted: halted / 20, longest: longest / 20, fastest, shakes, food: at.at(-1)?.food, health: at.at(-1)?.health };
}

/** Goes there with the tool of an outside agent, and waits for the end. */
export async function goThere(app, target, limit = 60, closeness = 1) {
    const from = relay.from_mod.length;
    const began = Date.now();
    let answer = await app.call('goTo', { target, closeness });
    while (answer.text.includes('STILL RUNNING') && Date.now() - began < limit * 1000) answer = await app.call('wait');
    return { answer, states: relay.from_mod.slice(from).filter(({ message }) => message.event === 'state' && message.bot), from };
}

export async function run() {
    const names = process.env.TRAVEL?.split(',') ?? Object.keys(COURSES);
    const repeat = Number(process.env.TRAVEL_REPEAT ?? 1);
    const app = await connectApp();
    const totals = [];
    for (const name of names) {
        section(`travel: ${name}`);
        const course = COURSES[name];
        let worked = 0;
        for (let i = 0; i < repeat; i++) {
            doing(`Course "${name.replaceAll('_', ' ')}"${repeat > 1 ? `, try ${i + 1} of ${repeat}` : ''}`);
            const { origin, start, to: [x, y, z] } = await build(course);
            const { answer, states, from } = await goThere(app, { block_loc: [x, y, z] }, course.limit);
            const now = await status();
            const how = movement(states);
            const there = Math.hypot(now.x - x - 0.5, now.z - z - 0.5) < 1.7 && Math.abs(now.y - y) < 1.1;
            const wet = !course.over || Math.min(...states.map(({ message }) => message.y)) > start - 1;
            const aside = Math.max(...states.map(({ message }) => Math.abs(message.x - origin[0] - 0.5)));
            const straight = !course.wide || aside <= course.wide;
            const nods = nod(states.slice(course.look ?? 0).map(({ message }) => message.pitch));
            const leaked = course.hidden && relay.from_mod.slice(from).some(({ text }) => text.includes(course.hidden));
            const air = Math.min(...states.map(({ message }) => message.air));
            const hurt = (states[0]?.message.health ?? 20) - Math.min(...states.map(({ message }) => message.health));
            const far = Math.max(...states.map(({ message }) => message.z)) - origin[1];
            const last = states.at(-1)?.message;
            const ashore = last && !last.in_water && last.on_ground;
            const ok = course.alive ? hurt === 0 && air > 0 && ashore && far >= (course.past ?? 0) && !answer.text.includes('STILL RUNNING') : there && answer.text.includes('DONE') && wet && straight && nods <= (course.nods ?? 90) && !leaked && hurt === 0 && how.longest <= course.halt && how.fastest < 450 && how.shakes < 4;
            if (ok) worked++;
            await driver('screenshot', { name: `travel-${name}.png` });
            // whether it did not see something, or saw it and did not use it
            const seen = ok ? undefined : relay.from_mod.slice(from).filter(({ message }) => message.event === 'seen').map(({ message }) => message);
            writeFileSync(path.join(game, `travel-${name}-${i + 1}.json`), JSON.stringify({ answer, states: states.map(({ message }) => message), seen }));
            check(`${name} ${i + 1}`, ok, `${there ? 'got there' : `at ${now.x.toFixed(1)} ${now.y.toFixed(1)} ${now.z.toFixed(1)}`} in ${how.seconds.toFixed(1)} s, halted ${how.halted.toFixed(1)} s, at once ${how.longest.toFixed(1)}, ` +
                `turned at most ${how.fastest.toFixed(0)}/s, ${how.shakes} shakes, nodded ${nods.toFixed(0)}${course.alive ? `, least air ${air} of 300, ${ashore ? 'on land' : 'IN WATER'}, went ${far.toFixed(0)} south` : ''}${course.alive || hurt ? `, lost ${hurt} health` : ''}${wet ? '' : ', fell in'}${straight ? '' : `, went ${aside.toFixed(0)} blocks round`}${leaked ? ', LEAKED' : ''}, ${now.fps} fps${there ? '' : `: ${first(answer.text)} ${answer.text.split('\n').slice(1).join(' ').slice(0, 300)}`}`);
        }
        totals.push(`${name} ${worked}/${repeat}`);
    }
    console.log(`\n      ${totals.join(', ')}`);
    await app.call('stop');
}
