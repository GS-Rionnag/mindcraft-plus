// See-all: that what it knows ends with it. The switch itself is in the mod, see VisionTest.java and the client topic see_all.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { History } from '../../src/agent/history.js';
import { ClientBody } from '../../src/body/client_body.js';
import { WorldMemory } from '../../src/body/memory.js';
import { SeeAllFolder } from '../../src/body/minds.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { ToldPlaces } from '../../src/body/told_places.js';
import { syncDir } from '../../src/mindcraft/sessions.js';
import { FAR, NEAR, brainAgent, sleep, until, use, withOutside } from './helpers/drivers.js';
import { cave as flooded, hall, roofed } from './helpers/flooded.js';
import { MiningBody } from './helpers/mining_body.js';
import { SeeingBody as SeeingWalker } from './helpers/seeing_body.js';
import { SimWorld } from './helpers/sim_body.js';

// time to think goes by with what is done and not with how busy the machine is, as in travel.test.js
let clock = 0;
performance.now = () => clock += 0.2;

const home = process.cwd();
const folder = mkdtempSync(path.join(tmpdir(), 'mindcraft-see-all-'));
process.chdir(folder); // the agents write to ./bots
after(() => {
    process.chdir(home);
    rmSync(folder, { recursive: true, force: true });
});

let next_id = 1;
/** The owner switches the mode, in the order the mod tells it. */
function switchTo(body, see_all) {
    body.sees_all = see_all;
    body.vision_id = next_id++;
    body.emit('vision', { see_all, id: body.vision_id });
    if (body.has_control) body.owner('vision');
}

/** All that is in the files of a folder, as one text. */
const written = (dir) => !existsSync(dir) ? '' : readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile()).map(entry => readFileSync(path.join(entry.parentPath, entry.name), 'utf8')).join('\n');

const ORE = '(7, 60, 9)';

// ---- the body and the runner ----

class FakeLink extends EventEmitter {
    constructor() {
        super();
        this.asked = [];
        this.given_up = [];
    }
    ask(op, params) { this.asked.push({ op, params }); return new Promise(() => {}); }
    giveUp(ops, why) { this.given_up.push({ ops, why }); }
}

test('each mode has a memory of its own, and the one of see-all begins empty each time', () => {
    const link = new FakeLink();
    const body = new ClientBody(link);
    const event = (name, more) => link.emit('event', { event: name, world: 'w', dimension: 'd', ...more });
    const see = (name, x) => event('seen', { types: [{ name }], cells: [0, x, 60, 0] });
    link.emit('connected', { player: 'Owner', see_all: false, vision_id: 0 });
    event('state');
    see('gold_block', 1);
    event('vision', { see_all: true, vision_id: 5 });
    assert.equal(body.sees_all, true);
    assert.deepEqual(link.given_up[0].ops, ['view', 'region', 'blocks', 'dig', 'part', 'inventory', 'screen'], 'answers of the other mode reach nobody');
    assert.equal(body.memory.get(1, 60, 0), undefined, 'nor does see-all know what sight does');
    see('diamond_ore', 2);
    assert.equal(body.memory.get(2, 60, 0).name, 'diamond_ore');
    event('vision', { see_all: false, vision_id: 6 });
    assert.equal(body.memory.get(1, 60, 0).name, 'gold_block');
    assert.equal(body.memory.get(2, 60, 0), undefined);
    assert.ok(!body.memory.names.includes('diamond_ore'));
    event('vision', { see_all: true, vision_id: 7 });
    assert.equal(body.memory.get(2, 60, 0), undefined);
    // a mod that comes back in another mode, as after a restart of the game
    link.emit('connected', { player: 'Owner', see_all: false, vision_id: 0 });
    assert.equal(body.sees_all, false);
    assert.equal(body.memory.get(1, 60, 0).name, 'gold_block');
});

test('nothing the body asks the mod for switches see-all on', () => {
    const link = new FakeLink();
    const body = new ClientBody(link);
    body.backToSight();
    assert.deepEqual(link.asked, [{ op: 'sight', params: undefined }]);
    const methods = Object.getOwnPropertyNames(ClientBody.prototype);
    assert.deepEqual(methods.filter(name => /see_?all|vision/i.test(name)), ['_vision']);
});

test('a region is asked for in parts, and what is there already is not asked for again', async () => {
    const link = new FakeLink();
    const regions = [];
    link.ask = (op, params) => { regions.push(params); return Promise.resolve({}); };
    const body = new ClientBody(link);
    link.emit('event', { event: 'state', world: 'w', dimension: 'd' });
    link.emit('event', { event: 'vision', see_all: true, vision_id: 1 });
    await body.learnRegion([-1, 60, 3], [20, 70, 9]);
    assert.deepEqual(regions, [-16, 0, 16].map(x => ({ from: [x, 48, 0], to: [x + 15, 79, 15] })));
    await body.learnRegion([0, 50, 0], [15, 79, 15]);
    assert.equal(regions.length, 3);
    await body.learnRegion([0, 40, 0], [15, 79, 15]);
    assert.deepEqual(regions[3], { from: [0, 32, 0], to: [15, 47, 15] }, 'only what is new');
    link.emit('event', { event: 'vision', see_all: true, vision_id: 2 });
    await body.learnRegion([0, 50, 0], [15, 60, 15]);
    assert.equal(regions.length, 5, 'another see-all has nothing yet');
});

