import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { REACTION_TICKS } from '../../src/body/human.js';
import { Meetings, roomBeside } from '../../src/body/meetings.js';
import { ClientModes, Reflexes } from '../../src/body/reflexes.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { isCreature, useVersion } from '../../src/utils/mcdata.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimFight } from './helpers/sim_fight.js';

// Scenes with orders as a model would write them, played by a simulated player. What was chosen is told by the lines for the owner.

// time to think goes by with what is done and not with how busy the machine is, as in travel.test.js
let clock = 0;
performance.now = () => clock += 0.2;

useVersion('26.1');
const SWORD = [{ slot: 0, name: 'iron_sword', count: 1 }];
const at = (type, x, z, more) => ({ type, x, z, ...more });
const goal = (z) => ({ target: { block_loc: [0, 64, z] }, closeness: 1 });
const me = { name: 'tester' };
const FENCE = [-1.4, 0, 1.4, 2.8].map(x => at('zombie', x, 9)); // too many to slip past
const errors = [];

function seeded(seed = 7) {
    return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}
beforeEach(() => {
    mock.timers.enable({ apis: ['Date'], now: 1.7e12 });
    mock.method(Math, 'random', seeded());
    errors.length = 0;
    mock.method(console, 'error', (...text) => { if (!/ExperimentalWarning/.test(text[0])) errors.push(text.join(' ')); });
});
afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
    assert.deepEqual(errors, []);
});

/** Stands there for so many states. */
async function stay(ctx, { states }) {
    for (let i = 0; i < states; i++) await ctx.nextState();
    ctx.log('You stood there.');
}

/** A player with orders among creatures: gives {body, runner, meetings, lines, told} to fn. */
async function among(mobs, orders, fn, { items = SWORD, health, tasks = {}, folder, ownerSaid, world = new SimWorld(), start = {}, seed = 3 } = {}) {
    const body = new SimFight(world, start, { items, mobs, health, random: seeded(seed), clock: () => mock.timers.tick(50) });
    const reflexes = new Reflexes(body, new ClientModes());
    const runner = new TaskRunner(body, { ...TASKS, stay: { run: stay }, ...tasks }, reflexes);
    const lines = [], told = [];
    const meetings = new Meetings(runner, { isKind: isCreature, show: line => lines.push(line), folder });
    runner.on('reflex', text => told.push(text));
    if (orders) {
        const { ok, text } = meetings.write(me.name, orders, ownerSaid);
        assert.ok(ok, text);
    }
    try {
        await fn({ body, runner, reflexes, meetings, lines, told });
    } finally {
        body.stop();
    }
}
const walks = ({ runner }, to = 25) => runner.run('goTo', goal(to), me);

// ---- what is chosen is done ----

test('kill: it is fought, the walk goes on, and the owner sees one line', () => among([at('zombie', 0.5, 14)], 'zombie: kill, leave at 6', async (t) => {
    const { status, message } = await walks(t);
    assert.equal(status, 'done', message);
    assert.match(message, /You killed a zombie on the way/);
    assert.ok(t.body.state.z > 23);
    assert.equal(t.lines.length, 1);
    assert.match(t.lines[0], /^zombie \d+ ahead: kill \(order\)$/);
}));

test('ignore: it walks on and hits nobody, and is told what that cost', () => among(FENCE, 'enemy: ignore, leave never', async (t) => {
    const { status, message } = await walks(t);
    assert.equal(status, 'done', message);
    assert.equal(t.body.strikes, 0);
    assert.ok(t.body.health < 20);
    // how far it is when that one hits depends on the clock of the planner, so it may be just out of view
    assert.match(message, /(A zombie|Something unseen) hit you: 1\d of 20 health left\. Your order is to ignore it, so goTo goes on\./);
    assert.match(t.lines[0], /^4 zombies \d+ ahead: ignore \(order\)$/);
    const more = t.lines.slice(1); // and then the owner reads that too, once
    assert.ok(more.length <= (/Something unseen/.test(message) ? 1 : 0) && more.every(line => /^something unseen .*: ignore \(order\)$/.test(line)), t.lines.join());
}));

