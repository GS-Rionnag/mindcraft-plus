import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courses } from '../challenges/courses/pathfinder/index.js';
import { checkMoves } from './helpers/path_check.js';
import { largeWorld } from './helpers/path_large.js';
import { DrawnWorld, draw } from './helpers/path_world.js';
import { explore } from './helpers/path_explore.js';
import { planAll } from './helpers/path_plan.js';

/** Plans, checks every move, and gives the plan with the types of its moves in a row. */
function plan({ world, from, goal }, options) {
    const result = planAll(world, from, goal, options);
    checkMoves(world, from, result.moves);
    return { ...result, types: result.moves.map(move => move.type).join(' '), end: result.moves.at(-1)?.to };
}

const cell = ({ x, y, z }) => [Math.floor(x), Math.floor(y), Math.floor(z)];

function found(drawn, types) {
    const result = plan(drawn);
    assert.equal(result.status, 'found', result.reason);
    assert.deepEqual(result.end, cell(drawn.goal));
    if (types) assert.equal(result.types, types);
    return result;
}

function none(drawn) {
    const result = plan(drawn);
    assert.equal(result.status, 'none');
    assert.deepEqual(result.moves, []);
    assert.match(result.reason, /nearest you can get/);
}

// ---- walking, steps and drops ----

test('walks over open ground, also at an angle, but not past the corner of a wall', () => {
    found(draw(['#####|#####|#####|#####', 'S    |     |     |   G ']), 'walk walk walk');
    const round = found(draw(['####|####|####', 'S#  | #  |  G ', ' #  | #  |    ']));
    assert.deepEqual(round.moves.map(m => m.to), [[0, 1, 1], [0, 1, 2], [1, 1, 2], [2, 1, 2]]);
});

test('steps up one block, not two, and drops three, not four', () => {
    found(draw(['###', 'S##', '  G']), 'step walk');
    none(draw(['###', 'S##', ' ##', '  G']));
    found(draw([' ##', '# G', '#  ', '#  ', 'S  ']), 'drop walk');
    none(draw([' ##', '# G', '#  ', '#  ', '#  ', 'S  ']));
});

test('needs room over the head to step up', () => {
    none(draw(['###', 'S##', '  G', '#  ']));
    found(draw(['###', 'S##', '  G', '   ', '###']), 'step walk');
});

test('slabs, stairs, carpets, paths and chests', () => {
    const legend = { s: 'stone_slab', u: 'oak_stairs[facing=east,half=bottom]', c: 'white_carpet', p: 'dirt_path', h: 'chest' };
    const slab = found(draw(['####', 'Ss##', '   G'], legend), 'walk walk walk');
    assert.deepEqual(slab.moves[0].to, [1, 1, 0], 'on a slab the feet are in its own block');
    found(draw(['####', 'Su##', '   G'], legend), 'walk walk walk');
    found(draw(['####', 'S#u#', '   G'], legend));
    found(draw(['#p##', 'S  G'], legend), 'walk walk walk');
    found(draw(['####', 'Sc G'], legend), 'walk walk walk');
    found(draw(['####', 'Sh G'], legend), 'step drop walk');
});

test('fences and walls are too high to step on, and can be walked along the top', () => {
    const legend = { f: 'oak_fence', w: 'cobblestone_wall' };
    none(draw(['#####', 'S f G'], legend));
    none(draw(['#####', 'S w G'], legend));
    const along = found(draw(['      ', '#ffww#', 'S    G'], legend), 'walk walk walk walk walk');
    assert.deepEqual(along.moves[0].to, [1, 2, 0], 'the block over the fence');
});

// ---- jumps ----

test('jumps gaps as far as is safe', () => {
    const gap = (width, before = 1) => draw([
        `${'~'.repeat(width + before + 2)}`,
        `${'#'.repeat(before)}${' '.repeat(width)}##`,
        `S${' '.repeat(before + width)}G`,
    ], { '~': 'lava' });
    found(gap(1), 'jump walk');
    found(gap(2), 'jump walk');
    none(gap(3), 'without a run');
    assert.match(found(gap(3, 3)).types, /walk jump walk$/);
    none(gap(4, 3));
    none(gap(5, 3));
});