test('a stop does not wait for the rest of a region', async () => {
    const link = new FakeLink();
    let asked = 0;
    let stopped = false;
    link.ask = () => {
        stopped = ++asked === 2;
        return Promise.resolve({});
    };
    const body = new ClientBody(link);
    const check = () => { if (stopped) throw new Error('stopped'); };
    await assert.rejects(body.learnRegion([0, 60, 0], [200, 70, 200], check), /stopped/);
    assert.equal(asked, 2);
});

test('a switch ends the task and forgets it, and is no stop', async () => {
    await withOutside(async ({ body, runner }) => {
        const stops = [];
        runner.on('stopped', reason => stops.push(reason));
        const driver = { name: 'andy' };
        const run = runner.run('goTo', FAR, driver);
        await until(body, state => state.z > 2);
        switchTo(body, true);
        const ended = await run;
        assert.deepEqual([ended.status, ended.by], ['interrupted', 'vision']);
        const again = runner.run('goTo', FAR, driver);
        const waits = runner.run('goTo', FAR, driver);
        switchTo(body, false);
        await again;
        assert.equal((await waits).status, 'refused', 'it was asked for in the other mode');
        assert.deepEqual([runner.unfinished, runner.stopped, body.has_control, stops], [null, false, false, []]);
        body.state.z = 0.5;
        assert.equal((await runner.run('goTo', NEAR, driver)).status, 'done');
    });
});

// ---- outside agents ----

test('an outside agent is told of a switch before anything else, and nothing it asked for before that is done', async () => {
    await withOutside(async ({ body, runner, outside, claude, join }) => {
        assert.doesNotMatch((await outside.call(claude, 'view', {})).text, /see-all/i);
        const walk = outside.call(claude, 'goTo', FAR);
        await until(body, state => state.z > 2);
        switchTo(body, true);
        const cut = await walk;
        assert.match(cut.text, /switched on SEE-ALL[^]*ended with that/);
        assert.equal(cut.error, true);
        assert.match((await outside.call(claude, 'view', {})).text, /^<game_data[^]*Blocks around you/);
        const codex = join('Codex');
        const first = await outside.call(codex, 'goTo', NEAR);
        assert.match(first.text, /SEE-ALL[^]*Nothing was done/);
        assert.equal(runner.current, null);
        assert.match((await outside.call(codex, 'status', {})).text, /Vision mode: see-all/);

        switchTo(body, false);
        const back = await outside.call(claude, 'status', {});
        assert.match(back.text, /^The owner has switched back to SIGHT[^]*Vision mode: sight/);
        assert.match(back.text, /No task has been started yet/, 'the latest task was one of see-all');
        assert.match((await outside.call(codex, 'goTo', NEAR)).text, /SIGHT[^]*Nothing was done/);
        assert.match((await outside.call(codex, 'goTo', NEAR)).text, /DONE/);
    });
});

test('an answer that see-all gave too late does not reach an outside agent', async () => {
    await withOutside(async ({ body, outside, claude }) => {
        switchTo(body, true);
        await outside.call(claude, 'status', {});
        let answer;
        body.view = () => new Promise(resolve => { answer = resolve; });
        const view = outside.call(claude, 'view', {});
        await sleep(5);
        switchTo(body, false);
        answer({ blocks: { diamond_ore: { count: 1, nearest: [[7, 60, 9]] } }, entities: [] });
        const { text } = await view;
        assert.match(text, /switched back to SIGHT/);
        assert.doesNotMatch(text, /diamond|60/);
    });
});

test('what an outside agent knows only from see-all is refused in sight, until it is seen', async () => {
    const hidden = Object.fromEntries([[7, 60, 9], [8, 60, 9], [7, 60, 30]].map(at => [at.join(), null]));
    await withOutside(async ({ body, outside, claude }) => {
        switchTo(body, true);
        body.seen = { blocks: { diamond_ore: { count: 1, nearest: [[7, 60, 9]] } }, entities: [{ id: 41, type: 'zombie', x: 20.5, y: 60, z: 20.5, height: 2 }] };
        await outside.call(claude, 'status', {});
        assert.ok((await outside.call(claude, 'view', {})).text.includes(ORE));
        switchTo(body, false);
        await outside.call(claude, 'status', {});
        const go = (target) => outside.call(claude, 'goTo', { target, closeness: 1 });
        for (const target of [{ block_loc: [7, 60, 9] }, { block_loc: [8, 60, 9] }, { entity_id: 41 }]) {
            const { text, error } = await go(target);
            assert.match(text, /REFUSED: you were told in see-all of this place/);
            assert.ok(error);
            assert.doesNotMatch(text, /60|41/, 'and it does not say again where that is');
        }
        assert.doesNotMatch((await outside.call(claude, 'lookAt', { target: { block_loc: [7, 60, 30] } })).text, /REFUSED/, 'nobody told it of this one');
        delete hidden['7,60,9'];
        assert.doesNotMatch((await outside.call(claude, 'lookAt', { target: { block_loc: [7, 60, 9] } })).text, /REFUSED/, 'it has been seen since');
    }, {}, hidden);
});