test('a job that waits at two places at once has one fight, and not the same one twice', () => {
    const two = { run: (ctx) => Promise.all([stay(ctx, { states: 60 }), stay(ctx, { states: 60 })]) };
    return among([at('zombie', 0.5, 8)], 'zombie: kill, leave at 6', async (t) => {
        let fights = 0;
        const { _kill } = t.reflexes;
        t.reflexes._kill = (...args) => { fights++; return _kill.apply(t.reflexes, args); };
        const { status, message } = await t.runner.run('two', {}, me);
        assert.equal(status, 'done', message);
        assert.equal(message.match(/You killed a zombie/g)?.length, 1, message);
        assert.equal(fights, 1);
    }, { tasks: { two } });
});

test('leave at 10: it gets away at that health, whatever was chosen', async () => {
    for (const what of ['kill', 'ignore']) {
        await among(FENCE, `zombie: ${what}, leave at 10`, async (t) => {
            const { status, message } = await walks(t, 60);
            assert.equal(status, 'failed', message);
            assert.match(message, /Your health was down to 10, so you got away[^]*So you broke off goTo/, what);
            assert.ok(t.body.health <= 11 && t.body.health > 0, `${what}: ${t.body.health}`);
        }, { items: [], health: what === 'kill' ? 14 : 13 });
    }
});

test('away: it gets clear without a blow, the task ends, and it does not run on for ever', () => among([at('zombie', 0.5, 14)], 'zombie: away, leave at 6', async (t) => {
    const { status, message } = await walks(t);
    assert.equal(status, 'failed');
    assert.match(message, /You got away from a zombie.*So you broke off goTo/s);
    assert.equal(t.body.strikes, 0);
    const { lines } = t;
    for (let i = 0; i < 20; i++) await t.body.nextState();
    assert.equal(t.runner.current, null, 'it stands there clear of it');
    assert.equal(lines.length, 1);
}));

test('while it gets away nothing else is chosen, though they are in view and beyond 16 blocks for a moment', () => among([at('spider', 0.5, 9), at('spider', 2, 10)], 'enemy: ignore, leave at 10', async (t) => {
    t.body._sees = ({ hidden }) => !hidden;
    const { status, message } = await walks(t, 60);
    assert.equal(status, 'failed', message);
    assert.equal(t.lines.filter(line => /away/.test(line)).length, 1, t.lines.join());
    assert.match(t.lines.at(-1), /away, health/);
}, { items: [], health: 11 }));

test('an arrow by one that is not in view: the order for enemies counts for it too', () => among([at('skeleton', 0.5, -9, { hidden: true })], 'enemy: ignore, leave never', async (t) => {
    const { log } = await t.runner.run('stay', { states: 160 }, me).then(({ message }) => ({ log: message }));
    assert.match(log, /unseen hit you.*Your order is to ignore it/s);
    assert.doesNotMatch(log, /no order that fits/);
}));

test('an arrow that hit on the way out is no reason to get away once more when it is clear', () => among([at('skeleton', 0.5, 9)], 'enemy: away, leave at 10', async (t) => {
    const { body, runner, meetings, lines } = t;
    let last = 0;
    const shoot = () => {
        last = body.hurt_at = body.ticks;
        body.hurt = { count: body.hurt.count + 1, from: 0, kind: 'arrow' };
    };
    // one far off, and the last while it looks back to see whether it is clear
    body.on('state', () => {
        const { x, z } = body.player.pos;
        if (meetings.busy_since && !last && Math.hypot(x - 0.5, z - 9) > 14) shoot();
        else if (last && body.ticks === last + 50 && body.hurt.count === 1) shoot();
    });
    const done = meetings._done.bind(meetings);
    meetings._done = (choice, result) => { meetings.ended ??= result; body.mobs[0].gone = true; done(choice, result); };
    await walks(t);
    await runner.run('stay', { states: 60 }, me);
    assert.deepEqual([meetings.ended.why, body.hurt.count], ['away', 2]);
    assert.equal(lines.length, 1, lines.join());
}, { health: 9 }));

// ---- nobody has said anything ----

