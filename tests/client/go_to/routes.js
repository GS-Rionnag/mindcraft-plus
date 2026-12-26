// The routes on which ways of walking are compared. Nearly all go over natural land of several seeds, chosen on maps by numbers (how
// steep, how many trees, how much water) and never by how anybody walked them. What nature does not have near by, a house or a
// tunnel, is built there first.
//
// A route: name, for the owner. kind. seed. from and to: where the feet stand. night. build: commands of the server. exam: it is never
// looked at while a way is being tuned. Once they are seen they become practice, and others take their place.

const fill = (x1, y1, z1, x2, y2, z2, what) => `fill ${x1} ${y1} ${z1} ${x2} ${y2} ${z2} ${what}`;

/** A level place for a village: grass at y - 1, nothing over it. */
function level([x1, y, z1, x2, z2]) {
    const lines = [];
    for (let x = x1; x <= x2; x += 32) {
        const end = Math.min(x2, x + 31);
        lines.push(fill(x, y, z1, end, y + 13, z2, 'air'), fill(x, y - 4, z1, end, y - 2, z2, 'dirt'), fill(x, y - 1, z1, end, y - 1, z2, 'grass_block'));
    }
    return lines;
}

/** A house of planks with a wooden door in the middle of one side, or of two. `x`, `z`: its low corner. */
function house(x, y, z, wide, long, doors, wood = 'oak') {
    const [x2, z2] = [x + wide - 1, z + long - 1], cx = x + (wide >> 1), cz = z + (long >> 1);
    const lines = [
        fill(x, y - 1, z, x2, y - 1, z2, 'cobblestone'), fill(x, y, z, x2, y + 3, z2, `${wood}_planks`), fill(x + 1, y, z + 1, x2 - 1, y + 2, z2 - 1, 'air'),
        fill(x - 1, y + 4, z - 1, x2 + 1, y + 4, z2 + 1, 'dark_oak_planks'), fill(x + 1, y + 5, z + 1, x2 - 1, y + 5, z2 - 1, 'dark_oak_planks'),
        `setblock ${x + 1} ${y + 2} ${z + 1} glowstone`, `setblock ${x2 - 1} ${y + 2} ${z2 - 1} glowstone`,
    ];
    for (const [wx, wz] of [[x, z + 1], [x2, z + 1], [x + 1, z], [x + 1, z2]]) lines.push(`setblock ${wx} ${y + 1} ${wz} glass`);
    for (const side of doors) {
        const [dx, dz] = { north: [cx, z], south: [cx, z2], west: [x, cz], east: [x2, cz] }[side];
        // a door faces the way one goes through it from outside
        const facing = { north: 'south', south: 'north', west: 'east', east: 'west' }[side];
        lines.push(`setblock ${dx} ${y} ${dz} ${wood}_door[half=lower,facing=${facing}]`, `setblock ${dx} ${y + 1} ${dz} ${wood}_door[half=upper,facing=${facing}]`);
    }
    return lines;
}

/** Steps of stone between two walls, up along z and then on to the side along x, to a terrace with a wall around it. */
function stairs(x, y, z, high = 8) {
    const lines = [fill(x - 1, y, z, x + 3, y + 2 * high + 4, z + high + 3, 'air'), fill(x - high - 6, y, z + high, x + 3, y + 2 * high + 4, z + high + 4, 'air')];
    for (let i = 0; i < high; i++) lines.push(fill(x - 1, y, z + i, x + 3, y + i + 3, z + i, 'stone_bricks'), fill(x, y + i, z + i, x + 2, y + i + 3, z + i, 'air'), fill(x, y + i, z + i, x + 2, y + i, z + i, 'stone_brick_stairs[facing=south]'));
    const top = y + high, z1 = z + high;
    lines.push(fill(x - 1, y, z1, x + 3, top + 2, z1 + 4, 'stone_bricks'), fill(x, top, z1, x + 2, top + 2, z1 + 3, 'air')); // the landing
    for (let i = 0; i < high; i++) {
        const at = x - 1 - i;
        lines.push(fill(at, y, z1, at, top + i + 3, z1 + 4, 'stone_bricks'), fill(at, top + i, z1 + 1, at, top + i + 3, z1 + 3, 'air'), fill(at, top + i, z1 + 1, at, top + i, z1 + 3, 'stone_brick_stairs[facing=west]'));
    }
    const end = x - 1 - high;
    lines.push(fill(end - 5, y, z1, end, top + high + 1, z1 + 4, 'stone_bricks'), fill(end - 4, top + high, z1 + 1, end, top + high + 1, z1 + 3, 'air'));
    return { lines, to: [end - 3, top + high, z1 + 2] };
}