test('one that connects in sight long after a see-all is reminded, and its first request is done all the same', async () => {
    await withOutside(async ({ body, runner, outside, claude, join }) => {
        outside.told.learn([], `diamond_ore at ${ORE}`);
        runner.stop('command');
        const resumed = await outside.call(claude, 'resume', {});
        assert.match(resumed.text, /^The mode is SIGHT[^]*You may act again/);
        const codex = join('Codex');
        const walked = await outside.call(codex, 'goTo', NEAR);
        assert.match(walked.text, /^The mode is SIGHT[^]*DONE/);
        assert.match((await outside.call(codex, 'goTo', NEAR)).text, /^Task/, 'and only once');
        // after a switch there is no old task that resume could start, so it is no harm either
        await outside.call(codex, 'stop', {});
        runner.stop('command');
        switchTo(body, true);
        assert.match((await outside.call(claude, 'resume', {})).text, /SEE-ALL[^]*You may act again/);
        assert.equal(outside.stopped, null);
    });
});

test('that holds over a restart, for each world by itself, and the file does not say what it was', () => {
    const file = path.join(folder, 'told', 'not_in_sight.json');
    const memory = { get: () => undefined, entity: () => undefined };
    new ToldPlaces(file).learn(['a', 'overworld'], `diamond_ore: 1 seen, nearest at ${ORE}, id 41, now at (1.5, 60.0, 2.5) {"block_loc":[-3,70,4]}`);
    const told = new ToldPlaces(file);
    const names = (where, params) => told.names(where, params, memory);
    assert.ok(names(['a', 'overworld'], { target: { block_loc: [7, 60, 9] } }));
    assert.ok(names(['a', 'overworld'], { target: { block_loc: [-3, 70, 4] } }));
    assert.ok(names(['a', 'overworld'], { target: { entity_id: 41 } }));
    assert.ok(!names(['a', 'overworld'], { target: { block_loc: [1, 60, 2] } }), 'where the player stood is no secret');
    assert.ok(!names(['b', 'overworld'], { target: { block_loc: [7, 60, 9] } }));
    assert.ok(!names(['a', 'overworld'], { target: { block_type: 'diamond_ore' }, range: 60 }));
    assert.doesNotMatch(readFileSync(file, 'utf8'), /diamond|,/);
    // none of many, whatever their hashes look like
    const ids = Array.from({ length: 1000 }, (_, i) => i + 100);
    new ToldPlaces(file).learn(['a', 'overworld'], ids.map(id => `id ${id}`).join());
    const again = new ToldPlaces(file);
    assert.deepEqual(ids.filter(entity_id => !again.names(['a', 'overworld'], { entity_id }, memory)), []);
});

/** What was seen in sight in the world the body is in now: every block that seen says. */
function sightOf(body, seen) {
    const { world, dimension } = body.state;
    const sight = new WorldMemory();
    sight.enter(world, dimension);
    for (const at of seen) {
        const [x, y, z] = at;
        const type = { name: body.world(...at)?.name ?? 'stone' };
        sight.learn({ world, dimension, types: [type], cells: [0, x, y, z] });
    }
    return sight;
}
const unseen = (...places) => Object.fromEntries(places.map(at => [at.join(), null]));
const lists = (...nearest) => ({ blocks: { diamond_ore: { count: nearest.length, nearest } }, entities: [] });

test('what see-all told of a server is refused after joining it again', async () => {
    await withOutside(async ({ body, outside, claude }) => {
        const goTo = async (at) => (await outside.call(claude, 'goTo', { target: { block_loc: at }, closeness: 1 })).text;
        Object.assign(body.state, { world: 'server:x:25565#17', dimension: 'overworld' });
        switchTo(body, true);
        body.seen = lists([7, 60, 9]);
        await outside.call(claude, 'status', {});
        assert.ok((await outside.call(claude, 'view', {})).text.includes(ORE));
        switchTo(body, false);
        await outside.call(claude, 'status', {});
        assert.match(await goTo([7, 60, 9]), /REFUSED/);
        body.state.world = 'server:x:25565#18';
        assert.match(await goTo([7, 60, 9]), /REFUSED/);
        body.state.world = 'server:y:25565#18';
        assert.doesNotMatch(await goTo([7, 60, 9]), /REFUSED/, 'another server is another world');
    }, {}, unseen([7, 60, 9]));
});

test('places that sight knew or that the agent was given are not refused, also after a restart', async () => {
    const file = path.join(folder, 'base', 'not_in_sight.json');
    const [base, given, ore] = [[0, 63, 2], [6, 63, 6], [7, 60, 90]];
    const names = (at) => new ToldPlaces(file).names(['single:w#1', 'overworld'], { target: { block_loc: at } }, new WorldMemory());
    await withOutside(async ({ body, outside, claude }) => {
        outside.told = new ToldPlaces(file);
        body.learnRegion = () => Promise.resolve();
        Object.assign(body.state, { world: 'single:w#1', dimension: 'overworld' });
        const [x, y, z] = base;
        body.sight_memory = sightOf(body, [base, [x, y + 1, z], [x + 1, y, z]]);
        switchTo(body, true);
        await outside.call(claude, 'status', {});
        // the owner said where to go, and the reports say it again, also when asked later
        const walked = await outside.call(claude, 'goTo', { target: { block_loc: given }, closeness: 1 });
        assert.match(walked.text, /DONE/);
        await outside.call(claude, 'wait', {});
        // hidden blocks under the base, which are within reach of it, and the base itself
        const at = (place) => ({ count: 1, nearest: [place] });
        body.seen = { blocks: { grass_block: at(base), iron_ore: at([x, y - 2, z]), diamond_ore: at(ore) }, entities: [] };
        await outside.call(claude, 'view', {});
        await outside.call(claude, 'goTo', { target: { block_loc: ore }, closeness: 500 });
    });
    for (const at of [base, [0, 64, 2], [1, 63, 2], given]) assert.equal(names(at), false, `${at} is no secret`);
    for (const at of [ore, [7, 61, 90], [0, 61, 2], [0, 60, 2]]) assert.equal(names(at), true, `${at} is known only from see-all`);
    assert.doesNotMatch(readFileSync(file, 'utf8'), /,|ore/);
});