test('no orders at all: the job goes on, nothing is chosen, and the report says what hit it', () => among(FENCE, null, async (t) => {
    const news = [];
    t.runner.on('news', text => news.push(text));
    const { status, message } = await walks(t);
    assert.equal(status, 'done', message);
    assert.equal(t.body.strikes, 0);
    assert.deepEqual(t.lines, []);
    assert.match(message, /A zombie hit you: 17 of 20 health left\. You have no order that fits it, so goTo goes on\./);
    assert.equal(news.length, 1);
    const stood = await t.runner.run('stay', { states: 100 }, me);
    assert.match(stood.message, /(A zombie|Something unseen) hit you \d times in all, which cost \d+ health\./);
    assert.equal(t.body.strikes, 0);
}));

test('an order for another kind is none for this one', () => among(FENCE, 'skeleton: kill, leave at 5', async (t) => {
    const { status, message } = await walks(t);
    assert.equal(status, 'done');
    assert.equal(t.body.strikes, 0);
    assert.match(message, /no order that fits it/);
}));

test('hit from behind while it stays in one place: told as unseen, and dealt with when there is an order for that', async () => {
    const behind = [at('zombie', 0.5, -5)];
    await among(behind, 'zombie, within 5 blocks: kill, leave at 5', async (t) => {
        const { status, message } = await t.runner.run('stay', { states: 160 }, me);
        assert.equal(status, 'done');
        assert.match(message, /Something unseen hit you: 17 of 20 health left\. You have no order that fits it, so stay goes on\./);
        assert.equal(t.body.strikes, 0, 'it does not know what it is');
    });
    for (const who of ['unseen attacker', 'enemy']) {
        await among(behind, `${who}: kill, leave at 5`, async (t) => {
            const { status, message } = await t.runner.run('stay', { states: 300 }, me);
            assert.equal(status, 'done', message);
            assert.match(message, /You killed a zombie/, who);
            assert.match(t.lines[0], /^something unseen behind: kill \(order\)$/);
        });
    }
});

// ---- which order counts ----

test('ten zombies give one decision', () => among(Array.from({ length: 10 }, (_, i) => at('zombie', -7 + i * 1.5, 15 + i % 3)), '3 or more zombies: away, leave at 6\nzombie: kill, leave at 6', async (t) => {
    await walks(t);
    assert.equal(t.lines.length, 1, t.lines.join('\n'));
    assert.match(t.lines[0], /^\d+ zombies \d+ ahead: away \(order\)$/);
}));

test('another that comes a moment after the first is a decision of its own, with its line', () => among([at('zombie', 0.5, 12), at('zombie', 0.5, 40, { speed: 0 })], 'zombie: kill, leave at 6', async (t) => {
    const { status, message } = await walks(t, 50);
    assert.equal(status, 'done', message);
    assert.equal(t.lines.length, 2, t.lines.join());
}));

test('another kind that comes to it gets its line, though the same is done about it', () => among([at('zombie', 0.5, 12, { speed: 0 }), at('skeleton', 0.5, 45)], 'enemy: ignore, leave never', async (t) => {
    await walks(t, 50);
    assert.deepEqual(t.lines.slice(0, 2).map(line => line.split(' ')[0]), ['zombie', 'skeleton'], t.lines.join());
}));

test('after it gave the controls back, the next job begins afresh: a line and a meeting, though the order is the same', () => among([at('zombie', 0.5, 23, { speed: 0 })], 'enemy: ignore, leave never', async (t) => {
    const { body, runner, meetings, lines } = t;
    await runner.run('stay', { states: 20 }, me);
    assert.equal(lines.length, 1);
    await runner.release(me);
    for (let i = 0; i < 120; i++) await body.nextState();
    await runner.run('stay', { states: 20 }, me);
    assert.equal(lines.length, 2, lines.join());
    assert.ok(meetings.meeting);
}));

// a meeting used to go on over the pause, and a kind that was told of in it was not told of again
test('a short pause without the controls is the end of the meeting: a job after it tells of all that is there', () => among([at('zombie', 0.5, 23, { speed: 0 }), at('spider', 3.5, 23, { speed: 0 })], 'enemy: ignore, leave never', async (t) => {
    const { body, runner, meetings, lines } = t;
    await runner.run('stay', { states: 20 }, me);
    assert.equal(lines.length, 1);
    await runner.release(me);
    for (let i = 0; i < 20; i++) await body.nextState();
    await runner.run('stay', { states: 20 }, me);
    assert.equal(lines.length, 2, lines.join());
    assert.equal(lines[1], lines[0]);
    assert.equal(meetings.last.over, 'the controls were given back');
}));

