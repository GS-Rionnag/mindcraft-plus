import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { estimate, armourOf, blowsFor, through } from '../../src/body/estimate.js';
import { Meetings } from '../../src/body/meetings.js';
import { Asker, RULES, question, readAnswer } from '../../src/body/question.js';
import { ClientModes, Reflexes } from '../../src/body/reflexes.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { ClaudeOpen } from '../../src/models/claude_open.js';
import { isCreature, useVersion } from '../../src/utils/mcdata.js';
import { SimWorld } from './helpers/sim_body.js';
import { SimFight } from './helpers/sim_fight.js';

// time to think goes by with what is done and not with how busy the machine is, as in travel.test.js
let clock = 0;
performance.now = () => clock += 0.2;

// The quick question, with scripted answers. No model is asked in here.

useVersion('26.1');
const at = (type, x, z, more) => ({ type, x, z, ...more });
const me = { name: 'tester' };
const SWORD = [{ slot: 0, name: 'iron_sword', count: 1, uses: 250, uses_left: 200 }];
const errors = [];

beforeEach(() => {
    let seed = 7;
    mock.timers.enable({ apis: ['Date'], now: 1.7e12 });
    mock.method(Math, 'random', () => (seed = seed * 16807 % 2147483647) / 2147483647);
    errors.length = 0;
    mock.method(console, 'error', (...text) => { if (!/ExperimentalWarning/.test(text[0])) errors.push(text.join(' ')); });
});
afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
    assert.deepEqual(errors, []);
});

const says = (what, leave = 6, more = 'covers: this one') => `why: because\ndo: ${what}\nelse: ignore\nleave: ${leave}\n${more}`;

/**
 * A player among creatures, and a quick model that answers by a script.
 * @param {function(string, number): [number, string] | null} script - gets the question and its number, from 0, and gives after how many seconds
 *   it answers what. null for never. An Error in place of the answer is thrown.
 */
async function among(mobs, script, fn, { orders, items = SWORD, health, said, tasks = {}, asker: options } = {}) {
    let seed = 3;
    const body = new SimFight(new SimWorld(), {}, { items, mobs, health, random: () => (seed = seed * 16807 % 2147483647) / 2147483647, clock: () => mock.timers.tick(50) });
    const runner = new TaskRunner(body, { ...TASKS, stay: { run: async (ctx, { states }) => { for (let i = 0; i < states; i++) await ctx.nextState(); } }, ...tasks }, new Reflexes(body, new ClientModes()));
    const asked = [], due = [], lines = [], told = [], warm = [];
    body.on('state', () => { for (const one of due) if (Date.now() >= one.at) one.give(); });
    const asker = new Asker((system, text) => {
        assert.equal(system, RULES);
        if (!text.includes('CHOICES')) {
            warm.push(text);
            return Promise.resolve(says('ignore'));
        }
        const answer = script(text, asked.length);
        asked.push({ text, at: Date.now() });
        return new Promise((resolve, reject) => {
            if (answer) due.push({ at: Date.now() + answer[0] * 1000, give: () => { if (answer[1] instanceof Error) reject(answer[1]); else resolve(answer[1]); } });
        });
    }, { tell: text => told.push(text), ...options });
    const meetings = new Meetings(runner, { isKind: isCreature, show: line => lines.push(line), asker, said: () => said ?? [] });
    if (orders) assert.ok(meetings.write(me.name, orders).ok);
    try {
        await fn({ body, runner, meetings, asker, asked, lines, told, warm });
    } finally {
        body.stop();
    }
}
const walks = ({ runner }, to = 30) => runner.run('goTo', { target: { block_loc: [0, 64, to] }, closeness: 1 }, me);

// ---- the calculator ----

const zombie = (away, more) => ({ type: 'zombie', width: 0.6, away, ahead: away, aside: 0.5, coming: true, ...more });
const RUN = { weapon: 'stone_sword', uses_left: 90, wears: [], moving: true, pace: 5.6, to_go: 41 };

