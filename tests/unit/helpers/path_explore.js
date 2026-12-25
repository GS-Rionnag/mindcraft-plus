import { checkMoves, restingHeight } from './path_check.js';
import { planAll } from './path_plan.js';

const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const RANGE = 14;
const HALF_VIEW = Math.cos(50 * Math.PI / 180);

/**
 * Goes to a goal in a world it learns by looking, as a body in sight mode would: it knows only blocks that were in front
 * of it with nothing solid between.
 */
export function explore({ world, from, goal }, { most = 200 } = {}) {
    const memory = new Map();
    const known = { get: (x, y, z) => memory.get(`${x},${y},${z}`), at: (x, y, z) => memory.has(`${x},${y},${z}`) ? world.at(x, y, z) : undefined, boxes: (x, y, z) => world.boxes(x, y, z) };

    const reaches = (eye, point, [x, y, z]) => {
        const way = point.map((n, i) => n - eye[i]);
        const away = Math.hypot(...way);
        for (let d = 0.05; d < away; d += 0.05) {
            const at = eye.map((n, i) => Math.floor(n + way[i] / away * d));
            if (at[0] === x && at[1] === y && at[2] === z) return true;
            if (world.isFull(...at)) return false;
        }
        return true;
    };

    const look = (here, to) => {
        const eye = [here.x, here.y + 1.62, here.z];
        const ahead = [to.x - eye[0], to.y - eye[1], to.z - eye[2]];
        const length = Math.hypot(...ahead) || 1;
        let learned = 0;
        const [ex, ey, ez] = eye.map(Math.floor);
        for (let x = ex - RANGE; x <= ex + RANGE; x++) for (let y = ey - 6; y <= ey + 6; y++) for (let z = ez - RANGE; z <= ez + RANGE; z++) {
            const key = `${x},${y},${z}`;
            if (memory.has(key) || !world.at(x, y, z)) continue;
            const way = [x + 0.5 - eye[0], y + 0.5 - eye[1], z + 0.5 - eye[2]];
            const away = Math.hypot(...way);
            if ((way[0] * ahead[0] + way[1] * ahead[1] + way[2] * ahead[2]) / away / length < HALF_VIEW) continue;
            // as the mod does: seen when the eye reaches the middle of a side that faces it, or of a block that is air
            const points = world.isFull(x, y, z) ? SIDES.filter((side) => side.some((n, i) => n * (eye[i] - [x, y, z][i] - 0.5) > 0.5)) : [[0, 0, 0]];
            const clear = points.some(side => reaches(eye, [x + 0.5 + side[0] * 0.49, y + 0.5 + side[1] * 0.49, z + 0.5 + side[2] * 0.49], [x, y, z]));
            if (clear) {
                memory.set(key, world.get(x, y, z));
                learned++;
            }
        }
        return learned;
    };

    let here = from;
    look(here, { ...goal, y: goal.y + 1 });
    let ignore = [], learned = false;
    let previous, calls = 0, steps = 0, turns = 0, furthest = { [-1]: from.x, 1: from.x }, heading = 0;
    for (let plans = 1; plans <= most; plans++) {
        const plan = planAll(known, here, goal, { previous, ignore });
        calls += plan.calls;
        checkMoves(known, here, plan.moves);
        for (const { type, to: [x, y, z] } of plan.moves) {
            if (type !== 'door') continue;
            for (const at of [y, y + 1]) if ('facing' in (world.at(x, at, z) ?? {})) {
                world.at(x, at, z).open = true;
                memory.set(`${x},${at},${z}`, world.get(x, at, z));
            }
        }
        if (plan.moves.length) {
            const [x, y, z] = plan.moves.at(-1).to;
            // turned back: went more than 3 east after going west, or the other way
            for (const way of [-1, 1]) {
                furthest[way] = way * (x + 0.5) > way * furthest[way] ? x + 0.5 : furthest[way];
                if (heading !== way && way * (x + 0.5 - furthest[-way]) > 3) {
                    if (heading) turns++;
                    heading = way;
                    furthest[way] = furthest[-way] = x + 0.5;
                }
            }
            here = { x: x + 0.5, y: restingHeight(world, [x, y, z]) ?? y, z: z + 0.5 };
            steps += plan.moves.length;
        }
        if (plan.status === 'none' && learned) {
            // what could not be seen from one place may be seen from where it has been since
            ignore = [];
            learned = false;
            continue;
        }
        if (plan.status !== 'partial') return { status: plan.status, plans, steps, turns, calls, here };
        // from the edge of the block, when the middle shows nothing
        const lean = 0.35 / Math.max(1, Math.hypot(plan.look.x - here.x, plan.look.z - here.z));
        const edge = { x: here.x + (plan.look.x - here.x) * lean, y: here.y, z: here.z + (plan.look.z - here.z) * lean };
        if (look(here, plan.look) || look(edge, plan.look)) learned = true;
        else ignore.push(plan.look);
        previous = plan.look;
    }
    return { status: 'endless', plans: most, steps, turns, calls, here };
}