// ---- see-all ----

const WALL = () => {
    const world = new SimWorld();
    world.fill(-12, 64, 8, 12, 68, 8, 'stone');
    return world;
};
function switchTo(body, see_all) {
    Object.assign(body, { sees_all: see_all, vision_id: (body.vision_id ?? 0) + 1 });
    body.emit('vision', { see_all, id: body.vision_id });
}

test('with see-all nothing is done about one behind a wall, and all the same as in sight about one that is not', async () => {
    for (const [world, lines] of [[WALL(), 0], [new SimWorld(), 1]]) {
        await among([at('zombie', 0.5, 12, { speed: 0 })], 'zombie: ignore, leave never', async (t) => {
            switchTo(t.body, true);
            await t.runner.run('stay', { states: 60 }, me);
            assert.ok(t.body.memory.entities.length, 'it knows of it');
            assert.equal(t.lines.length, lines, t.lines.join());
        }, { world });
    }
});

test('what see-all knew of creatures ends with it: no meeting, no order and no word of it is left in sight', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'meetings-'));
    const written = (name) => existsSync(path.join(folder, name)) ? readFileSync(path.join(folder, name), 'utf8') : '';
    try {
        await among([at('zombie', 0.5, 12, { speed: 0 })], 'zombie: ignore, leave never', async (t) => {
            const { body, runner, meetings, told } = t;
            const stays = () => runner.run('stay', { states: 40 }, me);
            await stays();
            assert.ok(meetings.meeting);
            switchTo(body, true);
            assert.equal(meetings.meeting, null);
            assert.equal(written('meetings.jsonl').trim().split('\n').length, 1, 'that of sight is written down');
            assert.equal(meetings.text(me.name), '1. zombie: ignore, leave never', 'see-all begins with the orders there are');
            const before = written('orders.json');
            meetings.write(me.name, 'zombie: ignore, leave never (one is in the cave)');
            await stays();
            assert.ok(meetings.meeting?.see_all);
            meetings._over('they were gone');
            assert.match(written('see_all/meetings.jsonl'), /cave/);
            await stays();
            told.length = 0;
            switchTo(body, false);
            await stays();
            assert.equal(meetings.text(me.name), '1. zombie: ignore, leave never');
            assert.equal(written('orders.json'), before);
            assert.doesNotMatch(written('meetings.jsonl') + told.join(), /cave/);
        }, { folder });
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});

test('the number counts: one is fought, and two are run from', async () => {
    const orders = '2 or more zombies: away, leave at 6\none zombie: kill, leave at 6';
    await among([at('zombie', 0.5, 14)], orders, async (t) => { await walks(t); assert.match(t.lines[0], /: kill/); });
    await among([at('zombie', 0.5, 14), at('zombie', 2, 14)], orders, async (t) => { await walks(t); assert.match(t.lines[0], /^2 zombies.*: away/); });
});

test('the upper line goes first when two want something done at once', async () => {
    const mobs = [at('zombie', -2, 13), at('spider', 3, 13)];
    await among(mobs, 'spider: kill, leave at 4\nzombie: away, leave at 4', async (t) => {
        await walks(t);
        assert.match(t.lines[0], /^spider.*: kill/);
        assert.match(t.lines[1], /^zombie.*: away/);
    });
    await among(mobs, 'zombie: away, leave at 4\nspider: kill, leave at 4', async (t) => {
        await walks(t);
        assert.match(t.lines[0], /^zombie.*: away/);
    });
});

test('health counts, also in the middle of a fight', () => among(FENCE, 'health up to 12: away, leave at 2\nzombie: kill, leave at 2', async (t) => {
    const { status, message } = await walks(t);
    assert.equal(status, 'failed', message);
    assert.match(t.lines[0], /: kill/);
    assert.match(t.lines.at(-1), /: away \(order\)/);
    assert.match(message, /g[eo]t away/);
}, { items: [], health: 16 }));