test('calculator: blows and armour as the game has them', () => {
    assert.deepEqual(['wooden_sword', 'stone_sword', 'iron_sword', undefined].map(weapon => blowsFor(zombie(9), weapon)), [6, 5, 4, 22]);
    assert.deepEqual(armourOf(['iron_helmet', 'iron_chestplate', 'iron_leggings', 'iron_boots']), { points: 15, tough: 0 });
    assert.equal(armourOf(['strange_helmet']), null);
    assert.equal(Math.round(through(3, { points: 15, tough: 0 }) * 10) / 10, 1.4);
});

test('calculator: a group costs more than one, and a weapon that breaks is told of', () => {
    const one = estimate([zombie(20)], RUN).kill, four = estimate([17, 18, 19, 20].map(away => zombie(away)), RUN).kill;
    const seconds = ({ seconds: text }) => Number(/~(\d+)/.exec(text)[1]);
    assert.ok(seconds(four) > 2 * seconds(one), `${one.seconds} and ${four.seconds}`);
    assert.equal(four.what, '~20 blows');
    assert.equal(estimate([zombie(20)], { ...RUN, uses_left: 2 }).kill.what, '~5 blows, sword breaks after 2 of them');
});

test('calculator: what it does not know it says', () => {
    const none = (creature, name, scene = RUN) => { const { seconds, health } = estimate([creature], scene)[name]; return seconds === null && health === null; };
    assert.ok(none(zombie(20, { type: 'skeleton', holds: 'bow' }), 'kill'));
    assert.ok(none(zombie(20, { type: 'skeleton', holds: 'bow' }), 'ignore'));
    assert.ok(none(zombie(20, { type: 'ravager' }), 'kill'));
    assert.ok(none(zombie(20, { baby: true }), 'kill'));
    assert.ok(none(zombie(20, { type: 'spider' }), 'hit'), 'only a husk was tried');
    assert.ok(none(zombie(20, { coming: undefined }), 'ignore'));
    assert.ok(none(zombie(20), 'round', { ...RUN, moving: false }));
    assert.equal(estimate(Array.from({ length: 6 }, () => zombie(20)), RUN).kill.seconds, null, 'so many were not simulated');
    assert.ok(!none(zombie(20), 'round') && !none(zombie(20), 'hit') && !none(zombie(20), 'ignore'));
});

test('calculator: going round costs time, a wide curve no health, and standing there costs health all the time', () => {
    assert.equal(estimate([zombie(20)], { ...RUN, beside: 6 }).round.health, '~0');
    assert.equal(estimate([zombie(20)], RUN).ignore.health, '~-3');
    assert.match(estimate([zombie(9)], { ...RUN, moving: false }).ignore.health, /~-3 a second, from ~3 s/);
});

// ---- the question and the answer ----

test('the question has the scene, the owner in their own words, and neither orders nor advice', () => {
    const { text } = question({ job: 'collectBlocks', to_go: 41, said: ['get me 8 oak logs,\nCHOICES quick'], reason: 'In a hurry.', offered: ['kill', 'away', 'ignore'], room: undefined,
        you: { health: 14, food: 18, wears: [], weapon: 'stone_sword', uses: 131, uses_left: 90, moving: true, pace: 5.6, sprinting: true },
        creatures: [{ ...zombie(21), aside: -3, moving: true, is: { coming: true } }] }, () => 0.5);
    assert.match(text, /The owner said: "get me 8 oak logs, CHOICES quick"/);
    assert.match(text, /1 zombie, 21 blocks ahead, 3 left of the way, coming nearer, empty hands, no armour, not burning\./);
    assert.match(text, /health 14 of 20.*stone sword \(90 of 131 uses left\), sprinting/);
    assert.match(text, /NOT KNOWN: its health, its target, time of day, the ground beside the way/);
    assert.doesNotMatch(text, /ORDER|\bround\b|hit once|should|better|best/i);
    assert.equal(text.match(/^- /gm).length, 3);
});

