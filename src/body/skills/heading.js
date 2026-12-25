import { flatDistance } from './look.js';
import { lineOver } from './ground.js';

// Which way to run. A person does not head for each block of a way in turn, but picks a direction in which it goes on for
// long, and keeps that until there is a reason to turn. Being a little beside the planned way is fine.

export const AT_ONCE = 4.5; // blocks a new heading has to be good for
export const LEAST = 2; // nearer than this to what needs care it goes straight to that
const REACHES = [14, 10, 7, AT_ONCE]; // and how far one is looked for, the furthest first
const KEEP = 3; // blocks one it has must go on for: about half a second at a sprint
const FAN = 60, EACH = 4; // degrees to both sides, and between two that are tried
const SPARE = 0.15; // room kept from corners
const SEEN = 2; // blocks of ground it has to know ahead where the known way ends
const LOSS = 0.04; // of its length, that a heading may be longer than the way
const SLACK = 0.1, SLACK_KEPT = 0.1; // and blocks on top of that, for a new one and for one it has
const ASTRAY = 25; // degrees off the way, up to which it can run on for a while though that is a detour
const ASIDE = [0.3, 0.6, 0.9, 1.2, 1.5]; // blocks to the side of what is in the way, which the feet do without a turn
const ASIDE_SLACK = 0.6;
const PASSED = 4; // blocks it must go on for after that
const PER_DEGREE = 0.02; // blocks of reach that a degree less to turn is worth

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;
const between = (a, b) => Math.abs(wrap(a - b));
const along = ({ x, z }, yaw, length) => ({ x: x - Math.sin(yaw * Math.PI / 180) * length, z: z + Math.cos(yaw * Math.PI / 180) * length });

/** How far it still is from a point, over the first places from an index on that can be got to straight on. */
function wayLeft({ world, places, lengths, index }, from) {
    const near = places.slice(index, index + 14).map((place, i) => ({ place, length: flatDistance(from, place) + lengths[index + i] }));
    near.sort((a, b) => a.length - b.length);
    const best = near.find(({ place }) => {
        const line = lineOver(world, from, place, 0.08);
        return !line.problem && Math.abs(line.floor - place.y) < 0.95;
    });
    return best?.length ?? Infinity;
}

/** What running along a direction leads to, {to, line, loss}, loss being how much longer that is. Null when it cannot. */
function runAlong(way, yaw, length) {
    const { world, from, beyond } = way;
    let to = along(from, yaw, length);
    let line = lineOver(world, from, to, SPARE);
    if (beyond && line.unseen && line.length >= SEEN) { // it will see more on the way there
        length = line.length;
        to = along(from, yaw, length);
        line = lineOver(world, from, to, SPARE);
    }
    if (line.problem) return null;
    for (let d = 1; d <= length; d++) if (!way.safe({ ...along(from, yaw, d), y: Math.max(from.y, line.floor) })) return null;
    const left = beyond ? flatDistance(to, beyond) : wayLeft(way, { ...to, y: line.floor });
    return { to, line, length, loss: length + left - way.left };
}

const isGood = (run, slack) => run && run.loss <= slack + LOSS * run.length;

/** A few steps to the side after which it can go on in the same direction: {to, line, loss}, or null. */
function stepAside(way, yaw) {
    const { world, from } = way;
    for (const far of ASIDE) for (const side of [90, -90]) {
        const to = along(along(from, yaw, far), yaw + side, far);
        const line = lineOver(world, from, to, 0.08);
        if (line.problem || !way.safe({ ...to, y: Math.max(from.y, line.floor) })) continue;
        const walked = far * Math.SQRT2;
        const run = runAlong({ ...way, from: { ...to, y: line.floor }, left: way.left - walked }, yaw, PASSED);
        if (isGood(run, ASIDE_SLACK)) return { to, line, loss: run.loss };
    }
    return null;
}

/**
 * The direction it looks in, while that is good, or else the one that is good for longest.
 * @param {object} way
 * @param {{get}} way.world - as WorldMemory.
 * @param {{x, y, z}} way.from - where the feet are.
 * @param {{x, y, z}[]} way.places - to go to on foot, and lengths, how far it is from each of them to the last.
 * @param {number} way.index - of the one to go to now.
 * @param {{x, z}} [way.beyond] - a point to head for past the end of a way that ends soon, at what was not seen.
 * @param {number} way.left - how far it is from here to the last place, or to beyond.
 * @param {function({x, y, z}): boolean} way.safe - whether a step beside a point is no fall that hurts.
 * @param {number} now - the direction it looks in, and towards, where the way begins.
 * @param {boolean} patient - whether it may go on as it is for now though that is a detour.
 * @returns {{yaw, to, line, doubt?: boolean} | null} null when it has to go from place to place. doubt means that it is one.
 */
export function chooseHeading(way, now, towards, patient) {
    const least = Math.min(KEEP, way.left);
    // what looks like a detour at first may be none further on
    for (const reach of [least, 7, 14]) {
        const run = reach <= way.left ? runAlong(way, now, reach) : null;
        if (isGood(run, SLACK_KEPT)) return { yaw: now, ...run };
    }
    if (patient && between(towards, now) < ASTRAY) {
        const run = runAlong(way, now, least);
        if (run) return { yaw: now, ...run, doubt: true };
    }
    if (way.left > PASSED + 2) {
        const run = stepAside(way, now);
        if (run) return { yaw: now, ...run, aside: true };
    }
    let best = null;
    for (let off = -FAN; off <= FAN; off += EACH) {
        const yaw = wrap(towards + off);
        const turn = between(yaw, now) * PER_DEGREE;
        for (const reach of REACHES) {
            if (reach > way.left) continue;
            if (best && reach - turn <= best.score) break;
            const run = runAlong(way, yaw, reach);
            if (!isGood(run, SLACK)) continue;
            const score = reach - 2 * Math.max(0, run.loss) - turn;
            if (!best || score > best.score) best = { yaw, score, ...run };
            break;
        }
    }
    return best;
}