test('how near it is counts, and whether it comes', async () => {
    await among([at('zombie', 0.5, 20, { still: true, speed: 0 })], 'zombie, not coming nearer: ignore, leave at 6\nzombie: kill, leave at 6', async (t) => {
        await t.runner.run('stay', { states: 60 }, me);
        assert.deepEqual(t.lines.map(line => line.split(': ')[1]), ['ignore (order)']);
    });
    await among([at('zombie', 0.5, 20)], 'zombie, more than 8 blocks away: ignore, leave at 6\nzombie: kill, leave at 6', async (t) => {
        await t.runner.run('stay', { states: 260 }, me);
        assert.deepEqual(t.lines.map(line => line.split(': ')[1]), ['ignore (order)', 'kill (order)']);
        assert.match(t.lines[1], /zombie [78] ahead/);
    });
});

test('one that is fought is fought on, though it no longer comes nearer when it is knocked back', () => among([at('zombie', 0.5, 12)], 'zombie, coming nearer: kill, leave at 6\nzombie: ignore, leave at 6', async (t) => {
    const { message } = await t.runner.run('stay', { states: 260 }, me);
    assert.match(message, /You killed a zombie/);
    assert.deepEqual(t.lines.map(line => line.split(': ')[1]).filter(line => line.startsWith('kill')).length, 1);
}));

test('on the way it is another order than when it stays there', async () => {
    const orders = 'zombie, on the way: ignore, leave at 6\nzombie, staying here: kill, leave at 6';
    await among([at('zombie', 4, 16)], orders, async (t) => {
        await walks(t);
        assert.match(t.lines[0], /: ignore/);
        assert.equal(t.body.strikes, 0);
    });
    await among([at('zombie', 0.5, 14)], orders, async (t) => {
        await t.runner.run('stay', { states: 260 }, me);
        assert.match(t.lines[0], /: kill/);
    });
});

test('burning, baby and grown', () => among([at('zombie', 0.5, 10, { baby: true, speed: 0 }), at('zombie', 3, 10, { speed: 0 })], 'baby zombie: ignore, leave never\ngrown zombie: kill, leave at 5', async (t) => {
    await t.runner.run('stay', { states: 200 }, me);
    assert.deepEqual([...new Set(t.body.hits.map(({ id }) => id))], [101]);
    const zombie = { ...t.body.memory.entity(100), burning: true, away: 5 };
    const { rows } = { rows: t.meetings.book.orders.get(me.name).rows };
    assert.equal(rows.length, 2);
    t.meetings.write(me.name, 'zombie, burning: ignore, leave never\nzombie: kill, leave at 5');
    const creatures = [{ ...zombie, is: { burning: true } }, { ...zombie, id: 5, is: { burning: false } }];
    t.meetings._sort(t.meetings.book.orders.get(me.name).rows, creatures, t.body.state);
    assert.deepEqual(creatures.map(({ row }) => row.do[0]), ['ignore', 'kill']);
}));

test('nothing is chosen quicker than a person can', () => among([at('zombie', 0.5, 14)], 'zombie: kill, leave at 6', async (t) => {
    let seen = null, chosen = null;
    t.body.on('state', () => {
        if (t.body.memory.entities.length && t.body.has_control) seen ??= t.body.ticks;
        if (t.lines.length) chosen ??= t.body.ticks;
    });
    await walks(t);
    assert.ok(chosen - seen >= REACTION_TICKS - 1, `${chosen - seen} ticks`);
}));

// ---- when it is not possible ----

test('one that cannot be got to is not begun with again and again, and the job goes on', () => {
    const world = new SimWorld();
    world.fill(-3, 64, 12, 3, 66, 18, 'stone');
    world.fill(-1, 64, 14, 1, 66, 16, 'air');
    // it is seen, though nothing leads there, as over a wall
    return among([at('zombie', 0.5, 15.5, { speed: 0, damage: 0 })], 'zombie: kill, else ignore, leave at 6', async (t) => {
        const { status, message } = await t.runner.run('stay', { states: 300 }, me);
        assert.equal(status, 'done', message);
        assert.match(message, /You did not get the zombie/);
        assert.match(t.lines[0], /: kill/);
        assert.ok(t.lines.length <= 2, t.lines.join('\n'));
    }, { world });
});