test('jumps up one, and down no deeper than a fall that does no harm', () => {
    const lava = '~~~~~';
    found(draw([lava, '#    ', 'S ## ', '   G '], { '~': 'lava' }), 'jump walk');
    found(draw([lava, '  ## ', '#  G ', 'S    '], { '~': 'lava' }), 'jump walk');
    none(draw([lava, '  ## ', '   G ', '#    ', 'S    '], { '~': 'lava' }));
});

test('does not jump under a low ceiling, or when a level way round is not long', () => {
    none(draw(['~~~~', '# ##', 'S  G', '    ', '### '], { '~': 'lava' }));
    const round = found(draw(['~~~~~|~~~~~|~~~~~|~~~~~', '## ##|## ##|#####|#####', 'S   G|     |     |     '], { '~': 'lava' }));
    assert.doesNotMatch(round.types, /jump/);
});

// ---- danger ----

test('goes round what hurts, and never through', () => {
    for (const block of ['lava', 'magma_block', 'powder_snow']) none(draw(['##x##', 'S   G', '     ', '#####'], { x: block }));
    for (const block of ['cactus', 'fire', 'sweet_berry_bush', 'cobweb', 'campfire']) {
        none(draw(['#####', 'S x G', '     ', '#####'], { x: block }));
        const round = found(draw(['#####|#####|#####|#####', 'S x G|     |     |     '], { x: block }));
        assert.ok(round.moves.every(({ to }) => to[0] !== 2 || to[2] > 1), 'and keeps a block away from it');
    }
});

// ---- water ----

test('swims across and out on the bank, dives under, and falls into water', () => {
    const legend = { w: 'water' };
    found(draw(['#####', '#www#', 'S   G'], legend), 'swim swim swim swim');
    found(draw(['#######', '#wwwww#', '#wwwww#', 'S ### G', '  ###  ', '  ###  '], legend));
    found(draw(['####', '#ww#', '#ww#', '#ww#', '#  G', '#   ', '#   ', 'S   '], legend));
});

test('does not dive further than a breath lasts', () => {
    const tunnel = (length) => draw([
        '#'.repeat(length + 4), `#w${'w'.repeat(length)}w#`, `#w${'w'.repeat(length)}w#`, `#w${'#'.repeat(length)}w#`, `S ${'#'.repeat(length)} G`, `  ${'#'.repeat(length)}  `, `  ${'#'.repeat(length)}  `,
    ], { w: 'water' });
    found(tunnel(12));
    none(tunnel(30));
    assert.equal(plan(tunnel(12), { breath: 5 }).status, 'none', 'with little air left');
});

// ---- ladders, vines, doors ----

test('climbs ladders and vines, up and down', () => {
    const up = (block) => draw(['#####', 'Sl## ', ' l## ', ' l## ', ' l## ', '   G '], { l: block });
    for (const block of ['ladder[facing=west]', 'vine']) {
        const drawn = up(block);
        found(drawn, 'climb climb climb climb climb walk');
        const down = found({ world: drawn.world, from: drawn.goal, goal: { ...drawn.from, radius: 0.4 } });
        assert.match(down.types, /^walk climb climb climb climb climb$|^walk climb climb climb climb climb walk$/);
    }
});

test('finds a way from the very edge of a block with a vine over it', () => {
    // in a treetop: two hundredths of a block of its foot are on the leaves, and its middle is over a drop
    const { world } = draw(['#####', '##   ', '#v   ', '#v   '], { v: 'vine' });
    const from = { x: 2.28, y: 2, z: 0.5 };
    const { status, moves } = plan({ world, from, goal: { x: 4.5, y: 1, z: 0.5, radius: 0.4 } });
    assert.equal(status, 'found');
    // nothing carries it to the far side: straight down here, or back over the leaves
    assert.deepEqual([moves[0].to[0], moves[0].to[2]], [2, 0]);
    // over a drop that hurts there is only the way back, and never a jump or a step on from where its middle is
    const deep = draw(['######', '##   #', '#v   #', '#v   #', '#    #', '#    #', '#    #'], { v: 'vine' });
    const first = plan({ world: deep.world, from: { ...from, y: 5 }, goal: { x: 4.5, y: 1, z: 0.5, radius: 0.4 } }).moves[0];
    assert.ok(!first || first.to[0] === 1 && first.to[2] === 0, `goes to ${first?.to} first`);
});

