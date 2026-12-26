// Whether a bot in a fight keeps its eyes on who is coming, as a person does: loosely, but not to the left and to the right.

const NEAR = 15; // degrees from the middle of the view
const AWAY = 25;
const NOTICES = 12; // states until it can have turned to one that has just come into view
const HOP = 20; // states. One that a blow throws up comes down again, and nobody nods after it
const REASON = 15; // states after a blow in which it may look for who gave it

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** How far the middle of the body is from the middle of the view, in degrees. */
export function offView(state, foe) {
    const flat = Math.hypot(foe.x - state.x, foe.z - state.z);
    const yaw = wrap(Math.atan2(state.x - foe.x, foe.z - state.z) * 180 / Math.PI - state.yaw);
    const pitch = Math.atan2(state.eye - foe.y - foe.height * 0.55, flat) * 180 / Math.PI - state.pitch;
    // straight over or under it, or right in front, a direction means little
    return Math.hypot(yaw * Math.cos(state.pitch * Math.PI / 180), pitch) - (flat < 1.5 ? 10 : 0);
}

/**
 * @param {Object[]} trace - states, each with foes, the enemies in view.
 * @returns {{share: number, away: number, states: number}} share of the time with an enemy in view in which one is near the middle of the view,
 *   and how often the view turned away from all of them, though none had come and nothing had hit it.
 */
export function gaze(trace) {
    const first = new Map(), heights = new Map();
    let states = 0, on = 0, away = 0, looks = false, hurt = -Infinity, hurts;
    trace.forEach((state, i) => {
        if (hurts !== undefined && state.hurt?.count !== hurts) hurt = i;
        hurts = state.hurt?.count ?? 0;
        const foes = state.foes ?? [];
        for (const { id, y } of foes) {
            if (!first.has(id)) first.set(id, i);
            heights.set(id, [...(heights.get(id) ?? []).filter(({ at }) => i - at < HOP), { at: i, y }]);
        }
        const known = foes.filter(({ id }) => i - first.get(id) >= NOTICES).map(foe => ({ ...foe, y: Math.min(...heights.get(foe.id).map(({ y }) => y)) }));
        if (!known.length) {
            if (!foes.length) looks = false;
            return;
        }
        const off = Math.min(...known.map(foe => offView(state, foe)));
        states++;
        if (off <= NEAR) [on, looks] = [on + 1, true];
        else if (off > AWAY && looks) {
            looks = false;
            if (i - hurt > REASON && foes.length === known.length) away++;
        }
    });
    return { share: states ? on / states : 1, away, states };
}