test('no way out: away fails, and the next choice of the line is taken', () => {
    const world = new SimWorld();
    for (const [x1, z1, x2, z2] of [[-2, -2, 2, -2], [-2, 6, 2, 6], [-2, -1, -2, 5], [2, -1, 2, 5]]) world.fill(x1, 64, z1, x2, 66, z2, 'stone');
    return among([at('zombie', 0.5, 4.5)], 'zombie: away, else kill, leave never', async (t) => {
        const { message } = await t.runner.run('stay', { states: 400 }, me);
        assert.deepEqual(t.lines.map(line => line.split(': ')[1]).slice(0, 2), ['away (order)', 'kill (order)'], message);
        assert.match(message, /You killed a zombie/);
    }, { world });
});

test('hit and round go to a task that takes them, and are passed over where none does', async () => {
    const got = [];
    const passes = { run: async (ctx) => { for (let i = 0; i < 40; i++) { await ctx.nextState(); if (ctx.choice) got.push([ctx.choice.do, ...ctx.choice.ids].join()); } }, passes: ['round', 'hit'] };
    await among([at('zombie', 0.5, 12, { speed: 0 })], 'zombie: round, else kill, leave at 6', async (t) => {
        assert.deepEqual(t.meetings.offered, ['kill', 'away', 'ignore', 'hit', 'round']);
        await t.runner.run('stroll', {}, me);
        assert.match(t.lines[0], /: round \(order\)/);
        assert.deepEqual([...new Set(got)], ['round,100']);
        assert.equal(t.body.strikes, 0);
        await t.runner.run('stay', { states: 160 }, me);
        assert.match(t.lines[1], /: kill \(order\)/);
    }, { tasks: { stroll: passes } });
});

// ---- creepers ----

test('a creeper is got away from by itself, unless a line speaks of one that hisses', async () => {
    const creeper = [at('creeper', 0.5, 7, { swell: 5 })];
    await among(creeper, 'creeper: ignore, leave never', async (t) => {
        const { message } = await walks(t);
        assert.match(message, /A creeper was about to blow up/);
    });
    await among(creeper, 'creeper, hissing: ignore, leave never', async (t) => {
        const { message } = await walks(t);
        assert.doesNotMatch(message, /A creeper was about to blow up/);
        assert.match(t.lines[0], /creeper.*: ignore/);
    });
});

// ---- whom it is not about ----

test('players, pets, villagers and the named are left out, unless the owner named them', async () => {
    const mobs = [at('player', 0.5, 8), at('wolf', 3, 8), at('villager', -3, 8), at('zombie', -5, 9, { name_tag: 'Bob', speed: 0 })];
    await among(mobs, 'enemy: kill, leave at 5\nzombie: kill, leave at 5\nwolf: kill, leave at 5\nentity 100: kill, leave at 5', async (t) => {
        await t.runner.run('stay', { states: 80 }, me);
        assert.deepEqual(t.lines, []);
        assert.deepEqual(t.body.hits, []);
    });
    await among(mobs, 'player Steve: kill, leave at 5', async (t) => {
        await t.runner.run('stay', { states: 120 }, me);
        assert.match(t.lines[0], /^player 8 ahead: kill/);
        assert.deepEqual([...new Set(t.body.hits.map(({ id }) => id))], [100]);
    }, { ownerSaid: word => word === 'Steve' });
    await among(mobs, 'pet: kill, leave at 5', async (t) => {
        await t.runner.run('stay', { states: 120 }, me);
        assert.deepEqual([...new Set(t.body.hits.map(({ id }) => id))], [101]);
    }, { ownerSaid: word => word === 'pet' });
});

test('one with a name is not hit back either, in a fight with others or when it comes from behind', async () => {
    const orders = 'enemy: kill, leave at 3\nunseen attacker: kill, leave at 3';
    for (const mobs of [[at('zombie', 0.5, 4, { name_tag: 'Bob', damage: 1 }), at('zombie', 1.5, 7)], [at('zombie', 0.5, -3, { name_tag: 'Bob', damage: 1 })]]) {
        await among(mobs, orders, async (t) => {
            const { message } = await t.runner.run('stay', { states: 120 }, me);
            assert.match(message, /hit you/);
            assert.deepEqual(t.body.hits.filter(({ id }) => id === 100), [], message);
        });
    }
});