test('goes down a ladder of which it saw only the top, and not to look elsewhere', () => {
    // an old mine: the goal is below, and the way back out of the tunnel is not seen to its end either
    const unseen = '???????????|???????????|???????????';
    const shaft = draw([...Array(6).fill(unseen), '###########|#########l#|###########', '###########|?   S     #|###########', '###########|?         #|###########', '###########|###########|###########'],
        { l: 'ladder[facing=west]' });
    const { status, moves, look } = plan({ ...shaft, goal: { x: 7.5, y: 1, z: 1.5, radius: 1 } });
    assert.equal(status, 'partial');
    assert.deepEqual(moves.at(-1).to, [9, 6, 1]);
    assert.deepEqual([look.x, look.y, look.z], [9.5, 5.5, 1.5]);
});

test('climbs out through an open trapdoor over a ladder, not a shut one', () => {
    const hatch = (state) => draw(['####', 'Sl##', ' l##', ' t##', '   G'], { l: 'ladder[facing=west]', t: `oak_trapdoor[facing=west,half=bottom,open=${state}]` });
    found(hatch(true));
    none(hatch(false));
});

test('opens wooden doors and gates, and goes straight through', () => {
    const wall = (door, over) => draw(['#####|#####|#####', '  #  |S d G|  #  ', '  #  |  o  |  #  ', '  #  |  #  |  #  '], { d: door, o: over });
    for (const tell of [true, false]) {
        const drawn = wall('oak_door[half=lower,facing=east]', 'oak_door[half=upper,facing=east]');
        drawn.world.tell_state = tell;
        const through = found(drawn, 'walk door walk walk');
        assert.deepEqual(through.moves[1].to, [2, 1, 1]);
    }
    found(wall('oak_door[half=lower,facing=east,open=true]', 'oak_door[half=upper,facing=east,open=true]'), 'walk walk walk walk');
    found(wall('oak_fence_gate[facing=east]', 'air'), 'walk door walk walk');
    none(wall('iron_door[half=lower,facing=east]', 'iron_door[half=upper,facing=east]'));
});

// ---- courses, mazes, dead ends ----

for (const name of ['parkour', 'thin', 'swim_long', 'water_maze', 'weird_blocks', 'hazard_blocks', 'ruins', 'farm_house', 'crop_terraces']) {
    test(`finds a way through the shape of the course ${name}`, () => {
        const course = courses.find(c => c.name === name);
        for (const tell of [true, false]) {
            const world = new DrawnWorld(course.size);
            course.build(world);
            world.enclose();
            world.tell_state = tell;
            const [x, y, z] = course.start, [gx, gy, gz] = course.goal.reach;
            const result = plan({ world, from: { x: x + 0.5, y, z: z + 0.5 }, goal: { x: gx + 0.5, y: gy, z: gz + 0.5, radius: course.goal.radius ?? 2 } });
            assert.equal(result.status, 'found', result.reason);
        }
    });
}

const MAZE = [
    '###############', '#S#     #     #', '# # ### # ### #', '#   # #   #   #', '##### ##### ###', '#   #     #   #', '# # ##### ### #', '# #         # #', '# ########### #', '#            G#', '###############',
].join('|');

test('finds the way through a maze with dead ends', () => {
    const drawn = draw([MAZE.replace(/[SG ]/g, '#'), MAZE, MAZE.replace(/[SG]/g, ' ')]);
    found(drawn);
});

test('says none when the known world is closed, and what is nearest', () => {
    const result = plan(draw(['#####|#####|#####', '#####|S # G|#####', '#####|  #  |#####', '#####|#####|#####']));
    assert.equal(result.status, 'none');
    assert.match(result.reason, /\(1, 1, 1\), 3\.0 blocks/);
});

// ---- the unknown ----

test('stops at the edge of the known world and says where to look', () => {
    const result = plan(draw(['###??', 'S  ?G', '   ??']));
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.end, [2, 1, 0]);
    assert.deepEqual(result.look, { x: 3.5, y: 1.5, z: 0.5 });
});