test('a place the owner named stays allowed when see-all told of the ground there afterwards, and one named after that does not', async () => {
    const file = path.join(folder, 'named', 'not_in_sight.json');
    const [given, ground, ore] = [[0, 64, 30], [0, 63, 30], [20, 40, 30]];
    const beside = [21, 40, 30];
    const hidden = Object.fromEntries([given, ground, ore, beside].map(at => [at.join(), null])); // sight has seen none of them
    const go = (outside, claude, at) => outside.call(claude, 'goTo', { target: { block_loc: at }, closeness: 500 });
    await withOutside(async ({ body, outside, claude }) => {
        outside.told = new ToldPlaces(file);
        body.learnRegion = () => Promise.resolve();
        Object.assign(body.state, { world: 'single:w#1', dimension: 'overworld' });
        switchTo(body, true);
        await outside.call(claude, 'status', {});
        assert.match((await go(outside, claude, given)).text, /DONE/);
        body.seen = { blocks: { grass_block: { count: 1, nearest: [ground] }, diamond_ore: { count: 1, nearest: [ore] } }, entities: [] };
        await outside.call(claude, 'view', {});
        for (const at of [ore, beside]) await go(outside, claude, at); // what it has from see-all does not become its own by asking for it
        switchTo(body, false);
        await outside.call(claude, 'status', {});
        assert.match((await go(outside, claude, given)).text, /DONE/);
        for (const at of [ground, ore, beside]) assert.match((await go(outside, claude, at)).text, /^REFUSED/, `${at}`);
    }, {}, hidden);
    const names = (at) => new ToldPlaces(file).names(['single:w#1', 'overworld'], { target: { block_loc: at } }, new WorldMemory());
    assert.deepEqual([given, ground, ore, beside].map(names), [false, true, true, true], 'after a restart');
});

test('a place that was seen after it was told stays allowed after a restart', () => {
    const file = path.join(folder, 'later', 'not_in_sight.json');
    const params = { target: { block_loc: [7, 60, 9] } };
    const now = { get: () => ({ name: 'stone' }), entity: () => undefined };
    new ToldPlaces(file).learn(['a'], ORE);
    assert.equal(new ToldPlaces(file).names(['a'], params, new WorldMemory()), true);
    assert.equal(new ToldPlaces(file).names(['a'], params, now), false);
    assert.equal(new ToldPlaces(file).names(['a'], params, new WorldMemory()), false);
});

test('what sight saw before something else came there does not count', async () => {
    const file = path.join(folder, 'changed', 'not_in_sight.json');
    const at = [7, 64, 9];
    const params = { target: { block_loc: at } };
    const look = (sight, name) => sight.learn({ world: 'w', dimension: 'd', types: [{ name }], cells: [0, ...at] });
    const memories = () => [new WorldMemory(), new WorldMemory()].map(memory => { memory.enter('w', 'd'); return memory; });
    const [sight, now] = memories();
    look(sight, 'chest');
    look(now, 'chest');
    const told = new ToldPlaces(file);
    told.learn(['w', 'd'], 'an ore at (8, 64, 9)', { sight, now });
    assert.equal(new ToldPlaces(file).names(['w', 'd'], params, new WorldMemory()), false, 'it is as sight saw it');
    look(now, 'diamond_ore');
    told.learn(['w', 'd'], 'diamond_ore at (7, 64, 9)', { sight, now });
    assert.equal(told.names(['w', 'd'], params, sight), true, 'an old look');
    assert.equal(new ToldPlaces(file).names(['w', 'd'], params, new WorldMemory()), true, 'also after a restart');
    await sleep(5);
    look(sight, 'diamond_ore');
    assert.equal(told.names(['w', 'd'], params, sight), false, 'seen anew');
});

test('what sight saw in another world or dimension says nothing of this one', async () => {
    await withOutside(async ({ body, outside, claude }) => {
        Object.assign(body.state, { world: 'single:w#1', dimension: 'the_nether' });
        body.sight_memory = sightOf(body, [[7, 60, 9]]);
        body.state.dimension = 'overworld';
        switchTo(body, true);
        body.seen = lists([7, 60, 9]);
        await outside.call(claude, 'status', {});
        await outside.call(claude, 'view', {});
        switchTo(body, false);
        await outside.call(claude, 'status', {});
        assert.match((await outside.call(claude, 'goTo', { target: { block_loc: [7, 60, 9] } })).text, /REFUSED/);
    }, {}, unseen([7, 60, 9]));
});

// ---- the brain ----

