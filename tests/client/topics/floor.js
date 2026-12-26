import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { check, section, sleep, until } from '../lib/checks.js';
import { server, status } from '../lib/game.js';
import { connectApp, first } from '../lib/outside.js';
import { game } from '../lib/places.js';
import { relay } from '../lib/relay.js';
import { doing } from '../lib/wall.js';
import { build, goThere, movement } from './travel.js';

export const about = 'The bot was away for a while. Before it jumps or drops onto a floor it glances at it, since that may be gone by now. A floor it saw a moment ago needs no glance';

// The bot sees each floor from above, goes to the Nether, and then the floor is taken away or stays. What it remembers is the old floor.

export const order = 61;

const TOP = 14; // the height of the platform it starts on, with nothing beside it
const RUN = 14; // blocks to the edge, so that the first look round is over
const FIRST = 45; // states of that look

/** A platform, and floors behind it that each lie so much lower, so far away, and so long. */
function course(drop, gap, treads) {
    const floors = [];
    for (let i = 0, z = RUN + gap; i < treads.length; z += treads[i++] + gap) floors.push({ top: TOP - drop * (i + 1), from: z, to: z + treads[i] - 1 });
    const last = floors.at(-1);
    return {
        floors, start: TOP, to: [0, last.top, last.to - 1],
        build: [`fill -1 ${TOP - 1} -3 1 ${TOP - 1} ${RUN - 1} stone`, ...floors.map(({ top, from, to }) => `fill -1 ${top - 1} ${from} 1 ${top - 1} ${to} stone`)],
    };
}

// a short floor under a drop shows only from the edge
const places = (long) => ({ 'down 2': course(2, 0, [long]), 'down 3': course(3, 0, [long]), 'over a gap of 2': course(0, 2, [long]) });
const PLACES = places(14);
const FLIGHT = course(2, 0, [3, 3, 3, 3, 14]);

/** How often the view goes 8 degrees or more one way and back within 3 seconds. */
function nods(pitches) {
    let count = 0, from = 0;
    for (let i = 0; i < pitches.length; i++) {
        const [now, ...before] = pitches.slice(Math.max(from, i - 60), i + 1).reverse();
        if (!before.some((there, at) => [1, -1].some(way => (there - now) * way >= 8 && before.slice(at + 1).some(start => (there - start) * way >= 8)))) continue;
        count++;
        from = i;
    }
    return count;
}

/** Whatever it saw before it was in another world counts as old. */
async function away() {
    const inside = (name) => until(`the player to be in ${name}`, () => relay.from_mod.findLast(({ message }) => message.event === 'state')?.message.dimension.endsWith(name), 30);
    await server('execute in minecraft:the_nether run tp @a 0.5 128 0.5 180 0'); // on its roof
    await inside('the_nether');
    return async (at) => {
        await server(`execute in minecraft:overworld run tp @a ${at}`);
        await inside('overworld');
    };
}

async function walk(app, name, course, change, just_seen = false) {
    doing(name);
    const { origin: [ox, oz], start, to } = await build(course);
    const ground = start - TOP;
    const fill = ({ top, from }, long, block, up = 0) => server(`fill ${ox - 1} ${ground + top - 1 + up} ${oz + from} ${ox + 1} ${ground + top - 1 + up} ${oz + from + long - 1} ${block}`);
    if (change === 'snow') for (const floor of course.floors) await fill(floor, floor.to - floor.from + 1, 'snow', 1);
    // it sees every floor from above
    await server('effect give @a slow_falling 60 0 true');
    for (const { top, from, to } of [...course.floors].reverse()) for (let z = to; z >= from; z -= 5) {
        await server(`tp @a ${ox + 0.5} ${ground + top + 3} ${oz + z + 0.5} 180 60`);
        await sleep(1000);
    }
    const back = just_seen ? null : await away();
    const at_start = `${ox + 0.5} ${start} ${oz + 0.5} 180 0`;
    await (back ? back(at_start) : server(`tp @a ${at_start}`));
    await server('effect clear @a');
    await sleep(2000); // the land there has to be loaded again, or nothing can be changed
    if (change && change !== 'snow') await fill(course.floors[0], course.floors[0].to - course.floors[0].from + 1, change);
    await sleep(500);
    const { answer, states } = await goThere(app, { block_loc: to }, 30);
    const at = states.map(({ message }) => message), now = await status();
    writeFileSync(path.join(game, `floor-${name.replace(/\W+/g, '-')}.json`), JSON.stringify({ answer, states: at }));
    await app.call('stop');
    const pitches = at.slice(FIRST).map(({ pitch }) => pitch);
    const turned = (above) => pitches.filter((pitch, i) => i && pitch > above && pitches[i - 1] <= above).length;
    return {
        there: Math.hypot(now.x - to[0] - 0.5, now.z - to[2] - 0.5) < 1.7 && Math.abs(now.y - to[1]) < 0.3, low: Math.min(...at.map(({ y }) => y)) - ground,
        health: Math.min(...at.map(({ health }) => health)), nods: nods(pitches), looks: turned(36), low_for: pitches.filter(pitch => pitch > 36).length / 20, lowest: Math.max(...pitches),
        halt: movement(states).longest, seconds: at.length / 20, text: first(answer.text),
    };
}

export async function run() {
    const app = await connectApp();
    section('floor: gone since it was seen');
    for (const [name, place] of Object.entries(places(3))) for (const block of ['air', 'lava']) {
        const { there, low, health, lowest, text } = await walk(app, `${name}, ${block === 'air' ? 'where the floor is gone' : 'where the floor is lava by now'}`, place, block);
        check(`${name}, ${block}: it stays up`, !there && low > TOP - 0.7 && health === 20, `${there ? 'the floor was not changed, ' : ''}at ${low.toFixed(1)} at the lowest, health ${health}, looked ${lowest.toFixed(0)} degrees down: ${text}`);
    }
    section('floor: still there');
    for (const [name, place, change] of [...Object.entries(PLACES), ['down 3 into snow', PLACES['down 3'], 'snow'], ['four drops of 2 and a last one', FLIGHT]]) {
        const { there, health, nods, looks, low_for, lowest, halt, seconds, text } = await walk(app, name, place, change);
        check(`${name}: a short look at most, and no nod`, there && health === 20 && looks <= place.floors.length && low_for <= 0.8 * looks && !nods && halt <= 0.5,
            `${there ? 'got there' : `did not get there: ${text}`} in ${seconds.toFixed(1)} s, ${looks} looks, the horizon out of the picture for ${low_for.toFixed(2)} s, ${nods} nods, ${lowest.toFixed(0)} degrees down, halted ${halt.toFixed(2)} s, health ${health}`);
    }
    const { there, looks, lowest, text } = await walk(app, 'down 3, seen a moment ago', PLACES['down 3'], undefined, true);
    check('down 3, seen a moment ago: no look', there && !looks && lowest < 25, `${there ? 'got there' : `did not get there: ${text}`}, ${lowest.toFixed(0)} degrees down`);
}