test('unknown is not air: not in the way, not underfoot, not overhead', () => {
    for (const [name, layers] of Object.entries({
        floor: ['##?##', 'S   G', '     '], feet: ['#####', 'S ? G', '     '], head: ['#####', 'S   G', '  ?  '], deep: ['     ', '     ', '#   #', 'S   G'],
    })) {
        const drawn = draw(layers);
        if (name === 'deep') drawn.world.hide(1, 0, 0, 3, 1, 0);
        const result = plan(drawn);
        assert.notEqual(result.status, 'found', name);
        for (const { to: [x, y, z] } of result.moves) assert.ok(drawn.world.at(x, y, z) && drawn.world.at(x, y + 1, z) && drawn.world.at(x, y - 1, z), name);
    }
});

test('takes a known way that is not much longer before looking for another', () => {
    const drawn = draw(['#####|#####|#####|#####', 'S ? G|  ?  |  #  |     ', '  ?  |  ?  |  #  |     ']);
    found(drawn);
});

test('looks behind a shut door by going into it', () => {
    const drawn = draw(['####?|####?|####?', '  # ?|S d G|  # ?', '  # ?|  o ?|  # ?', '  # ?|  # ?|  # ?'], { d: 'oak_door[half=lower,facing=east]', o: 'oak_door[half=upper,facing=east]' });
    drawn.world.hide(3, 0, 0, 4, 3, 2);
    const result = plan(drawn);
    assert.equal(result.status, 'partial');
    assert.equal(result.types, 'walk door');
});

test('takes the unseen under water for its ground, but looks there before it says there is no way', () => {
    const world = new DrawnWorld([7, 9, 5]).fill(0, 0, 0, 6, 8, 4, 'stone').carve(1, 6, 1, 3, 7, 3).fill(2, 2, 2, 2, 5, 2, 'water');
    world.hide(2, 1, 2, 6, 1, 2);
    const result = plan({ world, from: { x: 1.5, y: 6, z: 1.5 }, goal: { x: 12.5, y: 1, z: 2.5, radius: 1 } });
    assert.equal(result.status, 'partial', result.reason);
    assert.deepEqual(result.look, { x: 2.5, y: 1.5, z: 2.5 });
});

test('stays with the place it was exploring when another is as good, and gives up places that teach nothing', () => {
    // two ends alike, north and south
    const fork = draw(['?#?|?#?|?#?|?#?|?#?', '? ?|? ?|?S?|? ?|? ?', '? ?|? ?|? ?|? ?|? ?']);
    const goal = { x: 30.5, y: 1, z: 2.5, radius: 1 };
    const first = plan({ ...fork, goal });
    assert.equal(first.status, 'partial');
    const ignore = [];
    let last;
    for (let i = 0; i < 60; i++) {
        last = plan({ ...fork, goal }, { ignore, previous: last?.look });
        if (last.status === 'none') break;
        assert.ok(!ignore.some(p => p.x === last.look.x && p.y === last.look.y && p.z === last.look.z), 'not the same place twice');
        ignore.push(last.look);
    }
    assert.equal(last.status, 'none', 'exploring ends');
});

test('explores a maze it has not seen, knowing only what came into view', () => {
    const drawn = draw([MAZE.replace(/[SG ]/g, '#'), MAZE, MAZE.replace(/[SG]/g, ' '), MAZE.replace(/[SG ]/g, '#')]);
    const { status, plans, steps } = explore(drawn);
    assert.equal(status, 'found');
    assert.ok(plans < 60 && steps < 120, `${plans} plans, ${steps} moves`);
});

test('explores without swinging between two ways alike', () => {
    // a wall across, open at both ends, equally far
    const width = 25;
    const rows = Array.from({ length: 15 }, (_, z) => z === 6 ? `  ${'#'.repeat(width - 4)}  ` : z === 2 ? `${' '.repeat(12)}S${' '.repeat(12)}` : z === 12 ? `${' '.repeat(12)}G${' '.repeat(12)}` : ' '.repeat(width));
    const drawn = draw([rows.map(() => '#'.repeat(width)).join('|'), rows.join('|'), rows.join('|').replace(/[SG]/g, ' '), rows.join('|').replace(/[SG]/g, ' ')]);
    drawn.world.enclose();
    const { status, turns, steps } = explore(drawn);
    assert.equal(status, 'found');
    assert.ok(turns <= 1 && steps < 50, `turned back ${turns} times in ${steps} moves`);
});