// ---- between jobs, and who has the say ----

test('orders hold between two jobs, and what was done then is told', () => among([at('zombie', 0.5, 18)], 'zombie, within 10 blocks: kill, leave at 6', async (t) => {
    await t.runner.run('goTo', goal(3), me);
    while (!t.told.length) await t.body.nextState();
    assert.match(t.told[0], /You killed a zombie/);
    assert.equal(t.lines.length, 1);
    assert.equal((await t.runner.run('goTo', goal(6), me)).status, 'done');
}));

test('without control nothing is chosen, and nothing is done', () => among([at('zombie', 0.5, 6)], 'zombie: kill, leave at 6', async (t) => {
    for (let i = 0; i < 100; i++) await t.body.nextState();
    assert.ok(t.body.health < 20, 'it was hit');
    assert.deepEqual([t.lines, t.body.strikes, t.runner.current, t.body.has_control], [[], 0, null, false]);
}));

test('the owner takes over at any moment: nothing old is done after that, and the orders are still there', async () => {
    for (let round = 0; round < 20; round++) {
        await among([at('zombie', 0.5, 9), at('zombie', 2, 11)], 'zombie: kill, leave at 6', async (t) => {
            const { body, runner, reflexes, lines } = t;
            const stop_at = 8 + round * 7;
            body.on('state', () => {
                if (body.ticks !== stop_at) return;
                body.keys = [];
                body.has_control = false;
                body.emit('control', { bot: false, reason: 'input' });
            });
            const { status, by } = await walks(t);
            assert.deepEqual([status, by], ['interrupted', 'owner'], `round ${round}`);
            const strikes = body.strikes, told = lines.length;
            const asked = ['hold', 'select', 'aimAt', 'aimAlong', 'aimAtCreature', 'takeControl'].map(name => mock.method(body, name));
            for (let i = 0; i < 40; i++) await body.nextState();
            assert.deepEqual(asked.map(({ mock: { callCount } }) => callCount.call(asked[0].mock)), [0, 0, 0, 0, 0, 0]);
            assert.deepEqual([body.strikes, lines.length, reflexes.choice, body.keys], [strikes, told, null, []]);
            assert.ok(t.meetings.text(me.name));
        });
    }
});

test('each driver has its own orders', () => among([at('zombie', 0.5, 14, { speed: 0 })], 'zombie: kill, leave at 6', async (t) => {
    const other = { name: 'other' };
    await t.runner.run('stay', { states: 30 }, other);
    assert.deepEqual(t.lines, []);
    t.meetings.write('other', 'zombie: ignore, leave never');
    await t.runner.run('stay', { states: 30 }, other);
    assert.match(t.lines[0], /ignore/);
}));

test('new orders count at once, also in the middle of a fight', () => among([at('zombie', 0.5, 8, { health: 200 })], 'zombie: kill, leave at 6', async (t) => {
    t.body.on('state', () => { if (t.body.strikes === 2 && !t.changed) t.changed = t.meetings.write(me.name, 'zombie: ignore, leave never').ok; });
    const { status, message } = await t.runner.run('stay', { states: 150 }, me);
    assert.equal(status, 'done', message);
    assert.ok(t.body.strikes <= 3, `${t.body.strikes} blows`);
    assert.match(t.lines.at(-1), /ignore/);
}));

test('orders that cannot be read change nothing', () => among([], 'zombie: kill, leave at 6', ({ meetings }) => {
    const { ok, text } = meetings.write(me.name, 'zombie: hug');
    assert.equal(ok, false);
    assert.match(text, /Nothing was changed/);
    assert.equal(meetings.text(me.name), '1. zombie: kill, leave at 6');
    meetings.write(me.name, 'none');
    assert.equal(meetings.text(me.name), null);
    assert.equal(meetings.mayAsk(me.name), false, 'none is an answer');
    assert.equal(meetings.mayAsk('another'), true);
}));