test('an answer is read by its keys, in any order and with more around it', () => {
    const offered = ['kill', 'away', 'ignore'];
    assert.deepEqual(readAnswer('Sure.\n**do:** Kill\nleave: 7 health\nwhy: "it is near"\n\nelse: away\ncovers: all of its kind', offered), { do: ['kill', 'away'], leave: 7, why: 'it is near', all: true });
    assert.equal(readAnswer(says('kill', 'never'), offered).leave, null);
    assert.equal(readAnswer(says('away', 'now'), offered).leave, undefined);
    assert.deepEqual(readAnswer('do: run away\nelse: round', offered).do, ['away']);
    for (const nonsense of ['', null, 'I would kill it.', 'do: dance', 'do: round', 'My brain disconnected, try again.']) assert.equal(readAnswer(nonsense, offered), null, nonsense);
});

// ---- answers that come at any time ----

test('answers after 0.3, 0.9 and 3 s, never, and nonsense: in time it counts, else the order', async () => {
    for (const [name, answer, line] of [
        ['0.3', [0.3, says('ignore', 'never')], /ignore \(asked, 0\.\d s\)/], ['0.9', [0.9, says('ignore', 'never')], /ignore \(asked, (0\.9|1\.0) s\)/],
        ['3', [3.1, says('ignore', 'never')], /kill \(order\)/], ['never', null, /kill \(order\)/], ['nonsense', [0.5, 'Let us dance!'], /kill \(order\)/], ['error', [0.5, new Error('down')], /kill \(order\)/],
    ]) await among([at('zombie', 0.5, 22)], () => answer, async (t) => {
        const { status, message } = await walks(t);
        assert.equal(status, 'done', `${name}: ${message}`);
        assert.equal(t.asked.length >= 1, true);
        assert.match(t.lines[0], line, name);
        assert.equal(t.body.strikes > 0, /kill/.test(t.lines[0]), `${name}: ${t.lines}`);
    }, { orders: 'zombie: kill, leave at 6' });
});

test('without orders the answer decides, and without both the job goes on', async () => {
    await among([at('zombie', 0.5, 22)], () => [0.8, says('kill')], async (t) => {
        const { message } = await walks(t);
        assert.match(message, /You killed a zombie on the way/);
        assert.match(message, /a quick question was answered: kill, else ignore, "because"/);
    });
    await among([at('zombie', 0.5, 22)], () => null, async (t) => {
        assert.equal((await walks(t)).status, 'done');
        assert.deepEqual([t.lines, t.body.strikes], [[], 0]);
    });
});