test('gets on over hills it sees piece by piece', () => {
    const world = new DrawnWorld([24, 24, 60]);
    const ground = (x, z) => Math.round(9 + 4 * Math.sin((x + z) / 7));
    for (let x = 0; x < 24; x++) for (let z = 0; z < 60; z++) world.fill(x, 0, z, x, ground(x, z), z, 'stone');
    world.enclose();
    const spot = (x, z) => ({ x: x + 0.5, y: ground(x, z) + 1, z: z + 0.5 });
    const { status, plans, steps } = explore({ world, from: spot(12, 3), goal: { ...spot(12, 56), radius: 0.6 } });
    assert.equal(status, 'found');
    assert.ok(steps < 85 && plans < 60, `${steps} moves for 53 blocks, ${plans} plans`);
});

test('does not go to look down a pit it cannot leave while there is another way on', () => {
    // a pit three deep right across, that may be jumped or may go on at its bottom: the far side was not seen
    const pit = draw(['#####????', '###  ????', '###  ????', '###  ????', 'S    ????', '     ????', '     ????', '     ????']);
    const looked = plan({ ...pit, goal: { x: 8.5, y: 4, z: 0.5, radius: 0.4 } });
    assert.equal(looked.status, 'partial');
    assert.ok(looked.moves.every(({ to }) => to[1] === 4), JSON.stringify(looked));
    // by sight, from the start, with a way round it or a jump over it
    for (const side of ['###  ####', '#########']) {
        const drawn = draw(['#########|#########', `###  ####|${side}`, `###  ####|${side}`, `###  ####|${side}`, 'S       G|         ', '         |         ', '         |         ', '         |         ']);
        const { status, steps } = explore(drawn);
        assert.equal(status, 'found');
        assert.ok(steps < 16, `${steps} moves`);
    }
});

test('a drop that cannot be undone is no trouble on a way that is known', () => {
    found(draw([' ####', '#    ', '#    ', '#    ', 'S    ', '     '].map((l, y) => y === 1 ? '#   G' : l)));
});

test('exploring ends when there is no way', () => {
    const drawn = draw(['#######|#######|#######', '#######|#S  #G#|#######', '#######|#   # #|#######', '#######|#######|#######']);
    assert.equal(explore(drawn).status, 'none');
});

// ---- found in review ----

test('jumps into a doorway one block up, and knows no way into one two blocks up', () => {
    const doors = (open) => ({ D: `oak_door[half=lower,facing=east,open=${open}]`, d: `oak_door[half=upper,facing=east,open=${open}]`, F: `oak_fence_gate[facing=east,open=${open}]`,
        I: `iron_door[half=lower,facing=east,open=${open}]`, i: `iron_door[half=upper,facing=east,open=${open}]` });
    const house = (low, high, open) => draw(['#####', 'S ###', `  ${low} G`, `  ${high}  `, '  #  '], doors(open));
    for (const [low, high] of ['Dd', 'F ']) {
        found(house(low, high, false), 'walk door walk walk');
        found(house(low, high, true), 'walk step walk walk');
    }
    none(house('I', 'i', false));
    none(draw(['#####', 'S ###', '  ###', '  D G', '  d  ', '  #  '], doors(false)));
});

