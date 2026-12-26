import { flatDistance, yawTo } from './look.js';

// Where an item lands that is thrown from the inventory, by the game's own numbers and over the blocks that were seen.

const HAND = 0.3; // below the eyes
const SPEED = 0.3; // blocks a tick, along the view
const UP = 0.1; // on top of that
const GRAVITY = 0.04;
const DRAG = 0.98;
const SLIDE = 0.6 * DRAG;
const HALF = 0.125; // of an item
const TICKS = 80;

/** Within this of their feet they pick it up without a step. The game adds a little chance to each throw. */
export const AT_FEET = 1;
const CHANCE = 0.07; // blocks a tick more or less upwards. The game goes to 0.1, and mostly stays well within this
const ALONG = 0.03; // to any side. The game goes to 0.02, and it must not lie on the very edge
const MOST_CHANCE = 0.1;
const KEEPS_SEEN = 40; // degrees from their face. Who is out of view may have walked on
const PICKED_UP = 1.35; // blocks from them. They reach a little further
/** Further than this from its own feet it does not pick it up again. */
export const OUT_OF_REACH = 1.7;

/** Whether a point is in something solid: true or false, or undefined when that was not seen. */
function solid(world, x, y, z) {
    const block = world.get(Math.floor(x), Math.floor(y), Math.floor(z));
    if (!block) return undefined;
    const height = y - Math.floor(y);
    // a fence, a wall or a closed gate reaches up into the block over it
    if (world.get(Math.floor(x), Math.floor(y) - 1, Math.floor(z))?.top > height + 1) return true;
    return block.top !== undefined && height >= block.bottom && height < block.top;
}

/** @returns {{x, y, z, burns} | null} where it comes to rest or burns, or null when it meets something that was not seen. */
export function landing(world, state, yaw, pitch, chance = 0, along = 0) {
    const [a, b] = [yaw, pitch].map(degrees => degrees * Math.PI / 180);
    const item = { x: state.x, y: state.eye - HAND, z: state.z };
    const speed = { x: -Math.sin(a) * (Math.cos(b) * SPEED + along), y: -Math.sin(b) * SPEED + UP + chance, z: Math.cos(a) * (Math.cos(b) * SPEED + along) };
    for (let tick = 0, lies = false; tick < TICKS; tick++) {
        speed.y -= GRAVITY;
        for (const axis of ['x', 'z']) {
            const front = { ...item, [axis]: item[axis] + speed[axis] + Math.sign(speed[axis]) * HALF };
            const hit = solid(world, front.x, item.y + 0.02, front.z);
            if (hit === undefined) return null;
            if (hit) speed[axis] = 0;
            else item[axis] += speed[axis];
        }
        const hit = solid(world, item.x, item.y + speed.y, item.z);
        if (hit === undefined) return null;
        lies = hit && speed.y < 0;
        if (hit) {
            if (lies) {
                const block = world.get(Math.floor(item.x), Math.floor(item.y + speed.y), Math.floor(item.z));
                item.y = Math.floor(item.y + speed.y) + block.top;
            }
            speed.y = 0;
        } else {
            item.y += speed.y;
        }
        const own = world.get(Math.floor(item.x), Math.floor(item.y), Math.floor(item.z));
        if (/lava|fire|cactus/.test(own?.name)) return { ...item, burns: true };
        speed.y *= DRAG;
        for (const axis of ['x', 'z']) speed[axis] *= lies ? SLIDE : DRAG;
        if (lies && Math.hypot(speed.x, speed.z) < 0.003) break;
    }
    return item;
}

/**
 * How to look so that what is thrown lands at somebody's feet: {yaw, pitch, sure}, as near as can be to looking at their face, or null
 * when nothing does from here. sure is whether it also gets there by a throw that comes out a little higher or lower. One up onto a
 * step often does not, and then lies in front of it.
 * @param {{x, y, z, height}} to - where they stand.
 */
export function planToss(world, state, to) {
    const yaw = yawTo(state, to);
    const face = -Math.atan2(to.y + to.height * 0.85 - state.eye, flatDistance(state, to)) * 180 / Math.PI;
    const lands = (pitch, near, chance, along) => {
        const item = landing(world, state, yaw, pitch, chance, along);
        return !!item && !item.burns && flatDistance(item, to) <= near && Math.abs(item.y - to.y) < 0.6 && flatDistance(item, state) >= OUT_OF_REACH;
    };
    let unsure = null;
    for (let off = 0; off <= 60; off += 4) {
        if (off > KEEPS_SEEN && unsure) break;
        for (const pitch of [face + off, face - off]) {
            if (Math.abs(pitch) >= 70 || !lands(pitch, AT_FEET, 0)) continue;
            // it may fall short, but not into lava
            if ([MOST_CHANCE, -MOST_CHANCE].some(chance => landing(world, state, yaw, pitch, chance)?.burns)) continue;
            const near = [CHANCE, -CHANCE].every(chance => lands(pitch, PICKED_UP, chance));
            // that little to the side can take it over the edge of the block they stand on
            if (near && lands(pitch, Infinity, CHANCE, ALONG) && lands(pitch, Infinity, -CHANCE, -ALONG)) return { yaw, pitch, sure: true };
            unsure ??= { yaw, pitch, sure: false };
        }
    }
    return unsure;
}