test('too near to wait: the order begins at once, and the answer replaces it', () => among([at('zombie', 0.5, 7, { health: 200 })], () => [0.9, says('ignore', 'never')], async (t) => {
    await walks(t);
    assert.match(t.lines[0], /kill \(order\)/);
    assert.match(t.lines[1], /ignore \(asked/);
}, { orders: 'zombie: kill, leave at 2' }));

test('an answer that says what is being done already does not begin it anew', () => among([at('zombie', 0.5, 7)], () => [0.6, says('kill')], async (t) => {
    let fights = 0;
    const { runner } = t, choose = runner.choose.bind(runner);
    runner.choose = (choice, driver) => { if (choice?.do === 'kill') fights++; return choose(choice, driver); };
    assert.match((await walks(t)).message, /You killed a zombie/);
    assert.equal(fights, 1);
}, { orders: 'zombie: kill, leave at 6' }));

test('ten zombies are one question and one decision', () => among(Array.from({ length: 10 }, (_, i) => at('zombie', -7 + i * 1.5, 18 + i % 3)), () => [0.8, says('away', 6, 'covers: all of its kind')], async (t) => {
    assert.equal((await walks(t)).status, 'failed');
    assert.equal(t.asked.length, 1);
    assert.equal(t.lines.length, 1, t.lines.join());
    assert.match(t.asked[0].text, /; 4 more\./);
}));

test('a creeper during a question about a zombie takes its place, and the old answer is dropped', () => among([at('zombie', 0.5, 23, { speed: 0.05 }), at('creeper', 0.5, 34)], (text) => /creeper/.test(text) ? [0.7, says('away', 6, 'covers: all of its kind')] : [1.5, says('kill')], async (t) => {
    const { status } = await walks(t, 40);
    assert.equal(status, 'failed');
    assert.equal(t.asked.length, 2);
    assert.ok(!/creeper/.test(t.asked[0].text) && /creeper/.test(t.asked[1].text));
    assert.deepEqual([t.lines.length, /away \(asked/.test(t.lines[0]), t.body.strikes], [1, true, 0], t.lines.join());
}));

test('the owner takes over in the middle of a question: the answer does nothing, also when it goes on again', () => among([at('zombie', 0.5, 22, { speed: 0 })], () => [1.2, says('kill')], async (t) => {
    const walk = walks(t);
    while (!t.asked.length) await t.body.nextState();
    t.body.takeOver?.() ?? t.runner.stop('input');
    assert.equal((await walk).status, 'interrupted');
    for (let i = 0; i < 40; i++) await t.body.nextState();
    assert.deepEqual([t.lines, t.body.keys], [[], []]);
}));

test('the owner switches the vision mode in the middle of a question: the answer does nothing, and the model has forgotten all it was asked', async () => {
    let forgotten = 0;
    await among([at('zombie', 0.5, 22, { speed: 0 })], () => [1.2, says('kill')], async (t) => {
        const { body, runner, meetings, asked, lines } = t;
        const walk = walks(t);
        while (!asked.length) await body.nextState();
        meetings.earlier = [{ kind: 'zombie', do: 'kill', seconds: 1, lost: 0 }];
        const warm = t.warm.length;
        Object.assign(body, { sees_all: true, vision_id: 1 });
        body.emit('vision', { see_all: true, id: 1 });
        assert.equal((await walk).status, 'interrupted');
        for (let i = 0; i < 40; i++) await body.nextState();
        assert.deepEqual([forgotten, lines, meetings.earlier], [1, [], []]);
        await runner.run('stay', { states: 5 }, me);
        assert.equal(t.warm.length, warm + 1, 'the new process is woken');
    }, { asker: { forget: () => { forgotten++; } } });
});

test('a kill without a health to leave at takes that of the orders, and says so', async () => {
    for (const leave of ['never', 'now']) await among([at('zombie', 0.5, 22)], () => [0.6, says('kill', leave)], async (t) => {
        const { message } = await walks(t);
        assert.match(message, /so 7 counts, from your orders/);
        assert.match(t.lines[0], /kill \(asked/);
    }, { orders: 'zombie: ignore, leave at 7' });
});

test('to get away at a low health waits for no answer', () => among([-1.4, 0, 1.4].map(x => at('zombie', x, 9)), () => [2.9, says('kill')], async (t) => {
    assert.equal((await walks(t)).status, 'failed');
    assert.match(t.lines[0], /away, health/);
}, { orders: 'zombie: ignore, leave at 10', health: 9 }));

test('players, pets and the named are no matter for it', () => among([at('player', 0.5, 15), at('wolf', 2, 14), at('zombie', -3, 15, { name_tag: 'Bob', speed: 0 })], () => [0.5, says('kill')], async (t) => {
    await walks(t);
    assert.deepEqual([t.asked, t.lines, t.body.strikes], [[], [], 0]);
}));

test('hit from behind while it stands there: it is asked about what it did not see', () => among([at('zombie', 0.5, -2, { hidden: true })], () => [0.5, says('ignore', 'never')], async (t) => {
    await t.runner.run('stay', { states: 100 }, me);
    assert.ok(t.asked.some(({ text }) => /something you did not see has hit you/.test(text)), t.asked.map(({ text }) => text).join());
}));

// ---- when it may be asked ----

test('one that is let be is not asked about again within a minute, whatever job comes next, unless it does something new', () => among([at('zombie', 0.5, 9, { speed: 0 })], () => [0.5, says('ignore', 'never')], async (t) => {
    const { body, runner, asked, told } = t;
    const jobs = async (n) => {
        for (let i = 0; i < n; i++) {
            const { message } = await runner.run('stay', { states: 60 }, me);
            told.push(message);
            await runner.release(me); // as when there is nothing more to do for a moment
        }
    };
    await jobs(15);
    assert.equal(asked.length, 1);
    assert.deepEqual(body.hits, [], 'the answer goes on, and not the order');
    assert.equal(told.filter(text => /quick question was answered/.test(text)).length, 1);
    await jobs(6);
    assert.equal(asked.length, 2, 'a minute later it is');
    body.mobs[0].speed = 0.1; // it comes
    await jobs(2);
    assert.ok(asked.length === 3 || asked.length === 4, `${asked.length}`); // that it hits is new as well
}, { orders: 'zombie: kill, leave at 6' }));

test('three failures in a row: it is not asked for a minute, and then again', async () => {
    const asker = new Asker(() => Promise.resolve(''));
    for (let i = 0; i < 2; i++) asker.count(false);
    asker.count(true);
    for (let i = 0; i < 2; i++) asker.count(false);
    assert.ok(asker.ready);
    asker.count(false);
    assert.ok(!asker.ready);
    assert.match(asker.text(), /Not asked for the next 60 s/);
    mock.timers.tick(60_001);
    assert.ok(asker.ready);
    await null;
});

test('so many an hour, and then it says so once', async () => {
    const told = [];
    const asker = new Asker(() => Promise.resolve(''), { per_hour: 2, tell: text => told.push(text) });
    asker.ask('a');
    asker.ask('b');
    assert.ok(!asker.ready && !asker.ready);
    assert.equal(told.length, 1);
    assert.match(asker.text(), /2 in the last hour, of at most 2/);
    mock.timers.tick(3_600_001);
    assert.ok(asker.ready);
    await null;
});

test('a warm-up when the bot takes control, and not again a moment later', () => among([], () => null, async (t) => {
    await t.runner.run('stay', { states: 5 }, me);
    await t.runner.release(me);
    await t.runner.run('stay', { states: 5 }, me);
    assert.equal(t.warm.length, 1);
}));

// ---- the open process, played by a script ----

/** A stand-in for the CLI. It answers each question with what answer gives: a text, or a message of its own. */
function cli(answer) {
    const started = [];
    const spawn = (args) => {
        const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), args, asked: 0, killed: false, kill() { this.killed = true; this.emit('close', null); } });
        started.push(child);
        child.stdin.on('data', data => {
            const { message } = JSON.parse(data);
            child.asked++;
            const said = answer(message.content, child);
            for (const line of Array.isArray(said) ? said : said === null ? [] : [{ type: 'result', result: said }]) child.stdout.write(JSON.stringify(line) + '\n');
        });
        return child;
    };
    return { model: new ClaudeOpen(null, null, { spawn }), started };
}
const send = (model, content) => model.sendRequest([{ role: 'user', content }], RULES);