/** A brain with minds, a real history in a folder of its own, and what was printed. */
function brainWithMinds(t, name) {
    mkdirSync(`bots/${name}`, { recursive: true });
    const agent = brainAgent(t);
    agent.name = name;
    agent.load_mem = true;
    agent.history = new History(agent);
    agent.prompts = [];
    Object.assign(agent.prompter, {
        profile: { conversing: 'Mode: $VISION_MODE' }, agent, _saveLog: () => { agent.saved_logs = (agent.saved_logs ?? 0) + 1; return Promise.resolve(); },
        chat_model: { sendRequest: () => Promise.resolve('an answer') },
        promptMemSaving: () => Promise.resolve('memory'),
    });
    agent._startMinds(new SeeAllFolder(`bots/${name}`));
    return agent;
}
const conversation = (agent) => agent.history.getHistory().map(({ content }) => content).join('\n');
const asked = async (agent, times) => { while (agent.asked.length < times) await sleep(1); };

test('see-all has its own conversation and goal, and switching back restores those of sight with one note', async () => {
    await withOutside(async (t) => {
        const { body } = t;
        const agent = brainWithMinds(t, 'ann');
        agent.hear('owner', 'dig in the garden');
        await asked(agent, 1);
        agent.asked[0].answer(use('goal', { prompt: 'garden' }));
        await asked(agent, 2);
        const before = conversation(agent);
        assert.match(before, /dig in the garden/);
        assert.match(agent.prompter.profile.conversing, /only what is in view/);

        switchTo(body, true);
        assert.equal(conversation(agent), '');
        assert.equal(agent.self_prompter.isActive(), false);
        assert.match(agent.prompter.profile.conversing, /switched on see-all/);
        const parked = JSON.parse(readFileSync('bots/ann/memory.json', 'utf8'));
        assert.deepEqual([parked.self_prompt, parked.self_prompting_state], ['garden', 1], 'a restart in see-all does not lose the goal of sight');
        agent.asked[1].answer('Late words of sight.');
        agent.hear('owner', 'find diamonds');
        await asked(agent, 3);
        agent.asked[2].answer(`There is an ore at ${ORE}. ` + use('goTo', NEAR));
        await asked(agent, 4);
        console.log(`printed ${ORE}`);
        await agent.history.save();
        assert.match(conversation(agent), /find diamonds[^]*7, 60, 9/);
        assert.deepEqual([agent.mind, agent.sight_mind].map(mind => mind.owner_wrote), [['find diamonds'], ['dig in the garden']], 'what is quoted to a model stays in its mode');
        assert.match(written('bots/ann/see_all'), /printed \(7, 60, 9\)/);
        await agent.prompter._saveLog('prompt');
        assert.equal(agent.saved_logs, undefined, 'the logs of prompts stay after see-all');
        const { begun } = agent;
        const late = begun.run({ turns: 0, mind: agent.mind }, () => () => begun.getStore());
        const see_all_mind = agent.mind;

        switchTo(body, false);
        assert.ok(late);
        const after_switch = conversation(agent);
        assert.ok(after_switch.startsWith(before), 'the conversation is as it was');
        assert.equal(after_switch.match(/see-all, another mode/g).length, 1);
        assert.match(after_switch, /goTo \(1 time\)/);
        assert.equal(agent.self_prompter.isActive(), true);
        assert.equal(agent.self_prompter.prompt, 'garden');
        // the model answers for see-all only now, and what it says goes nowhere
        agent.asked[3].answer(`Another ore is at ${ORE}.`);
        await see_all_mind.history.add('system', ORE);
        await see_all_mind.history.save();
        await begun.run({ turns: 0, mind: see_all_mind }, async () => {
            console.log(ORE);
            assert.equal(await agent.prompter.chat_model.sendRequest([]), '');
        });
        await sleep(20);
        assert.ok(!existsSync('bots/ann/see_all'));
        assert.doesNotMatch(conversation(agent) + written('bots/ann'), /7, 60, 9|diamond|NEAR/);
        assert.ok(!agent.said.slice(-1).join().includes('Another ore'));
    });
});

test('a stop holds over a switch, either way', async () => {
    await withOutside((t) => {
        const agent = brainWithMinds(t, 'bo');
        agent.stopByOwner();
        switchTo(t.body, true);
        assert.equal(agent.mayAct(), false);
        agent._open();
        assert.equal(agent.mayAct(), true, 'until the owner asks for something');
        switchTo(t.body, false);
        assert.equal(agent.mayAct(), false, 'sight was stopped and stays so');
    });
    await withOutside((t) => {
        const agent = brainWithMinds(t, 'cy');
        agent.begun.run(agent.period, () => agent.setGoal('garden'));
        switchTo(t.body, true);
        agent.stopByOwner();
        switchTo(t.body, false);
        assert.equal(agent.mayAct(), false);
        assert.equal(agent.self_prompter.isActive(), false);
        assert.equal(agent.cut.goal, 'garden', 'and /bot resume brings its goal back');
    });
});

test('a restart in see-all takes it up again, and one after it was over leaves nothing of it', async () => {
    await withOutside(async (t) => {
        const agent = brainWithMinds(t, 'di');
        switchTo(t.body, true);
        await agent.history.add('system', `An ore at ${ORE}.`);
        await agent.history.save();
    });
    const id = next_id - 1;
    const restart = (fn) => withOutside(async (t) => {
        const agent = brainWithMinds(t, 'di');
        agent.start_with = { save_data: { self_prompt: 'garden', self_prompting_state: 1 }, init_message: null };
        await fn(t, agent);
        agent.period = null;
    });
    await restart(({ body }, agent) => {
        Object.assign(body, { sees_all: true, vision_id: id });
        body.emit('vision', { see_all: true, id });
        assert.ok(conversation(agent).includes(ORE), 'the same see-all is still on');
        assert.equal(agent.sight_mind.parked.goal, 'garden');
    });
    await restart(async (t, agent) => {
        await agent._begin({ self_prompt: null }, null);
        assert.match(conversation(agent), /the owner had you in see-all/);
        assert.ok(!conversation(agent).includes(ORE));
        assert.ok(!existsSync('bots/di/see_all'));
    });
});

