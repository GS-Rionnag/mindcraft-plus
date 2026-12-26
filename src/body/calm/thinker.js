// The thread that plans the calm walk (calm_walk.js). A tick of planning can take longer than a tick of the game, so nothing
// else may wait for it: it says what the hands do in the next ticks too, and the mod goes on with that when the next answer
// is late.

import { performance } from 'node:perf_hooks';
import { setImmediate } from 'node:timers';
import { parentPort, receiveMessageOnPort } from 'node:worker_threads';
import { CalmPlanner } from './calm_planner.js';
import { Unsteady, UnsteadyMouse } from './hands.js';
import { GENTLE, PERSON } from './limits.js';
import { random } from './luck.js';
import { Scout } from './scout.js';
import { Blocks, FULL, Player, UNKNOWN } from './physics.js';

const THINK_MS = 36; // of a tick, for trying plans. What comes before and after takes some milliseconds more
const TAIL = 7; // ticks said ahead. After them it lets go of everything
const STILL = { keys: 0, mouse: 0, down: 0 };

let scout = null; // while the walker has the body
let mind = null, walk = 0, low, next_tick, last, coming, times, plays, late_ticks;
const queue = [];
let waiting = false;

const pull = () => { for (let more; (more = receiveMessageOnPort(parentPort));) queue.push(more.message); };
const isState = ({ what }) => what === 'state';

function boxOf({ cells, size }) {
    const blocks = new Blocks(size.width, size.height, size.length);
    blocks.cells = cells;
    blocks.icy = true;
    blocks.outside = UNKNOWN;
    return blocks;
}

const inBox = (at) => ({ ...at, x: at.x - low.x, y: at.y - low.y, z: at.z - low.z });

function begin({ box, start, goal, seed, id, how, going }) {
    ({ low } = box);
    scout = null;
    [walk, next_tick, last, coming, times, plays, late_ticks] = [id, null, null, [], [], [], 0];
    const hands = { later: PERSON.later, unsteady: new Unsteady(random(seed)), mouse: new UnsteadyMouse(random(seed + 1)) };
    mind = new CalmPlanner(boxOf(box), { start: inBox(start), goal: inBox(goal) }, { seed, view: GENTLE, ...how, ...hands });
    if (box.cells.some(kind => kind !== UNKNOWN)) mind.first = 0; // the first look was before
    if (going) mind.waits = false;
}

function move({ box, goal }) {
    if (!box) return mind.move(mind.blocks, inBox(goal));
    const blocks = boxOf(box), by = { x: box.low.x - low.x, y: box.low.y - low.y, z: box.low.z - low.z };
    ({ low } = box);
    // what was seen just now is in it already, and it is too early to know that
    for (const { cells } of coming) for (let i = 0; i < cells.length; i += 4) {
        const [x, y, z] = [cells[i + 1] - low.x, cells[i + 2] - low.y, cells[i + 3] - low.z];
        if (x >= 0 && y >= 0 && z >= 0 && x < blocks.width && y < blocks.height && z < blocks.length) blocks.set(x, y, z, UNKNOWN);
    }
    mind.move(blocks, inBox(goal), by);
}

/** One state of the player. Only the newest is worth thinking about: for those before it the hands did what they were told. */
function step({ state }, newest) {
    const t = mind.did.length, here = inBox(state);
    // states can get lost on the way, and the ticks went by all the same
    for (let lost = next_tick === null ? 0 : state.tick - next_tick, i = 1; i <= lost && mind.next; i++) {
        const part = i / (lost + 1), between = (name) => last[name] + (here[name] - last[name]) * part;
        mind.skip(mind.did.length, { x: between('x'), y: between('y'), z: between('z'), yaw: between('yaw'), pitch: between('pitch') });
    }
    next_tick = state.tick + 1;
    last = here;
    // a view of 350 degrees and one of -10 are the same, but not for who counts on
    here.yaw = mind.wrist.yaw + ((here.yaw - mind.wrist.yaw + 180) % 360 + 360) % 360 - 180;
    while (coming.length && coming[0].at <= t - mind.delay) mind.learn(coming[0].types, coming.shift().cells, low);
    if (!newest && mind.next) return mind.skip(mind.did.length, here);
    mind.wary = state.wary;
    const began = performance.now();
    let late = false;
    mind.until = began + THINK_MS;
    const now = { ...mind.act(mind.did.length, here, () => {
        pull();
        return late = queue.some(isState);
    }) };
    times.push(performance.now() - began);
    mind.diary?.push([state.tick, late, mind.said()]);
    plays.push(mind.work);
    if (late) return late_ticks++;
    const floor = mind.way.floorUnder(mind.now);
    parentPort.postMessage({ id: walk, from: next_tick, steps: [now, ...mind.ahead(TAIL), STILL], left: floor ? mind.way.left(mind.now) : null, walks: mind.walks() });
}

function work() {
    waiting = false;
    for (pull(); queue.length; pull()) {
        const message = queue.shift();
        if (message.what === 'begin') begin(message);
        else if (message.what === 'scout') {
            const { box, goal } = message;
            scout = { id: message.id, low: box.low, eyes: new Scout(boxOf(box), { ...goal, x: goal.x - box.low.x, y: goal.y - box.low.y, z: goal.z - box.low.z }) };
        } else if (message.what === 'scout_ends') scout = null;
        else if (scout && message.what === 'seen') scout.eyes.learn(message.types, message.cells, scout.low);
        else if (scout && isState(message)) {
            const { state } = message, { x, y, z } = scout.low;
            parentPort.postMessage({ scout: scout.id, tick: state.tick, ready: scout.eyes.after({ ...state, x: state.x - x, y: state.y - y, z: state.z - z }) });
        } else if (message.what === 'end') {
            for (const list of [times, plays]) list.sort((a, b) => a - b);
            parentPort.postMessage({ id: walk, ended: { ticks: mind.did.length, late: late_ticks, astray: mind.astray, middle: times[times.length >> 1] ?? 0, worst: times.at(-1) ?? 0, plays: plays[plays.length >> 1] ?? 0, habits: mind.style?.log, diary: mind.diary } });
            mind = null;
        } else if (!mind) continue;
        else if (message.what === 'move') move(message);
        else if (message.what === 'seen') coming.push({ at: mind.did.length, ...message });
        else step(message, !queue.some(isState));
    }
}

/** The first plans of a new thread take five times as long as later ones, so it makes some for nobody. */
function warmUp() {
    const blocks = new Blocks(24, 12, 40), start = { x: 12, y: 4, z: 3, yaw: 40 };
    blocks.fill(0, 0, 0, 23, 3, 39, FULL);
    for (let i = 0; i < 12; i++) blocks.fill(i * 7 % 20, 4, 6 + i * 2, i * 7 % 20 + 3, 4 + i % 2, 6 + i * 2, FULL);
    const chance = random(1), planner = new CalmPlanner(blocks, { start, goal: { x: 12.5, y: 4, z: 36.5 } }, { view: GENTLE, later: 1, unsteady: new Unsteady(chance), mouse: new UnsteadyMouse(chance) });
    const me = new Player(blocks, start);
    for (let t = 0; t < 60; t++) {
        const { keys, mouse } = planner.act(t, { x: me.x, y: me.y, z: me.z, yaw: me.yaw, pitch: 0 });
        me.tick(keys, mouse * GENTLE.degrees_per_step);
        planner.ahead(TAIL);
    }
}

warmUp();
parentPort.on('message', message => {
    queue.push(message);
    if (waiting) return;
    waiting = true;
    setImmediate(work);
});
