// The walker with one thing more: it jumps while it sprints, where the way straight on is clear. Not part of the bot. It is
// here to see how much of the planner's gain that alone gives.

import { lineOver } from '../../src/body/skills/ground.js';

export const HOP = {
    clear: 4.3, // blocks straight ahead that have to be clear. A jump at a sprint is about 4 long
    above: 1.3, // blocks over the head that have to be free, which is as high as one jumps
    turn: 8, // degrees between the view and the way it moves, at most
};
const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** Whether everything on the way of a jump was seen, and nothing is in its way: level ground or one step down. */
export function clearAhead(memory, { x, y, z, yaw }, { clear, above } = HOP) {
    const along = { x: -Math.sin(yaw * Math.PI / 180), z: Math.cos(yaw * Math.PI / 180) };
    const line = lineOver(memory, { x, y, z }, { x: x + along.x * clear, z: z + along.z * clear });
    if (line.problem || line.rises.length || line.floor > y + 0.1) return false;
    for (let d = 0; d <= clear; d += 0.5) for (const side of [-0.3, 0.3]) for (let up = 1.8; up < 1.8 + above; up += 0.5) {
        const block = memory.get(Math.floor(x + along.x * d + along.z * side), Math.floor(y + up), Math.floor(z + along.z * d - along.x * side));
        if (!block || block.top !== undefined) return false;
    }
    return true;
}

/** A body for travel() that adds the jump key to what the walker holds. All else goes to the body as it is. */
export function hopping(body, settings = HOP) {
    let wanted = [], on, sent = '', state = null, before = null;
    const send = () => {
        const runs = state?.on_ground && wanted.includes('forward') && wanted.includes('sprint') && !wanted.includes('jump') && state.sprinting !== false;
        const moves = before && Math.hypot(state.x - before.x, state.z - before.z) > 0.2 ? Math.atan2(before.x - state.x, state.z - before.z) * 180 / Math.PI : null;
        const jump = runs && moves !== null && Math.abs(wrap(moves - state.yaw)) < settings.turn && clearAhead(body.memory, state, settings);
        const keys = jump ? [...wanted, 'jump'] : wanted, text = keys.join() + (on ?? '');
        if (text === sent) return Promise.resolve();
        sent = text;
        return body.hold(keys, on);
    };
    return new Proxy(body, {
        get(target, name) {
            if (name === 'hold') return (keys, target_block) => { [wanted, on] = [keys, target_block]; return send(); };
            if (name === 'nextState') return async () => {
                const next = await body.nextState();
                [before, state] = [state, next];
                await send();
                return next;
            };
            const value = target[name];
            return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, name, value) { target[name] = value; return true; },
    });
}