test('back to sight before a world is entered, the goal and timers of see-all are gone', async () => {
    await withOutside(async (t) => {
        const agent = brainWithMinds(t, 'flo');
        switchTo(t.body, true);
        await agent.begun.run(agent.period, async () => {
            Object.assign(agent.self_prompter, { state: 1, prompt: `dig the ore at ${ORE}` }); // without a loop, which would outlast this process
            agent.timers.push({ seconds: 9, message: ORE, at: Date.now() + 9000, handle: null });
            await agent.history.save();
        });
    });
    const id = next_id - 1;
    for (const stopped of ['in see-all', '', 'in sight']) {
        // the end of the process above was a stop in see-all
        if (stopped !== 'in see-all') rmSync('bots/flo/see_all/stopped.json', { force: true });
        const kept = readFileSync('bots/flo/see_all/memory.json', 'utf8');
        assert.ok(kept.includes(ORE));
        await withOutside(async (t) => {
            const agent = brainWithMinds(t, 'flo');
            agent.start_with = { save_data: { self_prompt: 'garden', self_prompting_state: 1, timers: [] }, init_message: null };
            if (stopped === 'in sight') agent.stopByOwner();
            Object.assign(t.body, { sees_all: true, vision_id: id });
            t.body.emit('vision', { see_all: true, id });
            assert.equal(agent.start_with.save_data.self_prompt, `dig the ore at ${ORE}`);
            const files = readdirSync('bots/flo/see_all').filter(name => name.endsWith('.json')).map(name => [`bots/flo/see_all/${name}`, readFileSync(`bots/flo/see_all/${name}`)]);
            switchTo(t.body, false);
            const { save_data, init_message } = agent.start_with;
            agent.start_with = null;
            await agent._begin(save_data, init_message);
            await sleep(20);
            assert.deepEqual(agent.timers, []);
            assert.deepEqual([agent.self_prompter.isActive(), stopped ? agent.cut.goal : agent.self_prompter.prompt], [!stopped, 'garden']);
            assert.ok(!(conversation(agent) + written('bots/flo')).includes(ORE));
            // for the next round
            mkdirSync('bots/flo/see_all', { recursive: true });
            for (const [file, content] of files) writeFileSync(file, content);
        });
    }
});

test('a program that holds the folder of see-all does not end the agent when it switches back', async () => {
    let holder;
    try {
        await withOutside(async (t) => {
            const agent = brainWithMinds(t, 'gus');
            switchTo(t.body, true);
            await agent.history.add('system', ORE);
            await agent.history.save();
            holder = spawn(process.execPath, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { cwd: 'bots/gus/see_all', stdio: ['ignore', 'pipe', 'ignore'] });
            await new Promise(resolve => { holder.stdout.once('data', resolve); });
            switchTo(t.body, false);
            assert.equal(agent.mayAct(), true);
            assert.match(conversation(agent), /see-all, another mode/);
            assert.equal(written('bots/gus/see_all'), '', 'what can be deleted is');
            switchTo(t.body, true);
            switchTo(t.body, false);
        });
    } finally {
        if (holder) {
            const ended = new Promise(resolve => { holder.once('exit', resolve); });
            holder.kill();
            await ended;
        }
    }
});

test('a saved session leaves out what see-all wrote', () => {
    mkdirSync('bots/ed/see_all/histories', { recursive: true });
    writeFileSync('bots/ed/memory.json', '{}');
    writeFileSync('bots/ed/see_all/memory.json', ORE);
    syncDir('bots/ed', 'sessions/ed');
    assert.ok(existsSync('sessions/ed/memory.json'));
    assert.ok(!existsSync('sessions/ed/see_all'));
});

// ---- the skills ----

/** A MiningBody that knows everything. */
class SeeingBody extends MiningBody {
    constructor(options) {
        super(options);
        this.sees_all = true;
        this.turns = [];
    }
    aimAlong(yaw) { this.turns.push(yaw); return super.aimAlong(yaw); }
    learnRegion() { return Promise.resolve(); }
    async view(range, only, open) {
        const { blocks, entities } = await super.view();
        const closed = ([x, y, z]) => [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].every(([dx, dy, dz]) => this.world(x + dx, y + dy, z + dz)?.top === 1);
        const listed = Object.entries(blocks).filter(([name]) => !only || only.includes(name))
            .map(([name, { nearest }]) => [name, { count: nearest.length, nearest: open ? nearest.filter(at => !closed(at)) : nearest }]);
        return { blocks: Object.fromEntries(listed), entities };
    }
}

async function withSeeing(options, fn) {
    const body = new SeeingBody(options);
    try {
        await fn(body, new TaskRunner(body, TASKS));
    } finally {
        clearInterval(body.timer);
    }
}
const PICKAXE = { items: [{ slot: 0, name: 'iron_pickaxe', count: 1 }] };