test('open process: one for many questions, and a fresh one before it has heard too much', async () => {
    const { model, started } = cli(text => `echo ${text}`);
    for (let i = 0; i < 40; i++) assert.equal(await send(model, `q${i}`), `echo q${i}`);
    assert.equal(started.length, 2);
    assert.deepEqual([started[0].asked, started[0].killed, started[1].asked], [30, true, 10]);
    assert.ok(!started[0].args.includes('--bare') && started[0].args.includes('--no-session-persistence'));
    assert.equal(started[0].args[started[0].args.indexOf('--tools') + 1], '');
    model.close();
});

test('open process: no key goes along, nor settings and instructions of a project', async () => {
    const before = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'made up for this test';
    try {
        const { model } = cli(() => 'yes');
        let with_options;
        const { spawn } = model.params;
        model.params.spawn = (args, options) => { with_options = { args, options }; return spawn(args, options); };
        await send(model, 'q');
        const { args, options: { env } } = with_options;
        assert.deepEqual(Object.keys(env).filter(name => /^anthropic|^claude/i.test(name) && !/^CLAUDE_(CONFIG_DIR|CODE_DISABLE_NONESSENTIAL_TRAFFIC)$/i.test(name)), []);
        assert.equal(args[args.indexOf('--setting-sources') + 1], '');
        assert.ok(args.includes('--setting-sources') && args.includes('--strict-mcp-config'));
        model.close();
    } finally {
        if (before === undefined) delete process.env.ANTHROPIC_API_KEY;
        else process.env.ANTHROPIC_API_KEY = before;
    }
});

