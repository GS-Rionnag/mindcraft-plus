import { find, flatDistance, settle, yawTo } from './look.js';
import { SeenBlocks, stripPositions, walkProblem } from './ground.js';

const LOOK_AHEAD = 7; // blocks of ground looked at while walking
const CLEAR_WALKING = 2.5; // how much of it must be known to be safe
const CLEAR_SPRINTING = 4;
const SPRINT_FROM = 8; // blocks left to go
const PITCH_WALKING = 15;
const PITCH_AT_FEET = 48;
const LOOK_EVERY = 3; // states
const STUCK_AFTER = 30; // states without getting nearer

/** Task: walk in a straight line to something in sight. Params: target, closeness, range. */
export async function goTo(ctx, { target, closeness = 3, range = 64 }) {
    const found = await find(ctx, target, range);
    if (!found) return;
    if (!found.seen) {
        ctx.fail(`You cannot see (${found.block.join(', ')}) from here, so you cannot walk there. You can only walk to places in sight for now.`);
        return;
    }
    const problem = await travelTo(ctx, found, Math.max(closeness, 0.5));
    await ctx.body.hold([]);
    let state = await ctx.nextState();
    for (let i = 0; i < 10; i++) { // comes to a stand
        const next = await ctx.nextState();
        const moved = flatDistance(state, next);
        state = next;
        if (moved < 0.01) break;
    }
    const left = flatDistance(found.point, state).toFixed(1);
    const here = `(${[state.x, state.y, state.z].map(n => n.toFixed(1)).join(', ')})`;
    if (problem) ctx.fail(`You stopped at ${here}, ${left} blocks from ${found.name}: ${problem}. You can only walk straight over open, level ground for now.`);
    else ctx.log(`You walked to ${found.name} and are at ${here}, ${left} blocks from it.`);
}

/**
 * Gets near a target, as find gives it.
 * @returns {Promise<string | null>} why it ended early, or null when it got there.
 */
export async function travelTo(ctx, found, near) {
    const { body } = ctx;
    const to = found.point;
    const seen = new SeenBlocks();
    let state = await ctx.nextState();
    if (flatDistance(to, state) <= near) return null;

    const look = async () => {
        const left = flatDistance(to, state);
        const direction = { x: (to.x - state.x) / left, z: (to.z - state.z) / left };
        seen.add(await body.blocksAt(stripPositions(state, direction, Math.min(left, LOOK_AHEAD))));
        ctx.check();
    };
    // the ground at one's feet is out of view when looking ahead, so look down at it before setting off
    const lookDown = async () => {
        await body.aimAlong(yawTo(state, to), PITCH_AT_FEET);
        await settle(ctx);
        state = await ctx.nextState();
        await look();
        await body.aimAlong(yawTo(state, to), PITCH_WALKING);
        await settle(ctx);
        state = await ctx.nextState();
        await look();
    };
    await lookDown();

    let held = '';
    let aimed_yaw = yawTo(state, to);
    let best = Infinity;
    let since_best = 0;
    let looked_down_at = state;
    for (let i = 0; ; i++) {
        state = await ctx.nextState();
        const left = flatDistance(to, state);
        if (left <= near) return null;
        if (left < best - 0.2) {
            best = left;
            since_best = 0;
        } else if (++since_best > STUCK_AFTER) {
            return 'something holds you back';
        }
        if (i % LOOK_EVERY === 0) await look();

        let sprint = left - near > SPRINT_FROM && state.food > 6;
        if (state.on_ground) { // in the air over a small drop there is nothing to decide
            const direction = { x: (to.x - state.x) / left, z: (to.z - state.z) / left };
            const check = (clear) => walkProblem(seen, state, direction, Math.min(left - near + 0.25, clear));
            if (sprint && check(CLEAR_SPRINTING)) sprint = false; // something is coming up: nearer it at a walk
            const problem = check(CLEAR_WALKING);
            if (problem) {
                await body.hold([]);
                held = '';
                const [x, , z] = problem.at;
                // right in front of the thing itself: this is as near as one gets
                if (found.block && x === found.block[0] && z === found.block[2] && left < 1.6) return null;
                if (!problem.unseen || flatDistance(looked_down_at, state) < 0.5 && i > 0) return problem.problem;
                looked_down_at = state;
                await lookDown();
                since_best = 0;
                continue;
            }
        }
        const yaw = yawTo(state, to);
        if (left > 1 && Math.abs(yaw - aimed_yaw) > 1.5) {
            aimed_yaw = yaw;
            await body.aimAlong(yaw, PITCH_WALKING);
        }
        const keys = sprint ? ['forward', 'sprint'] : ['forward'];
        if (keys.join() !== held) {
            await body.hold(keys);
            held = keys.join();
        }
    }
}