test('steps up one block from a dirt path or farmland, in whose block the feet are', () => {
    const legend = { p: 'dirt_path', f: 'farmland', s: 'stone_slab', u: 'oak_stairs[facing=east,half=bottom]', c: 'white_carpet',
        D: 'oak_door[half=lower,facing=east,open=false]', d: 'oak_door[half=upper,facing=east,open=false]', F: 'oak_fence_gate[facing=east,open=false]', I: 'iron_door[half=lower,facing=east,open=false]' };
    // the feet of who starts on it are in its block, which is not in the drawing
    const from = (low, layers, y = 1 + 15 / 16) => ({ ...draw(['#####', `${low}${low}###`, ...layers], legend), from: { x: 0.5, y, z: 0.5 } });
    for (const low of 'pf') {
        found(from(low, ['  # G']), 'walk step drop walk');
        found(from(low, ['  ###', '    G']), 'walk step walk walk');
        found({ ...from(low, ['  ppp']), goal: { x: 4.5, y: 2 + 15 / 16, z: 0.5, radius: 0.4 } }, 'walk step walk walk');
        found(from(low, ['  ###', '  c G']), 'walk step walk walk');
        for (const [lower, upper] of ['Dd', 'F ']) found(from(low, ['  ###', `  ${lower} G`, `  ${upper}  `, '  #  ']), 'walk door walk walk');
        found(from(low, ['  s##', '    G']), 'walk walk walk walk');
        found(from(low, ['  u##', '    G']));
        none(from(low, ['  ###', '  I G', '  d  ', '  #  ']));
        none(from(low, ['  ###', '  ###', '    G']));
        none(from(low, ['  ###', '  s G']));
        none(from(low, ['  ###', '    G', '  #  ']));
        none(from(low, ['  ###', '    G', ' #   ']));
    }
    // the block behind the path, at the height of the path, does not show
    const drawn = from('p', ['  ###', '    G']);
    drawn.world.hide(2, 1, 0);
    found(drawn, 'walk step walk walk');
});

test('from a doorway onto a carpet behind the door, and not up a block there', () => {
    const legend = { c: 'white_carpet', D: 'oak_door[half=lower,facing=east,open=false]', d: 'oak_door[half=upper,facing=east,open=false]', F: 'oak_fence_gate[facing=east,open=false]' };
    for (const [low, high] of ['Dd', 'F ']) {
        found(draw(['#####', `S ${low}cG`, `  ${high}  `, '  #  '], legend), 'walk door walk walk');
        found(draw(['#####', `Gc${low} S`, `  ${high}  `, '  #  '], legend), 'walk door walk walk');
        found(draw(['#####', 'S ###', `  ${low}cG`, `  ${high}  `, '  #  '], legend), 'walk door walk walk');
        none(draw(['#####', `S ${low}##`, `  ${high} G`, '  #  '], legend));
    }
});

test('does not go from something low into a doorway where the head hits the lintel', () => {
    const doors = { D: 'oak_door[half=lower,facing=east,open=false]', d: 'oak_door[half=upper,facing=east,open=false]',
        O: 'oak_door[half=lower,facing=east,open=true]', o: 'oak_door[half=upper,facing=east,open=true]',
        F: 'oak_fence_gate[facing=east,open=false]', s: 'stone_slab' };
    for (const [low, high] of ['Dd', 'Oo', 'F ']) {
        const through = (step, over) => plan({ ...draw(['#####', `#${low} G`, ` ${high}   `, ` ${over}   `].map((l, y) => y === 1 ? step + l.slice(1) : l), doors),
            from: { x: 0.5, y: step === 's' ? 1.5 : 1, z: 0.5 } }).status;
        assert.equal(through('s', '#'), 'none', `${low} under a lintel`);
        assert.equal(through('s', ' '), 'found', `${low} with nothing over it`);
        assert.equal(through(' ', '#'), 'found', `${low} from the floor`);
    }
});

test('does not jump where the head just touches lava, three over the floor', () => {
    for (const over of ['x  ', ' x ']) {
        const step = (x) => draw(['###', 'S##', '  G', '   ', over], { x });
        none(step('lava'));
        found(step('stone'));
    }
    const gap = (x) => draw(['~~~', '# #', 'S G', '   ', '   ', ' x '], { x, '~': 'magma_block' });
    none(gap('lava'));
    found(gap('stone'));
});

test('does not stand in a hopper', () => {
    none(draw(['#####', 'ShhhG', '     ', '#####'], { h: 'hopper' }));
    const { moves } = found(draw(['###|###', '#h#|###', 'S G|   '], { h: 'hopper' }));
    assert.ok(moves.every(({ to }) => to.join() !== '1,2,0' && to.join() !== '1,1,0'), JSON.stringify(moves));
});

