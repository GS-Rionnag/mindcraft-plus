import { isLeaves } from './skills/names.js';

// Whether the player is out in the open. The mod tells whether the daylight on it is full, some or little, and the rest
// is what was seen.

const FULL = 15; // the light right under the sky, by night too
const UNDER_LEAVES = 9;
const FREE_AROUND = 3; // of the 8 blocks around the head, known to be free. At the foot of a shaft there are none
const ROOF = 24; // blocks up to look for one that lets the light through
const SOLID_AROUND = 3; // more of them is a pit, or a stair that is open at the top
const JUMP = 8; // blocks from one state to the next. Nobody walks or falls that far
const LIT = 40; // states until the light of a place one was put in is there

/** Whether trees are over the player, which take some of the light. */
function underTrees({ x, y, z }, memory) {
    for (let up = 2; up <= 12; up++) for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++)
        if (isLeaves(memory.get(Math.floor(x) + dx, Math.floor(y) + up, Math.floor(z) + dz)?.name)) return true;
    return false;
}

/** @param {{x, y, z, sky}} state - the player's. sky is missing from a mod that does not tell it yet. */
export function isOutside(state, memory) {
    if (!(state.sky >= UNDER_LEAVES)) return false;
    const [x, head, z] = [Math.floor(state.x), Math.floor(state.y + 0.01) + 1, Math.floor(state.z)];
    for (let up = 1; up <= ROOF; up++) {
        const over = memory.get(x, head + up, z);
        if (over?.top !== undefined && !isLeaves(over.name)) return false; // glass
    }
    let solid = 0, free = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const block = dx || dz ? memory.get(x + dx, head, z + dz) : null;
        if (!block) continue;
        if (block.top !== undefined && !isLeaves(block.name)) solid++;
        else free++;
    }
    return free >= FREE_AROUND && solid <= SOLID_AROUND && (state.sky >= FULL || underTrees(state, memory));
}

/** Remembers where the player was last out in the open, which is the way out of wherever it goes from there. */
export class WayOut {
    /** Who joins or is teleported into a cave has full daylight there at first, for half a second or so, and that cave was then the way out. */
    note(state, memory) {
        const { last } = this;
        const came = !last || last.world !== state.world || last.dimension !== state.dimension || Math.hypot(state.x - last.x, state.y - last.y, state.z - last.z) > JUMP;
        this.last = state;
        this.states = came ? 0 : this.states + 1;
        if (this.states >= LIT && state.on_ground && isOutside(state, memory)) this.place = { world: state.world, dimension: state.dimension, x: state.x, y: state.y, z: state.z };
    }

    /** @returns {{x, y, z} | null} null when it was not seen in the open in this world. */
    from({ world, dimension }) {
        return this.place?.world === world && this.place.dimension === dimension ? this.place : null;
    }
}
