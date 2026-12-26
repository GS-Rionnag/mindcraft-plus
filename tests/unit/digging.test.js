import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apart, bestView, leanTo } from '../../src/body/skills/line.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimMiner } from './helpers/sim_miner.js';

// The button stays down from the first block to the last, and the view hardly moves.

/** Runs a task in a small world, and stops it after two minutes of the game. */
async function play(build, name, params, { start = {}, seed = 17, watch = () => {} } = {}) {
    const world = new SimWorld();
    build(world);
    const body = new SimMiner(world, start, () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    body.on('state', () => {
        watch(body, world);
        if (body.trace.length < 2400 || !body.has_control) return;
        body.has_control = false;
        body.emit('control', { bot: false, reason: 'input' });
    });
    try {
        return { ...await new TaskRunner(body, TASKS).run(name, params), body, world };
    } finally {
        body.stop();
    }
}
const collect = (build, type, num, options) => play(build, 'collectBlocks', { type, num }, options);
const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
const rock = w => w.fill(-6, 64, 3, 8, 70, 14, 'stone');
const walked = ({ trace }) => trace.reduce((sum, s, i) => sum + (i ? Math.hypot(s.x - trace[i - 1].x, s.z - trace[i - 1].z) : 0), 0);
const names = (body) => new Set(body.broken.map(text => text.split(',')[3]));

/** What line.js needs of a memory: everything in these places, and air around them. */
const known = (blocks, unseen = []) => ({
    get: (...at) => unseen.includes(at.join()) ? undefined : blocks[at.join()] ? { name: blocks[at.join()], top: 1 } : { name: 'air' },
});
const eye = { x: 0.5, y: 64, eye: 65.62, z: 0.5, yaw: 0, pitch: 0 };
const all = (blocks, name) => Object.keys(blocks).filter(at => blocks[at] === name).map(at => ({ at: at.split(',').map(Number), name }));

test('the crosshair goes where it has the most blocks behind each other, and not through one that is to stay', () => {
    const row = { '0,64,2': 'stone', '0,65,2': 'stone', '0,64,3': 'stone', '0,65,3': 'stone' };
    assert.ok(bestView(eye, all(row, 'stone'), known(row)).count >= 2);
    const kept = { ...row, '0,64,3': 'oak_planks', '0,65,3': 'oak_planks' };
    const view = bestView(eye, all(kept, 'stone'), known(kept));
    assert.equal(view.at[2], 2);
    // behind what was never seen, nothing is counted
    assert.equal(bestView(eye, all(row, 'stone').filter(({ at }) => at[2] === 4), known(row)), null);
    const hidden = { '0,65,2': 'stone', '0,65,4': 'stone' };
    assert.equal(bestView(eye, all(hidden, 'stone'), known(hidden, ['0,65,3'])).count, 1);
    assert.equal(bestView(eye, all(hidden, 'stone'), known(hidden)).count, 2);
});

test('nothing out of reach, or behind a block that is to stay, is aimed at', () => {
    assert.equal(bestView(eye, [{ at: [0, 65, 6], name: 'stone' }], known({ '0,65,6': 'stone' })), null);
    const wall = {};
    for (let x = -3; x <= 3; x++) for (let y = 62; y <= 68; y++) wall[[x, y, 2]] = 'glass';
    assert.equal(bestView(eye, [{ at: [0, 65, 3], name: 'stone' }], known({ ...wall, '0,65,3': 'stone' })), null);
});

test('the view does not leave the line it is on for one that is no better', () => {
    const row = { '0,65,2': 'stone', '0,65,3': 'stone' };
    const view = bestView(eye, all(row, 'stone'), known(row));
    assert.ok(apart(eye, view) < 0.01, `${apart(eye, view)}`);
});

test('the view leans to the next block only as far as the crosshair stays on this one', () => {
    const memory = known({ '0,65,2': 'stone', '3,65,2': 'stone' });
    const lean = leanTo(eye, [0, 65, 2], { yaw: -60, pitch: 0 }, memory, new Set());
    assert.ok(lean.yaw < -5 && lean.yaw > -19, `${lean.yaw}`); // the edge of it is at 18.4
});

test('a trunk is one press, with no more than the wait of the game between the blocks', async () => {
    const { status, message, body } = await collect(w => w.fill(0, 64, 2, 0, 67, 2, 'oak_log'), 'oak_log', 4);
    assert.equal(status, 'done', message);
    assert.equal(body.presses, 1);
    // once the view goes back over the empty places, where the game does not count its wait
    assert.ok(middle(body.pauses) <= 7 && Math.max(...body.pauses) <= 20, body.pauses.join(' '));
    assert.deepEqual(body.keys, []);
});

test('a stair down is dug with the button held, and the view hardly moves', async () => {
    const { status, message, body } = await play(() => {}, 'digDown', { distance: 8 });
    assert.equal(status, 'done', message);
    assert.ok(body.presses <= 2, `${body.presses} presses`);
    assert.ok(middle(body.pauses) <= 7 && Math.max(...body.pauses) <= 12, body.pauses.join(' '));
    assert.ok(body.turned / body.broken.length < 5, `${body.turned / body.broken.length} degrees a block`);
    assert.deepEqual(body.keys, []);
});

test('a tunnel goes round a corner, and nothing beside or behind it breaks', async () => {
    const build = w => {
        rock(w);
        w.fill(0, 64, 3, 0, 65, 8, 'coal_ore');
        w.fill(1, 64, 8, 5, 65, 8, 'coal_ore');
        w.fill(0, 64, 9, 0, 65, 9, 'oak_planks'); // behind the last one before the corner
        w.fill(6, 64, 8, 6, 65, 8, 'oak_planks'); // and behind the last of all
    };
    for (const { status, message, body } of await Promise.all([1, 17, 99].map(seed => collect(build, 'coal_ore', 22, { seed })))) {
        assert.equal(status, 'done', message);
        assert.deepEqual([...names(body)], ['coal_ore']);
        assert.ok(middle(body.pauses) <= 7, body.pauses.join(' '));
        assert.ok(body.presses <= 6 && Math.max(...body.pauses) < 75, `${body.presses} presses, ${body.pauses.join(' ')}`);
    }
});

test('a vein gives all of its ore, also what fell into the hole behind', async () => {
    const build = w => {
        rock(w);
        w.fill(-1, 64, 3, 1, 65, 3, 'iron_ore');
        w.fill(0, 65, 4, 1, 66, 4, 'iron_ore');
    };
    for (const { status, message, body } of await Promise.all([1, 3, 5, 1234].map(seed => collect(build, 'iron_ore', 9, { seed })))) {
        assert.equal(status, 'done', message);
        assert.deepEqual([...names(body)], ['iron_ore']);
        assert.equal(body.presses, 1);
        assert.ok(Math.max(...body.pauses) <= 20, body.pauses.join(' '));
    }
});

test('lava that shows behind a block is not dug up to', async () => {
    const build = w => {
        rock(w);
        w.fill(0, 65, 3, 0, 65, 6, 'coal_ore');
        w.set(1, 65, 5, 'lava');
    };
    const { status, body } = await collect(build, 'coal_ore', 4);
    assert.equal(status, 'failed');
    assert.deepEqual(body.broken, ['0,65,3,coal_ore', '0,65,4,coal_ore'].slice(0, body.broken.length));
    assert.deepEqual(body.keys, []);
});

test('the owner stops it between two blocks, and nothing breaks after that', async () => {
    let at_stop = null;
    const { status, body } = await play(() => {}, 'digDown', { distance: 8 }, {
        watch: (it) => {
            if (it.broken.length < 5 || !it.has_control) return;
            at_stop ??= it.broken.length;
            it.keys = [];
            it.has_control = false;
            it.emit('control', { bot: false, reason: 'input' });
        },
    });
    assert.notEqual(status, 'done');
    assert.equal(body.broken.length, at_stop);
    assert.deepEqual(body.keys, []);
});

test('sand and gravel that fall out of their place are not told as broken', async () => {
    for (const seed of [3, 17, 58]) {
        const { status, message, body } = await collect(w => w.fill(-1, 64, 3, 1, 66, 4, 'gravel'), 'gravel', 8, { seed });
        assert.equal(status, 'done', message);
        assert.match(message, new RegExp(`broke ${body.broken.length} blocks`), `it broke ${body.broken.length}`);
    }
});

test('it looks for more from in front of the hole that an ore left, and does not walk round the wall for that', async () => {
    const { message, body } = await collect(w => {
        w.fill(-3, 64, 4, 3, 67, 4, 'stone');
        w.set(1, 66, 4, 'iron_ore');
    }, 'iron_ore', 2);
    assert.match(message, /1 iron_ore arrived/);
    assert.ok(body.trace.every(({ z }) => z < 4), 'it went behind the wall');
});

test('a tunnel that was filled up again since is dug to its end, though the way round the corner is remembered as empty', async () => {
    const world = new SimWorld();
    const body = new SimMiner(world, {}, () => 0.4);
    const runner = new TaskRunner(body, TASKS);
    const results = [];
    try {
        for (let i = 0; i < 3; i++) {
            rock(world);
            world.fill(0, 64, 3, 0, 65, 8, 'coal_ore');
            world.fill(1, 64, 8, 5, 65, 8, 'coal_ore');
            Object.assign(body.player.pos, { x: 0.5, y: 64, z: 0.5 });
            Object.assign(body, { yaw: 0, pitch: 10, aim: null, lying: [] });
            await body.nextState();
            results.push(await runner.run('collectBlocks', { type: 'coal_ore', num: 22 }));
        }
    } finally {
        body.stop();
    }
    assert.deepEqual(results.map(({ status }) => status), ['done', 'done', 'done'], results.at(-1).message);
});

test('ten blocks whose drops fall into a deep cave do not end it when there are others', async () => {
    const build = w => {
        w.fill(-2, 50, 1, 2, 62, 2, 'air');
        w.fill(-2, 63, 1, 2, 63, 2, 'stone'); // the roof of it
        w.fill(-3, 64, 7, 3, 65, 9, 'stone');
    };
    for (const seed of [1, 2, 3]) {
        const { status, message } = await collect(build, 'cobblestone', 10, { seed });
        assert.equal(status, 'done', message);
    }
});

test('ore that somebody else took is not dug at and does not count', async () => {
    const build = w => {
        rock(w);
        w.fill(-1, 64, 3, 1, 66, 3, 'iron_ore');
    };
    for (const seed of [1, 2]) {
        let taken = 0;
        const watch = (body, world) => {
            if (body.broken.length < 2 || taken) return;
            for (const x of [-1, 0, 1]) if (world.kind(x, 66, 3).seen.name === 'iron_ore') taken++, world.set(x, 66, 3, 'air');
        };
        const { message, body } = await collect(build, 'iron_ore', 9, { seed, watch });
        assert.ok(taken);
        assert.equal(body.broken.length, 9 - taken, message);
        assert.match(message, new RegExp(`broke ${9 - taken} blocks`));
        assert.doesNotMatch(message, /Drops lie/);
    }
});

test('a drop that came down elsewhere than where it was last seen in the air is fetched when it shows', async () => {
    const build = w => {
        w.fill(0, 64, 3, 0, 69, 3, 'oak_log');
        w.fill(-1, 64, 3, -1, 64, 4, 'stone');
    };
    // of 48, those where it turned all the way round before it went for one that lay in view
    let turned = 0;
    for (const seed of [13, 32, 42, 44]) {
        const { status, message, body } = await collect(build, 'oak_log', 6, { seed, watch: body => body.tool = 2 });
        assert.equal(status, 'done', message);
        turned += body.turned;
    }
    assert.ok(turned < 4000, `turned ${turned}`);
});

test('where trees touch it goes back to a trunk that it began, and looks for one behind leaves', async () => {
    const oak = (w, x, z, logs) => {
        w.fill(x - 2, logs + 61, z - 2, x + 2, logs + 62, z + 2, 'oak_leaves');
        w.fill(x - 1, logs + 63, z - 1, x + 1, logs + 64, z + 1, 'oak_leaves');
        w.fill(x, 64, z, x, logs + 63, z, 'oak_log');
    };
    const build = w => {
        oak(w, 4, 6, 4);
        oak(w, 8, 7, 5);
        oak(w, 5, 10, 4);
    };
    // the first two left a trunk they had begun, and the others never saw the third one
    for (const seed of [1, 2, 19, 24]) {
        const { status, message } = await collect(build, 'wood', 10, { seed });
        assert.equal(status, 'done', `seed ${seed}: ${message}`);
    }
});

test('leaves that somebody put there are not cut open to look for a trunk', async () => {
    const built = {
        'a hedge': w => w.fill(5, 64, 1, 6, 65, 8, 'oak_leaves'),
        'a high hedge': w => w.fill(5, 64, 1, 7, 67, 8, 'oak_leaves'),
        'a roof on walls': w => {
            w.fill(5, 64, 3, 9, 66, 7, 'oak_planks');
            w.fill(6, 64, 4, 8, 66, 6, 'air');
            w.fill(5, 64, 5, 5, 65, 5, 'air');
            w.fill(5, 67, 3, 9, 69, 7, 'oak_leaves');
        },
        'a garden with a hedge round it': w => {
            w.fill(-6, 64, -4, 8, 65, 9, 'oak_leaves');
            w.fill(-5, 64, -3, 7, 65, 8, 'air');
            w.fill(0, 64, 4, 0, 67, 4, 'oak_log');
        },
        'a roof on posts': w => {
            for (const [x, z] of [[5, 3], [9, 3], [5, 7], [9, 7]]) w.fill(x, 64, z, x, 65, z, 'cobblestone_wall');
            w.fill(5, 66, 3, 9, 66, 7, 'oak_leaves');
        },
        'a thick roof on posts': w => {
            for (const [x, z] of [[5, 3], [9, 3], [5, 7], [9, 7]]) w.fill(x, 64, z, x, 65, z, 'oak_fence');
            w.fill(5, 66, 3, 9, 67, 7, 'oak_leaves');
        },
        'a high hedge one step down': w => {
            w.fill(4, 63, -20, 20, 63, 20, 'air');
            w.fill(5, 63, 1, 7, 66, 8, 'oak_leaves');
        },
        'a hedge 3 high one step down': w => {
            w.fill(4, 63, -20, 20, 63, 20, 'air');
            w.fill(5, 63, 1, 6, 65, 8, 'oak_leaves');
        },
        'a hedge on the lawn, seen from a raised bed': w => {
            w.fill(-3, 64, 2, 3, 64, 6, 'grass_block');
            w.fill(0, 68, 4, 0, 68, 4, 'oak_log');
            w.fill(-7, 64, 10, 7, 66, 10, 'oak_leaves');
        },
        'a hedge right behind a low wall': w => {
            w.fill(-8, 64, 8, 8, 64, 8, 'cobblestone');
            w.fill(-8, 64, 9, 8, 66, 9, 'oak_leaves');
        },
        'a hedge a step behind a low wall': w => {
            w.fill(-8, 64, 7, 8, 64, 7, 'cobblestone');
            w.fill(-8, 64, 9, 8, 66, 9, 'oak_leaves');
        },
        'a curtain under a beam': w => {
            for (const z of [1, 8]) w.fill(5, 64, z, 5, 67, z, 'spruce_log');
            w.fill(5, 67, 2, 5, 67, 7, 'spruce_log axis=z');
            w.fill(5, 65, 2, 5, 66, 7, 'oak_leaves');
        },
    };
    for (const [what, build] of Object.entries(built)) for (const seed of [1, 2, 3]) {
        const { status, body } = await collect(w => {
            w.fill(0, 64, 4, 0, 67, 4, 'oak_log');
            build(w);
        }, 'oak_log', 8, { seed });
        assert.equal(status, 'failed', what);
        assert.ok(walked(body) < 15, `${what}: walked ${walked(body)}`);
        assert.deepEqual(body.broken.filter(text => !text.endsWith('oak_log')), [], what);
    }
});

test('a bent tree is one tree: it does not look up each of its columns again', async () => {
    const acacia = (w, x, z) => {
        w.fill(x, 64, z, x, 66, z, 'acacia_log');
        for (const [dx, y] of [[1, 67], [2, 68], [2, 69], [-1, 66], [-2, 67]]) w.set(x + dx, y, z, 'acacia_log');
        w.fill(x, 70, z - 2, x + 4, 70, z + 2, 'acacia_leaves');
        w.fill(x + 1, 71, z - 1, x + 3, 71, z + 1, 'acacia_leaves');
        w.fill(x - 4, 68, z - 1, x - 1, 68, z + 1, 'acacia_leaves');
    };
    for (const seed of [1, 2, 3, 4]) {
        let nodded = 0;
        let before = null;
        const { status, message } = await collect(w => {
            for (const [x, z] of [[2, 6], [2, 17], [13, 6]]) acacia(w, x, z);
        }, 'wood', 16, { seed, watch: ({ pitch }) => {
            nodded += Math.abs(pitch - (before ?? pitch));
            before = pitch;
        } });
        assert.equal(status, 'done', message);
        assert.ok(nodded < 1100, `seed ${seed}: up and down ${nodded.toFixed(0)}`);
    }
});

test('leaves over a cliff, a lake or lava are left alone', async () => {
    for (const over of ['air', 'water', 'lava']) {
        const { body } = await collect(w => {
            w.fill(0, 64, 4, 0, 68, 4, 'oak_log');
            w.fill(4, 40, -10, 14, 63, 20, 'air');
            if (over !== 'air') w.fill(4, 58, -10, 14, 63, 20, over);
            w.fill(5, 65, 2, 9, 68, 6, 'oak_leaves');
        }, 'wood', 10, { seed: 1 });
        assert.ok(walked(body) < 20, `${over}: walked ${walked(body).toFixed(0)}`);
        assert.ok(body.trace.every(({ y }) => y > 63.5), over);
    }
});

test('a block that breaks fast counts also when the view was still on its way to it', async () => {
    // the first look at these is a little off, and it breaks during the second
    for (const [x, z] of [[-3, 6], [6, 5], [0, 6], [2, 4], [5, 4], [0, 7], [-5, 3], [-4, 8]]) {
        const { status, message, body } = await collect(w => {
            w.fill(x, 64, z, x, 66, z, 'stone');
            w.set(x, 67, z, 'iron_ore');
        }, 'iron_ore', 1, { watch: body => body.tool = 4.5 });
        assert.equal(status, 'done', `${x} ${z}: ${message}`);
        assert.equal(body.broken.length, 1);
    }
});

test('sand falls into the crosshair, and what is behind it stays', async () => {
    let turned = 0; // until the last one broke
    const watch = (body) => { if (body.broken.length !== body.had) [body.had, turned] = [body.broken.length, body.turned]; };
    const column = await collect(w => w.fill(0, 64, 3, 0, 69, 3, 'sand'), 'sand', 6, { start: { x: 0.8 }, watch });
    assert.equal(column.status, 'done', column.message);
    assert.equal(column.body.presses, 1);
    assert.ok(turned < 40, `turned ${turned.toFixed(0)}`); // block by block from the top it was over 100
    const wall = await collect(w => {
        w.fill(-2, 64, 4, 2, 67, 4, 'sand');
        w.fill(-3, 64, 5, 3, 68, 5, 'oak_planks');
    }, 'sand', 12);
    assert.equal(wall.status, 'done', wall.message);
    assert.deepEqual([...names(wall.body)], ['sand']);
});

test('sand that it stands on when all else is fetched is dug from beside it', async () => {
    // with answers a tick late it climbs on the last one for a drop, in 4 of these
    for (let seed = 1; seed <= 12; seed++) {
        const world = new SimWorld();
        world.fill(0, 64, 4, 0, 66, 4, 'sand');
        let next = seed;
        const body = new SimMiner(world, { x: 0.5 + (seed % 4) * 0.2 }, () => (next = (next * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
        for (const name of ['partOf', 'blocksAt']) {
            const ask = body[name].bind(body);
            body[name] = async (...params) => {
                const answer = await ask(...params);
                await body.nextState();
                return answer;
            };
        }
        try {
            const { status, message } = await new TaskRunner(body, TASKS).run('collectBlocks', { type: 'sand', num: 3 });
            assert.equal(status, 'done', `seed ${seed}: ${message}`);
        } finally {
            body.stop();
        }
    }
});
