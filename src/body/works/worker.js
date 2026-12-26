// The thread that thinks about digging on the way. The calm walk goes on meanwhile and does not wait for it: its own thread
// (calm/thinker.js) needs most of each tick already.
//
// It gets begin {id, box: {low, size, cells, stuff}, goal, table}, seen {types, cells} as the memory learns, ask {id, question, at, struck,
// keep} and end. It answers {id, question, ms, open, plan}, and after a plan with jobs {id, question, round}: the ticks for walking round, null if no way is known.

import { performance } from 'node:perf_hooks';
import { setImmediate } from 'node:timers';
import { parentPort, receiveMessageOnPort } from 'node:worker_threads';
import { GROUND } from '../calm/ground_way.js';
import { kindOf } from '../calm/kinds.js';
import { check } from './check.js';
import { stuffOf } from './may_dig.js';
import { WorksWay, keyOf, knownBlocks } from './search.js';

const MOST = 40000; // floors to go over. A number and not a time, so that a busy machine finds the same
const TRIES = 3; // plans, if the check strikes out jobs
const CAME = 8; // blocks from a place at which it has seen what was to see there
const SAME = 24; // blocks along one and the same cliff

let now = null; // {id, low, blocks, way, goal, look}
const queue = [];
let waiting = false;

const inBox = (at) => ({ ...at, x: at.x - now.low.x, y: at.y - now.low.y, z: at.z - now.low.z });
const moved = ([x, y, z], way) => [x + now.low.x * way, y + now.low.y * way, z + now.low.z * way];
const inWorld = (cell) => moved(cell, 1);

function begin({ id, box: { low, size, cells, stuff }, goal, table }) {
    now = { id, low, look: null };
    now.goal = inBox(goal);
    now.blocks = knownBlocks(size, cells, stuff);
    now.way = new WorksWay(now.blocks, now.goal, { ...GROUND, table, idle: true });
}

function seen({ types, cells }) {
    const { low, blocks, way } = now, kinds = types.map(kindOf), stuffs = types.map(stuffOf);
    for (let i = 0; i < cells.length; i += 4) {
        const [x, y, z] = [cells[i + 1] - low.x, cells[i + 2] - low.y, cells[i + 3] - low.z], type = cells[i];
        if (x < 0 || y < 0 || z < 0 || x >= blocks.width || y >= blocks.height || z >= blocks.length) continue;
        const at = (y * blocks.length + z) * blocks.width + x;
        if (blocks.cells[at] === kinds[type] && blocks.stuff[at] === stuffs[type]) continue;
        blocks.cells[at] = kinds[type];
        blocks.stuff[at] = stuffs[type];
        way.changed(x, z);
    }
}

/** It went to see the end of something, came there, and has to look further on: that gets dearer each time. */
function lookedInVain(at, look) {
    const { way: { settings: { looked } }, look: before } = now, off = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    if (before && look && off(at, before) > CAME) return; // still on its way there
    if (before && look && off(look, before) > 1 && off(look, before) < SAME) {
        const same = looked.find(one => off(one, before) < SAME);
        if (same) Object.assign(same, { x: look.x, z: look.z, times: same.times + 1 });
        else looked.push({ x: look.x, z: look.z, times: 1 });
    }
    now.look = look;
}

function ask({ question, at, struck = [], keep = null }) {
    const began = performance.now(), { way, goal, id, blocks } = now, here = inBox(at);
    const key = ({ stand, exit }) => keyOf({ stand: moved(stand, -1), exit: moved(exit, -1) });
    Object.assign(way.settings, { struck: new Set(struck.map(key)), keep: keep && key(keep) });
    way.freshen();
    // where nothing that was seen is in the way to the goal, there is nothing to win. In all other cases one search weighs each job against
    // the way on foot. To work out that one first took longer than the search itself, just where the way round is long
    const floor = way.standsOn(here), open = !!floor && way.straight(here, floor) < 0;
    let plan = null;
    for (let i = 0; open && i < TRIES; i++) {
        plan = way.again(here, true, MOST) ? way.best(here) : null;
        const wrong = plan && check(blocks.stuffAt, plan.jobs, { planned: true });
        if (!wrong) break;
        way.settings.struck.add(keyOf(plan.jobs[wrong.job]));
        plan = null;
    }
    if (plan) lookedInVain(here, plan.jobs.length ? null : plan.look);
    const jobs = plan?.jobs.map(job => ({ ...job, stand: inWorld(job.stand), exit: inWorld(job.exit), cells: job.cells.map(inWorld) }));
    parentPort.postMessage({ id, question, ms: performance.now() - began, open, plan: plan && { ticks: plan.ticks, jobs, looks: !!plan.look } });
    if (!jobs?.length) return;
    const foot = way.again(here, false, MOST) ? way.best(here) : null;
    parentPort.postMessage({ id, question, round: foot && foot.ticks });
}

function work() {
    waiting = false;
    for (let more; (more = receiveMessageOnPort(parentPort));) queue.push(more.message);
    while (queue.length) {
        const message = queue.shift();
        if (message.what === 'begin') begin(message);
        else if (!now) continue;
        else if (message.what === 'end') now = null;
        else if (message.what === 'seen') seen(message);
        // only the newest question is worth an answer
        else if (message.what === 'ask' && !queue.some(({ what }) => what === 'ask' || what === 'begin' || what === 'end')) ask(message);
    }
}

parentPort.on('message', message => {
    queue.push(message);
    if (waiting) return;
    waiting = true;
    setImmediate(work);
});