test('with see-all what is not there is known at once, without looking around', async () => {
    await withSeeing(PICKAXE, async (body, runner) => {
        const looked = await runner.run('lookAt', { target: { block_type: 'diamond_ore' } });
        assert.equal(looked.status, 'failed');
        assert.match(looked.message, /no diamond_ore within 64 blocks in what is loaded/);
        const dug = await runner.run('collectBlocks', { type: 'iron_ore', num: 1 });
        assert.match(dug.message, /There is no iron_ore that you can get in what is loaded/);
        assert.deepEqual(body.turns, []);
    });
});

test('ore that is closed in on all sides is left alone and reported, and the open one is dug', async () => {
    const blocks = { '0,60,3': 'iron_ore', '3,64,3': 'iron_ore' };
    await withSeeing({ ...PICKAXE, blocks }, async (body, runner) => {
        const { status, message } = await runner.run('collectBlocks', { type: 'iron_ore', num: 1 });
        assert.equal(status, 'done', message);
        assert.deepEqual(body.broken, ['3,64,3,iron_ore']);
    });
    await withSeeing({ ...PICKAXE, blocks: { '0,62,3': 'iron_ore' } }, async (body, runner) => {
        const { message } = await runner.run('collectBlocks', { type: 'iron_ore', num: 1 });
        assert.match(message, /1 are closed in by other blocks/);
        assert.deepEqual(body.broken, []);
    });
});

test('what is in reach but behind other blocks is not dug at while the button is down', async () => {
    // the second is open only to a hole under the ground
    const blocks = { '1,64,2': 'iron_ore', '1,62,2': 'iron_ore', '1,61,2': 'air' };
    await withSeeing({ ...PICKAXE, blocks }, async (body, runner) => {
        const { message } = await runner.run('collectBlocks', { type: 'iron_ore', num: 2 });
        assert.match(message, /1 [a-z_]*iron/, message);
        assert.deepEqual(body.broken, ['1,64,2,iron_ore']);
    });
});

/** Runs a task in a world of blocks, and gives {status, message, walked, states, parts}. */
async function walkSeeing(world, task, params, { entities = [], stop_after, start, air = 300, on_tick = null } = {}) {
    const body = new SeeingWalker(world, start);
    Object.assign(body, { entities, air, on_tick });
    const runner = new TaskRunner(body, TASKS);
    try {
        await body.nextState();
        const began = body.trace.length;
        const run = runner.run(task, params, { name: 'andy' });
        let late;
        if (stop_after) {
            for (let i = 0; i < stop_after; i++) await body.nextState();
            const from = body.trace.length;
            runner.stop('command');
            while (body.has_control) await body.nextState();
            late = body.trace.length - from;
        }
        const { status, message } = await run;
        const trace = body.trace.slice(began);
        return { status, message, late, end: body.state, health: Math.min(...trace.map(({ health }) => health)), parts: body.parts, states: trace.length, walked: trace.reduce((sum, { moved }) => sum + moved, 0) };
    } finally {
        body.stop();
    }
}
/** Coal in a room under the ground, with a tunnel to the side that comes up at x, if any. */
function cave(mouth) {
    const world = new SimWorld();
    world.fill(2, 57, 2, 6, 59, 6, 'air');
    world.set(3, 56, 3, 'coal_ore');
    if (!mouth) return world;
    world.fill(6, 57, 3, mouth, 59, 4, 'air');
    for (let i = 0; i < 7; i++) world.fill(mouth + i, 57 + i, 3, mouth + i, 61 + i, 4, 'air');
    return world;
}
const COAL = { target: { block_type: 'coal_ore' }, closeness: 2 };

test('a stop at the start of a long way gives the controls back at once', async () => {
    const { late, parts } = await walkSeeing(new SimWorld(), 'goTo', { target: { block_loc: [60, 64, 60] } }, { stop_after: 4 });
    assert.ok(late <= 5, `${late} states`);
    assert.ok(parts < 5);
});

test('nobody runs about for the nearest of a type that is closed in', async () => {
    const buried = new SimWorld();
    buried.set(3, 57, 3, 'coal_ore');
    const ore = await walkSeeing(buried, 'goTo', COAL);
    assert.equal(ore.status, 'failed');
    assert.match(ore.message, /no coal_ore within 64 blocks that you can walk to: .* closed in by other blocks/);
    assert.match((await walkSeeing(buried, 'lookAt', COAL)).message, /coal_ore at \(3, 57, 3\)/, 'to look at it is something else');
    assert.match((await walkSeeing(new SimWorld(), 'goTo', COAL)).message, /There is no coal_ore within 64 blocks in what is loaded/);
    const zombie = { id: 4, type: 'zombie', x: 3.5, y: 57, z: 3.5, height: 2 };
    for (const [params, options] of [[COAL, {}], [{ target: { entity_type: 'zombie' } }, { entities: [zombie] }]]) {
        const { status, message, walked, states } = await walkSeeing(cave(), 'goTo', params, options);
        assert.equal(status, 'failed');
        assert.match(message, /no way leads there from around here/);
        assert.ok(walked < 3 && states < 200, `${walked} blocks in ${states} states`);
    }
});