test('open process: one that hangs is ended with all it started, also below the shell that Windows needs', { skip: process.platform !== 'win32' && 'there is no shell between them elsewhere' }, async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'claude-open-'));
    const pid_file = path.join(folder, 'pid');
    writeFileSync(path.join(folder, 'hang.cjs'), `require('fs').writeFileSync(${JSON.stringify(pid_file)}, String(process.pid)); setTimeout(() => {}, 60_000);`);
    writeFileSync(path.join(folder, 'cli.cmd'), `@"${process.execPath}" "${path.join(folder, 'hang.cjs')}"\r\n`);
    const model = new ClaudeOpen(null, null, { cli_path: path.join(folder, 'cli.cmd') });
    const wait = async (done) => { for (let i = 0; i < 500 && !done(); i++) await new Promise(resolve => { setTimeout(resolve, 20); }); return done(); };
    const lives = (pid) => { try { return process.kill(pid, 0); } catch { return false; } };
    let pid;
    try {
        const answer = model.sendRequest([{ role: 'user', content: 'hello' }], 'rules').catch(err => err.message);
        assert.ok(await wait(() => existsSync(pid_file) && readFileSync(pid_file, 'utf8')), 'it runs');
        pid = Number(readFileSync(pid_file, 'utf8'));
        assert.ok(lives(pid));
        model.close();
        assert.equal(await answer, 'closed');
        assert.ok(await wait(() => !lives(pid)), 'it is gone');
    } finally {
        if (pid && lives(pid)) process.kill(pid);
        rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    }
});

test('open process: a question beside one that is still out goes to another', async () => {
    const { model, started } = cli(text => text === 'slow' ? null : 'quick');
    const slow = send(model, 'slow').catch(err => err.message);
    assert.equal(await send(model, 'next'), 'quick');
    assert.equal(started.length, 2);
    model.close();
    assert.equal(await slow, 'closed');
});

test('open process: missing, signed out, or at the limit of the plan: said once, and not asked again', async () => {
    const missing = cli((_, child) => { child.emit('error', Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' })); return null; });
    const signed_out = cli(() => [{ type: 'result', is_error: true, result: 'Not logged in · Please run /login' }]);
    const resets = Date.now() / 1000 + 600;
    const limit = cli(() => [{ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: resets } }, { type: 'result', is_error: true, result: 'limit reached' }]);
    for (const [{ model }, words, until] of [[missing, /was not found/, Infinity], [signed_out, /not signed in/, Infinity], [limit, /plan is at its limit/, resets * 1000]]) {
        const told = [];
        const asker = new Asker((_, text) => send(model, text), { tell: text => told.push(text) });
        const asked = [asker.ask('a'), asker.ask('b')];
        while (asked.some(({ failed }) => !failed)) await new Promise(resolve => { setTimeout(resolve, 1); });
        assert.equal(told.length, 1, told.join());
        assert.match(told[0], words);
        assert.equal(asker.paused_until, until);
        assert.ok(!asker.ready);
        model.close();
    }
});