const boxes = (list, what = 'air') => list.map(box => fill(...box, what));

const VILLAGE = [-88, 70, -108, -40, -60], HAMLET = [-222, 65, -40, -176, 4], STAIRS = [-128, 65, 88, -96, 130];
const up = stairs(-104, 65, 106);

export const ROUTES = [
    { name: 'Over the meadow', kind: 'open', seed: 12, from: [-89, 67, -102], to: [-112, 65, -174] },
    { name: 'Across the wide plain', kind: 'open', seed: 26, from: [-118, 67, 166], to: [-124, 65, 73] },
    { name: 'Over the green hills', kind: 'hills', seed: 26, from: [144, 65, 38], to: [188, 72, 160] },
    { name: 'Up the long hill', kind: 'hills', seed: 23, from: [60, 84, -138], to: [153, 93, -158] },
    { name: 'Through the forest', kind: 'forest', seed: 13, from: [15, 79, 116], to: [89, 73, 151] },
    { name: 'Down through the thick wood', kind: 'forest', seed: 12, from: [82, 80, -183], to: [72, 69, -129] },
    { name: 'Along the cliffs', kind: 'cliffs', seed: 26, from: [111, 66, 52], to: [49, 72, 100] },
    { name: 'Down the red rocks', kind: 'cliffs', seed: 28, from: [197, 118, 45], to: [160, 100, -12] },
    { name: 'Through the stream', kind: 'ford', seed: 22, from: [-154, 68, -8], to: [-234, 65, -18] },
    { name: 'Over the bridge', kind: 'bridge', seed: 12, from: [-196, 64, -172], to: [-138, 67, -172],
        build: [fill(-173, 63, -174, -162, 63, -170, 'oak_planks'), fill(-173, 64, -174, -162, 64, -174, 'oak_fence'), fill(-173, 64, -170, -162, 64, -170, 'oak_fence'), fill(-173, 64, -173, -162, 67, -171, 'air')] },
    { name: 'From house to house in the village', kind: 'village', seed: 12, from: [-81, 70, -103], to: [-49, 70, -67],
        build: [...level(VILLAGE), ...house(-84, 70, -106, 7, 7, ['south']), ...house(-52, 70, -70, 7, 7, ['west'], 'spruce'), ...house(-72, 70, -92, 9, 7, ['north', 'south']), ...house(-60, 70, -100, 7, 8, ['west'], 'birch'), ...house(-80, 70, -78, 8, 7, ['east']),
            fill(-82, 69, -99, -80, 69, -84, 'dirt_path'), fill(-80, 69, -85, -56, 69, -83, 'dirt_path'), fill(-58, 69, -85, -56, 69, -66, 'dirt_path'), fill(-57, 69, -68, -53, 69, -66, 'dirt_path'), fill(-66, 70, -80, -63, 70, -77, 'hay_block')] },
    { name: 'Up the stone stairs', kind: 'stairs', seed: 26, from: [-103, 65, 90], to: up.to, build: [...level(STAIRS), ...up.lines] },
    { name: 'Through the low tunnel', kind: 'tunnel', seed: 31, from: [-62, 71, 2], to: [12, 69, 2],
        build: boxes([[-41, 71, 2, -22, 72, 3], [-23, 71, 2, -22, 72, 8], [-23, 71, 7, -10, 72, 8], [-11, 71, 2, -10, 72, 8], [-11, 71, 2, -2, 72, 3]]).concat(
            [[-39, 3], [-33, 3], [-27, 3], [-22, 6], [-17, 8], [-12, 8], [-10, 4], [-5, 3]].map(([x, z]) => `setblock ${x} 71 ${z} torch`)) }, // or the film shows nothing
    { name: 'Into the cave', kind: 'cave', seed: 25, from: [48, 64, -154], to: [101, 61, -147],
        build: [...boxes([[70, 64, -156, 78, 67, -153], [77, 63, -157, 84, 66, -153], [82, 63, -159, 88, 66, -155], [87, 62, -160, 94, 65, -156], [92, 62, -158, 96, 65, -151], [94, 61, -152, 104, 65, -145]]),
            ...[[79, 63, -157], [88, 62, -160], [96, 61, -145], [104, 61, -150], [92, 62, -156]].map(at => `setblock ${at.join(' ')} torch`)] },
    { name: 'Over the meadow at night', kind: 'night', seed: 12, from: [-112, 65, -174], to: [-89, 67, -102], night: true },
    { name: 'Up and down the hills at night', kind: 'night', seed: 25, from: [72, 75, -98], to: [132, 76, -168], night: true },

    { name: 'Over the red plateau', kind: 'open', seed: 28, from: [-128, 97, 118], to: [-174, 97, 55] },
    { name: 'Up into the mountains', kind: 'hills', seed: 15, from: [-153, 86, 124], to: [-83, 103, 174] },
    { name: 'Across the rolling hills', kind: 'hills', seed: 24, from: [130, 66, -16], to: [-7, 73, -39] },
    { name: 'Between the tall trees', kind: 'forest', seed: 29, from: [31, 98, -74], to: [-3, 98, -141] },
    { name: 'Over the steep ridge', kind: 'cliffs', seed: 22, from: [-37, 82, 154], to: [-71, 71, 229] },
    { name: 'To the neighbour in the hamlet', kind: 'village', seed: 22, from: [-181, 65, -35], to: [-216, 65, -2],
        build: [...level(HAMLET), ...house(-184, 65, -38, 7, 7, ['west'], 'birch'), ...house(-219, 65, -5, 7, 7, ['north']), ...house(-204, 65, -30, 8, 8, ['east', 'west'], 'spruce'), ...house(-200, 65, -12, 7, 7, ['north'])] },
    { name: 'Through the long low tunnel', kind: 'tunnel', seed: 24, from: [-70, 67, 174], to: [-70, 63, 244],
        build: boxes([[-70, 63, 189, -69, 64, 206], [-75, 63, 205, -69, 64, 206], [-75, 63, 205, -74, 64, 232]]) },
    { name: 'Through the birch wood at night', kind: 'night', seed: 31, from: [208, 73, 147], to: [183, 77, 55], night: true },

    { name: 'Over the high meadow', kind: 'open', seed: 23, from: [-60, 91, -198], to: [-139, 92, -174] },
    { name: 'Up through the green hills', kind: 'hills', seed: 23, from: [-49, 81, -143], to: [31, 95, -101] },
    { name: 'Over the long slope', kind: 'hills', seed: 12, from: [85, 76, 86], to: [55, 88, 210] },
    { name: 'Through the pale wood', kind: 'forest', seed: 13, from: [-21, 89, -201], to: [-133, 92, -206] },
    { name: 'Down the mountain', kind: 'cliffs', seed: 15, from: [-41, 114, 42], to: [-72, 65, -75] },
    { name: 'Through the tunnel under the hill', kind: 'tunnel', seed: 23, from: [-130, 89, -103], to: [-58, 88, -103],
        build: boxes([[-111, 88, -103, -96, 89, -102], [-97, 88, -103, -96, 89, -99], [-97, 88, -100, -86, 89, -99], [-87, 88, -103, -86, 89, -99], [-87, 88, -103, -72, 89, -102]]) },
    { name: 'Along the hills at night', kind: 'night', seed: 25, from: [80, 73, -191], to: [179, 80, -108], night: true },
    { name: 'Through the thick wood at night', kind: 'night', seed: 12, from: [92, 81, -231], to: [36, 81, -197], night: true },

    { name: 'Over the wide meadow', kind: 'open', seed: 12, from: [-207, 69, -20], to: [-116, 67, -12], exam: true },
    { name: 'Down over the green hills', kind: 'hills', seed: 23, from: [-204, 96, -148], to: [-109, 88, -70], exam: true },
    { name: 'Up to the hilltop', kind: 'hills', seed: 22, from: [46, 73, 177], to: [100, 92, 124], exam: true },
    { name: 'Through the mountain wood', kind: 'forest', seed: 30, from: [161, 128, -174], to: [218, 125, -177], exam: true },
    { name: 'Up the steep mountain', kind: 'cliffs', seed: 22, from: [119, 91, -69], to: [72, 115, -128], exam: true },
    { name: 'Along the steep mountain side', kind: 'cliffs', seed: 30, from: [183, 87, -81], to: [214, 93, -27], exam: true },
    { name: 'Across the wide hills at night', kind: 'night', seed: 25, from: [143, 78, 100], to: [102, 80, 232], night: true, exam: true },
    { name: 'Through the oak wood at night', kind: 'night', seed: 29, from: [97, 66, 161], to: [139, 66, 199], night: true, exam: true },
];