/** Steve, who walks away from the start over open ground, and stands still after some blocks. The mod tells of him every 4 ticks. */
function walker(from, blocks) {
    const steve = { id: 9, type: 'player', player: 'Steve', x: 0.5, y: 64, z: from, height: 1.8 };
    let ticks = 0;
    return {
        entities: [steve],
        on_tick: (body) => {
            steve.z = Math.min(from + blocks, steve.z + 4.3 / 20);
            if (ticks++ % 4 === 0) body.memory.learn({ world: 'sim', dimension: 'overworld', types: [], cells: [], entities: [{ ...steve }] });
        },
    };
}

test('a player who walks on is followed out of what was known at the start', async () => {
    for (const [from, blocks] of [[32, 60], [40, 60], [47, 60], [20, 120]]) {
        const { status, message } = await walkSeeing(new SimWorld(), 'goTo', { target: { player: 'Steve' } }, walker(from, blocks));
        assert.equal(status, 'done', `from ${from} blocks: ${message}`);
    }
});

test('a player in a closed room is given up without running about', async () => {
    const steve = { id: 9, type: 'player', player: 'Steve', x: 3.5, y: 57, z: 3.5, height: 1.8 };
    const { status, message, walked } = await walkSeeing(cave(), 'goTo', { target: { player: 'Steve' } }, { entities: [steve] });
    assert.equal(status, 'failed');
    assert.match(message, /no way leads there from around here/);
    assert.ok(walked < 3, `${walked} blocks`);
});

test('a cave whose mouth is off to the side is found', async () => {
    for (const mouth of [15, 24]) {
        const { status, message, walked } = await walkSeeing(cave(mouth), 'goTo', COAL);
        assert.equal(status, 'done', message);
        assert.ok(walked < 2.8 * mouth, `${walked} blocks for a mouth ${mouth} away`);
    }
});

test('with see-all it comes out alive from flooded caves and lakes under a roof', async () => {
    const lands = ({ health, end, message }, what) => assert.ok(health === 20 && end.air > 200, `${what}: health ${health}, air ${end.air}, ${message}`);
    for (const [make, seeds] of [[flooded, [5, 25, 605]], [roofed, [5, 9]], [hall, [2, 7]]]) for (const seed of seeds) {
        const { world, start, goal } = make(seed);
        lands(await walkSeeing(world, 'goTo', { target: { block_loc: goal }, closeness: 1 }, { start }), `${make.name} ${seed} by position`);
        world.set(...goal, 'coal_ore');
        lands(await walkSeeing(world, 'goTo', COAL, { start }), `${make.name} ${seed} by type`);
    }
});

test('with see-all a player who is under a roof already gets out, whatever is asked', async () => {
    const { world } = hall(1);
    world.set(6, 56, 24, 'coal_ore'); // the other way
    world.set(-9, 50, 20, 'iron_ore'); // closed in
    for (const [x, z, air] of [[2.5, 16.5, 170], [-3.5, 14.5, 160], [4.5, 15.5, 200]]) {
        for (const target of [{ block_type: 'coal_ore' }, { block_loc: [60, 64, 60] }, { block_loc: [40, 50, 40] }]) {
            const { health, end, message } = await walkSeeing(world, 'goTo', { target, closeness: 1 }, { start: { x, y: 57.2, z }, air });
            assert.ok(health === 20 && (end.on_ground || end.air > 200), `from ${x} ${z} to ${JSON.stringify(target)}: health ${health}, air ${end.air}, ${message}`);
        }
    }
});

test('ore under the ground is not reached by standing over it', async () => {
    // a room under the grass with no way in, so that all there is to do is to say so
    const blocks = { '6,55,6': 'iron_ore', '7,55,6': 'air', '7,56,6': 'air' };
    await withSeeing({ ...PICKAXE, blocks }, async (body, runner) => {
        body.view = () => Promise.resolve({ blocks: { iron_ore: { count: 1, nearest: [[6, 55, 6]] } }, entities: [] });
        const { get } = body.memory; // what is loaded ends somewhere
        body.memory.get = (x, y, z) => Math.max(Math.abs(x), Math.abs(z)) > 14 ? undefined : get(x, y, z);
        const { message } = await runner.run('collectBlocks', { type: 'iron_ore', num: 1 });
        assert.match(message, /1 left alone because you could not get to it/);
        assert.ok(Math.hypot(body.state.x - 0.5, body.state.z - 0.5) < 1, 'and it did not walk there for nothing');
    });
});

test('a big vein with no way in does not use up the tries for one that can be got to', async () => {
    const blocks = { '17,64,0': 'iron_ore' };
    const vein = [];
    for (let x = -4; x < 4; x++) for (let z = -4; z < 5; z++) vein.push([x, 56, z]); // the floor of a room, so that all are open
    for (const at of vein) blocks[at.join()] = 'iron_ore';
    for (const [x, , z] of vein) blocks[[x, 57, z].join()] = 'air';
    await withSeeing({ ...PICKAXE, blocks }, async (body, runner) => {
        body.view = () => Promise.resolve({ blocks: { iron_ore: { count: 73, nearest: [...vein, [17, 64, 0]] } }, entities: [] });
        const { get } = body.memory;
        body.memory.get = (x, y, z) => Math.max(Math.abs(x), Math.abs(z)) > 22 ? undefined : get(x, y, z);
        const { status, message } = await runner.run('collectBlocks', { type: 'iron_ore', num: 1 });
        assert.equal(status, 'done', message);
        assert.deepEqual(body.broken, ['17,64,0,iron_ore']);
    });
});