test('while a task fights itself the orders rest', () => among([at('zombie', 0.5, 6), at('cow', 2, 5)], 'zombie: away, leave at 6', async (t) => {
    const { status, message } = await t.runner.run('attack', { target: { entity_type: 'zombie' }, min_health: 4 }, me);
    assert.equal(status, 'done', message);
    assert.deepEqual(t.lines, []);
}));

// ---- what is kept ----

test('the names of other players are not written down, wherever they stand', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'meetings-'));
    try {
        await among([at('player', 0.5, 6)], 'player Steve: ignore, leave never (steve is a friend)', async (t) => {
            await t.runner.run('stay', { states: 60, player_name: 'Alex_1', target: { player: 'Steve' } }, me);
            t.runner.stop('command');
        }, { folder, ownerSaid: () => true });
        const text = readFileSync(path.join(folder, 'meetings.jsonl'), 'utf8');
        assert.match(text, /"player_name":"a player"/);
        assert.match(text, /a player is a friend/);
        assert.doesNotMatch(text, /Steve|Alex/i);
        assert.doesNotMatch(readFileSync(path.join(folder, 'orders.json'), 'utf8'), /Steve/i, 'the order was for that job');
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});

test('each meeting is written down: scene, choice, who chose and what it cost, and no name of a player', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'meetings-'));
    try {
        await among([...FENCE, at('player', 5, 12)], 'zombie: kill, leave at 3', async (t) => {
            await walks(t);
            for (let i = 0; i < 130; i++) await t.body.nextState();
            assert.equal(t.body.dead, undefined);
        }, { folder });
        const text = readFileSync(path.join(folder, 'meetings.jsonl'), 'utf8');
        assert.doesNotMatch(text, /Steve/);
        const [meeting, ...more] = text.trim().split('\n').map(line => JSON.parse(line));
        assert.equal(more.length, 0);
        assert.equal(meeting.choices[0].what, 'kill');
        assert.equal(meeting.choices[0].who, 'order');
        assert.equal(meeting.choices[0].order, 'zombie: kill, leave at 3');
        assert.equal(meeting.scene.creatures[0].kind, 'zombie');
        assert.equal(meeting.scene.you.health, 20);
        assert.deepEqual(meeting.scene.you.hotbar, ['iron_sword']);
        assert.ok(meeting.seconds_job_waited > 2 && meeting.seconds_job_waited <= meeting.seconds, JSON.stringify(meeting));
        assert.equal(meeting.health_lost, Object.values(meeting.hits).reduce((sum, { lost }) => sum + lost, 0));

        // the agent process was started again, and mindcraft was not
        await among([], null, ({ meetings }) => assert.equal(meetings.text(me.name), '1. zombie: kill, leave at 3'), { folder });
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
});

test('room beside the way: known, known not to be there, and not known', async () => {
    const world = new SimWorld();
    world.fill(1, 64, -5, 1, 66, 30, 'stone');
    world.fill(-1, 64, -5, -1, 66, 30, 'stone');
    await among([], null, async ({ body }) => {
        for (let i = 0; i < 20; i++) await body.nextState();
        assert.equal(roomBeside(body.memory, body.state, 0), false);
        assert.equal(roomBeside({ get: () => undefined }, body.state, 0), undefined);
    }, { world });
    await among([], null, async ({ body }) => {
        for (let i = 0; i < 20; i++) await body.nextState();
        assert.equal(roomBeside(body.memory, { ...body.state, z: 6 }, 0), true);
    });
});

test('a fight goes on when another line speaks of the same enemy, and when one that is to be left alone is all there is in view', async () => {
    const orders = 'zombie: kill, leave at 2\nunseen attacker: kill, leave at 2\nskeleton: ignore, leave never';
    for (const x of [-7, -4, 4, 7]) {
        await among([at('zombie', x, 5), at('skeleton', 0.5, 12)], orders, async (t) => {
            const { message } = await t.runner.run('stay', { states: 240 }, me);
            assert.doesNotMatch(message, /You stopped fighting|undefined/, `${x}`);
            assert.match(message, /You killed a zombie/, `${x}`);
        });
    }
});