// ---- what holds a door or a ladder ----

test('goes through a door whose floor it did not see, which a shut door hides', () => {
    const legend = { D: 'oak_door[half=lower,facing=east,open=false]', d: 'oak_door[half=upper,facing=east,open=false]', x: 'magma_block', '~': 'lava' };
    const through = (floor, low = 'D', high = 'd') => draw(['~~~~~', `##${floor}##`, `S ${low} G`, `  ${high}  `, '  #  '], legend);
    found(through('?'), 'walk door walk walk');
    assert.notEqual(plan(through('?', ' ', ' ')).status, 'found', 'without a door');
    assert.notEqual(plan(through('?', '#', 'd')).status, 'found', 'over it, only the lower half stands on it');
    none(through('x')); // what was seen counts
});

test('climbs a ladder and gets off on the block it hangs on, which it hides', () => {
    const up = (what, wall = '?') => draw(['#####', `S L${wall}#`, `  L${wall}#`, `  L${wall}#`, `  L${wall}#`, '    G'], { L: `${what}[facing=west]`, x: 'magma_block' });
    found(up('ladder'));
    assert.notEqual(plan(up('vine')).status, 'found', 'a vine may hang from another');
    none(up('ladder', 'x')); // what was seen counts
});

// ---- where it starts ----

test('starts from the edge of a block, a slab, a fence, and blocks out of its own view', () => {
    const { world, goal } = draw(['###', '#  ', 'S #', '  G']);
    const edge = planAll(world, { x: 1.2, y: 2, z: 0.5 }, goal);
    assert.deepEqual(edge.moves[0], { type: 'walk', to: [0, 2, 0] });
    const slab = draw(['####', 's  G'], { s: 'stone_slab' });
    assert.equal(plan({ ...slab, from: { x: 0.5, y: 1.5, z: 0.5 } }).status, 'found');
    const unseen = draw(['?###', '?  G', '?   ']);
    assert.equal(planAll(unseen.world, { x: 0.5, y: 1, z: 0.5 }, unseen.goal).status, 'found');
    assert.equal(planAll(unseen.world, { x: 2.5, y: 4, z: 0.5 }, unseen.goal).status, 'none', 'in the air');
});

test('gets out of a cobweb or fire it is in', () => {
    const { world, goal } = draw(['####', 'x  G'], { x: 'cobweb' });
    assert.equal(planAll(world, { x: 0.5, y: 1, z: 0.5 }, goal).status, 'found');
});

test('does not jump into a hole to look below the rock beside it, where no body fits in', () => {
    // the goal is behind walls, and only what was not seen behind them could lead there, through a gap below at the hole
    const behind = (...layers) => plan(draw(layers.map((row, y) => `???????|${y === 1 || y === 2 && row[2] === '?' ? '##?###?' : '######?'}|${row}|#######`), { w: 'water' }));
    // all sides of the hole are known, but for the one below the block it stands on
    for (const inside of ['w', ' ']) {
        const hole = behind('#######', `##?${inside}###`, '### ###', '#S  ##G', '#   ###', '#######');
        assert.equal(hole.status, 'none', inside);
        assert.deepEqual(hole.moves, []);
    }
    // where there may be a way in that is high enough it does look
    const cave = behind('#######', '##?w###', '##? ###', '#S  ##G', '#   ###', '#######');
    assert.equal(cave.status, 'partial');
    // the upper half of a door is in the way of a body too, and tells that there is a way through
    const door = plan(draw(['######', '#S?  G', '# d###', '# ####', '######'].map(row => `######|${row}|######`), { d: 'oak_door[half=upper,facing=east]' }));
    assert.deepEqual(door.look, { x: 2.5, y: 1.5, z: 1.5 });
});

// ---- large worlds ----

test('crosses a large hilly world', () => {
    const { world, ground } = largeWorld(1);
    const spot = (x, z) => ({ x: x + 0.5, y: ground(x, z) + 1, z: z + 0.5 });
    const result = planAll(world, spot(2, 2), { ...spot(97, 97), radius: 1 });
    assert.equal(result.status, 'found');
    checkMoves(world, spot(2, 2), result.moves);
});
