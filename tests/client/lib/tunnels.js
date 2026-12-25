// Tunnels to run through, for the simulator and for the real client. Each is rock with rooms dug out of it, facing south
// from 0, 0: [x1, x2, z1, z2, how high]. under: the blocks along z whose roof is two high.

export const TUNNELS = {
    straight: { rooms: [[-1, 1, -2, 8, 5], [-1, 1, 9, 48, 2], [-1, 1, 49, 56, 5]], to: [0, 0, 53], under: [9, 48] },
    narrow: { rooms: [[-1, 1, -2, 6, 4], [0, 0, 7, 40, 2], [-1, 1, 41, 48, 4]], to: [0, 0, 45], under: [7, 40] },
    bends: { rooms: [[0, 1, -2, 24, 2], [0, 21, 23, 24, 2], [20, 21, 23, 46, 2]], to: [20, 0, 44], under: [-2, 46] },
    high: { rooms: [[-1, 1, -2, 8, 5], [-1, 1, 9, 48, 3], [-1, 1, 49, 56, 5]], to: [0, 0, 53] },
    rises: { rooms: [[-1, 1, -2, 8, 5], [-1, 1, 9, 30, 2], [-1, 1, 31, 48, 3], [-1, 1, 49, 56, 5]], to: [0, 0, 53], under: [9, 30] },
    // shorter ones, to go there and back many times
    short: { rooms: [[-1, 1, -2, 4, 4], [-1, 1, 5, 24, 2], [-1, 1, 25, 31, 4]], to: [0, 0, 29] },
    short_narrow: { rooms: [[-1, 1, -2, 4, 4], [0, 0, 5, 26, 2], [-1, 1, 27, 33, 4]], to: [0, 0, 31] },
    short_bend: { rooms: [[0, 1, -2, 18, 2], [0, 20, 17, 18, 2]], to: [18, 0, 17] },
    short_high: { rooms: [[-1, 1, -2, 4, 5], [-1, 1, 5, 24, 3], [-1, 1, 25, 31, 5]], to: [0, 0, 29] },
    short_tall: { rooms: [[-1, 1, -2, 31, 4]], to: [0, 0, 29] },
};

const THICK = 2;
const HIGH = 6;

/** The rock around the rooms: [x1, y1, z1, x2, y2, z2]. */
export function rockOf(rooms) {
    const side = (i, pick) => pick(...rooms.map(room => room[i]));
    return [side(0, Math.min) - THICK, 0, side(2, Math.min) - THICK, side(1, Math.max) + THICK, HIGH, side(3, Math.max) + THICK];
}
