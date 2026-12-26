// What stands at the end of each question to the model: src/body/now.js. The two examples are the ones the owner approved, from the state of
// the first day with Claude, after question 2 and question 16. No model is asked.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { commandExists, executeCommand, getCommandDocs, parseCommandBlock } from '../../src/agent/commands/index.js';
import { History } from '../../src/agent/history.js';
import settings from '../../src/agent/settings.js';
import { ClientAgent } from '../../src/body/client_agent.js';
import { nowOf, nowText } from '../../src/body/now.js';
import { Prompter } from '../../src/models/prompter.js';
import { strictFormat } from '../../src/utils/text.js';
import { brainAgent, use, withOutside } from './helpers/drivers.js';

const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const DAY = read('samples/claude_day_1_views.json');
const GOAL = 'This is your house. Get ready for your first night.';
const LOOKS = ['stats', 'inventory', 'nearbyBlocks', 'entities', 'getCraftingPlan'];

const stateAt = ([x, y, z]) => ({ x, y, z, health: 20, food: 14, dimension: 'overworld', gamemode: 'survival' });
const carrying = (counts, hand) => ({ items: Object.entries(counts).map(([name, count], slot) => ({ name, count, slot })), selected: Object.keys(counts).indexOf(hand) });
const tellDay = (question) => {
    const { at, blocks, entities, carries, hand } = DAY[question];
    return nowText({ goal: GOAL, began: { at: DAY.began, dimension: 'overworld' }, state: stateAt(at), view: { blocks, entities }, inventory: carrying(carries, hand) });
};

test('the question after the first ten logs, word for word', () => {
    assert.equal(tellDay('2'), `NOW (newer than all above)
Goal: "This is your house. Get ready for your first night." You began it at (-192,65,56), 29 away.
You: health 20 of 20, hunger 14 of 20, at (-176,64,79), overworld.
You carry: 10 oak_log, 1 oak_sapling. In hand: oak_log. Worn: nothing.
In view, few of a kind (how many, the nearest, blocks away): 2 oak_log (-172,65,77) 4, 2 spruce_fence (-168,65,87) 11, 3 stone (-175,64,82) 3, 3 dirt (-152,67,85) 24, 4 dirt_path (-174,63,80) 3, 4 birch_log (-164,65,75) 13, 5 short_grass (-168,64,76) 9.
In view, many of a kind: oak_leaves (-174,66,79) 2, leaf_litter (-174,64,79) 2, grass_block (-174,63,81) 3.
Creatures in view: cow, id 5, at (-166,66,92), 16 away.
What next? One short sentence, then the command block.`);
});

test('the question at the stream, word for word, with the door and the window of the house among the few', () => {
    assert.equal(tellDay('16'), `NOW (newer than all above)
Goal: "This is your house. Get ready for your first night." You began it at (-192,65,56), 29 away.
You: health 20 of 20, hunger 14 of 20, at (-180,63,82), overworld.
You carry: 7 oak_log, 1 oak_sapling, 19 cobblestone, 1 stone_sword, 3 stick, 1 wooden_pickaxe, 1 stone_pickaxe, 1 oak_planks. In hand: stone_pickaxe. Worn: nothing.
In view, few of a kind (how many, the nearest, blocks away): 1 dirt_path (-180,62,73) 9, 1 lantern (-188,67,58) 25, 1 glass (-189,66,58) 26, 1 poppy (-238,66,66) 61, 2 spruce_door (-189,65,56) 27, 3 oak_leaves (-180,65,78) 4, 3 seagrass (-182,61,78) 5, 3 gravel (-188,59,69) 16, 6 leaf_litter (-180,63,79) 3, 6 spruce_stairs (-187,63,57) 26, 7 stripped_spruce_wood (-189,65,59) 25, 7 fern (-216,63,94) 38, 8 bush (-206,63,62) 33, 10 dark_oak_slab (-188,68,60) 24, 10 stone_bricks (-189,64,59) 25, 11 sugar_cane (-201,64,79) 22.
In view, many of a kind: grass_block (-180,62,80) 3, water (-181,62,82) 3, dirt (-182,61,77) 6, tall_seagrass (-183,62,76) 7, oak_fence (-181,64,73) 9, spruce_planks (-181,62,72) 10, sand (-185,59,74) 11, short_grass (-194,63,78) 15, tall_grass (-192,64,62) 23.
Creatures in view: none.
What next? One short sentence, then the command block.`);
});

const NOWHERE = { state: stateAt([0.5, 64, 0.5]), view: { blocks: {}, entities: [] }, inventory: { items: [], selected: 0 } };

test('it says of a creature what else shows of it, so that a named or tame one can be spared', () => {
    const entities = [{ type: 'wolf', id: 7, x: 0, y: 64, z: 9, tame: true, name_tag: 'Rex' }, { player: 'Sam', id: 8, x: 0, y: 64, z: 4 }, { item: 'bread', id: 9, x: 2, y: 64, z: 0 }];
    assert.match(nowText({ ...NOWHERE, view: { blocks: {}, entities } }), /^Creatures in view: item bread, id 9, at \(2,64,0\), 2 away; player Sam, id 8, at \(0,64,4\), 4 away; wolf \(tame, named Rex\), id 7, at \(0,64,9\), 9 away\.$/m);
    const herd = Array.from({ length: 23 }, (_, id) => ({ type: 'cow', id, x: 0, y: 64, z: 30 - id }));
    const line = nowText({ ...NOWHERE, view: { blocks: {}, entities: herd } }).match(/^Creatures.*$/m)[0];
    assert.match(line, /^Creatures in view: cow, id 22, .*; and 3 more further away\.$/);
});

test('it says what is worn, what is in the off hand, the notes, and another dimension than the one the goal began in', () => {
    const items = [{ name: 'torch', count: 3, slot: 0 }, { name: 'torch', count: 64, slot: 9 }, { name: 'iron_helmet', count: 1, slot: 39 }, { name: 'shield', count: 1, slot: 40 }];
    const text = nowText({ ...NOWHERE, goal: 'gold', began: { at: [1, 2, 3], dimension: 'the_nether' }, notes: 'Home at (1, 2, 3).\n- a chest', inventory: { items, selected: 0 } });
    assert.match(text, /^You carry: 67 torch, 1 iron_helmet, 1 shield\. In hand: torch\. In the off hand: shield\. Worn: iron_helmet\.$/m);
    assert.match(text, /^Goal: "gold" You began it at \(1,2,3\), in the_nether\.\nYour notes: Home at \(1, 2, 3\)\.\n- a chest\nYou: health/m);
    assert.match(nowText(NOWHERE), /^NOW \(newer than all above\)\nYou: .*\nYou carry: nothing\. In hand: nothing\. Worn: nothing\.\n.*: nothing\.\n.*: nothing\.\nCreatures in view: none\.$/, 'and without a goal it does not ask for a step');
});

// ---- in a question ----

const name = 'unit_test_now';
after(() => rmSync(`./bots/${name}`, { recursive: true, force: true }));

/** The agent of the client with the real prompter and history, whose model keeps what it was asked. */
function asking(t, change = {}) {
    Object.assign(settings, { base_profile: 'survival', max_messages: 30 });
    const agent = brainAgent(t);
    agent.name = name;
    agent.history = new History(agent);
    const profile = { name, ...change };
    ClientAgent.prototype._adaptProfile.call(agent, profile);
    const { conversing } = profile;
    const questions = [];
    agent.prompter = Object.assign(Object.create(Prompter.prototype), { agent, profile: { ...profile, conversing: conversing.replace('$VISION_MODE', 'You see.') }, cooldown: 0, last_prompt_time: 0,
        chat_model: { sendRequest: (turns, system) => { questions.push({ system, last: strictFormat(turns).at(-1).content }); return Promise.resolve('I wait.'); } } });
    Object.assign(t.body, { inventory: () => Promise.resolve({ items: t.items ?? [], selected: 0 }) });
    return { agent, questions, ask: () => agent.prompter.promptConvo(agent.history.getHistory()) };
}

test('what comes before the conversation is the same text at every question, and what changes stands at the end', async (test) => {
    test.mock.method(console, 'log', () => {});
    await withOutside(async (t) => {
        const { agent, questions, ask } = asking(t);
        await agent.history.add('owner', 'hello');
        await ask();
        Object.assign(agent.self_prompter, { state: 1, prompt: 'find gold' });
        agent.history.memory = 'There was a cave.';
        t.items = [{ name: 'dirt', count: 5, slot: 0 }];
        Object.assign(t.body.state, { x: 30.5, health: 7 });
        await agent.history.add('system', 'Action output:\nYou are there.');
        await ask();
        const [first, second] = questions;
        assert.equal(second.system, first.system);
        assert.doesNotMatch(first.system, /\$[A-Z_]+|STATS|Conversation History|Examples of how/);
        assert.match(first.system, /You are an AI Minecraft bot named unit_test_now/);
        assert.match(first.system, /through the owner's own Minecraft client/);
        assert.match(first.last, /^owner: hello\nSYSTEM: NOW \(newer than all above\)\nYou: health/);
        assert.doesNotMatch(first.last, /What next/, 'the owner waits for an answer, and it needs no command');
        assert.match(second.last, /You are there\.\nSYSTEM: NOW \(newer than all above\)\nGoal: "find gold" You began it at \(30,.* 0 away\.\nYour notes: There was a cave\.\nYou: health 7 of 20.*at \(30,/);
        assert.match(second.last, /You carry: 5 dirt\./);
        assert.match(second.last, /What next\? One short sentence, then the command block\.$/);
        assert.ok(agent.history.turns.every(({ content }) => !content.includes('NOW (')), 'it is not kept');
        assert.ok(agent.prompter.last_system_prompt.startsWith(second.system) && agent.prompter.last_system_prompt.includes('Goal: "find gold"'), 'the web page shows both');
    });
});

test('a prompt somebody wrote themselves is the same at every question too', async (test) => {
    test.mock.method(console, 'log', () => {});
    await withOutside(async (t) => {
        const { agent, questions, ask } = asking(t, { conversing: 'You are $NAME. I remember: $MEMORY. I have $INVENTORY and see $STATS.\n$COMMAND_DOCS' });
        await agent.history.add('owner', 'hello');
        await ask();
        agent.history.memory = 'There was a cave.';
        t.body.state.x += 9;
        await ask();
        assert.equal(questions[0].system, questions[1].system);
        assert.match(questions[1].system, /I remember: \(see NOW, at the end\)\. I have \(see NOW/);
        assert.match(questions[1].last, /Your notes: There was a cave\./);
    });
});

test('the commands that only look are not offered, and one the model or the owner writes all the same is answered', async (test) => {
    test.mock.method(console, 'log', () => {});
    await withOutside(async (t) => {
        const { agent, questions, ask } = asking(t);
        await agent.history.add('owner', 'hello');
        await ask();
        const offered = [...questions[0].system.matchAll(/^(\w+): /gm)].map(([, command]) => command);
        for (const look of [...LOOKS, 'now']) {
            assert.ok(commandExists(look));
            assert.ok(!offered.includes(look), look);
        }
        assert.ok(offered.includes('collectBlocks') && offered.includes('goTo'));
        assert.doesNotMatch(questions[0].system, /from entities|nearbyBlocks/);
        for (const look of LOOKS) {
            const answer = await executeCommand(agent, parseCommandBlock(use(look, look === 'getCraftingPlan' ? { item_name: 'stick' } : {})));
            assert.ok(answer.trim().length > 5, `${look}: ${answer}`);
        }
        assert.match(getCommandDocs({}), /^stats: /m, 'where nothing tells how things stand, they are offered as before');
    });
});

test('it looks anew for each question, and says so when there is no game to look at', async () => {
    await withOutside(async (t) => {
        const { agent } = asking(t);
        let looks = 0;
        const { view } = t.body;
        t.body.view = (...args) => { looks++; return view.apply(t.body, args); };
        await nowOf(agent);
        await nowOf(agent);
        assert.equal(looks, 2, 'a look from before the last step would show the world without it');
        Object.assign(agent.self_prompter, { state: 1, prompt: 'gold' });
        t.body.view = () => Promise.reject(new Error('The Minecraft client is gone.'));
        assert.equal(await nowOf(agent), 'NOW (newer than all above)\nGoal: "gold"\nThe Minecraft client is gone.\nWhat next? One short sentence, then the command block.');
    });
});

test('where a goal began stays known over a stop and a restart, and another goal begins where it is given', async () => {
    await withOutside(async (t) => {
        const { agent } = asking(t);
        const goal = (prompt) => Object.assign(agent.self_prompter, { state: prompt ? 1 : 0, prompt });
        const began = async () => (await nowOf(agent)).match(/began it at \((-?\d+),/)?.[1];
        t.body.state.x = 5.5;
        goal('gold');
        assert.equal(await began(), '5');
        // a stop: the owner writes meanwhile, and lets it carry on
        goal('');
        agent.cut.goal = 'gold';
        t.body.state.x = 40.5;
        await nowOf(agent);
        await agent.history.save();
        agent.history = new History(agent);
        agent.history.load();
        agent.cut.goal = null;
        goal('gold');
        assert.equal(await began(), '5');
        goal('iron');
        assert.equal(await began(), '40');
        goal('');
        await nowOf(agent);
        t.body.state.x = 60.5;
        goal('iron');
        assert.equal(await began(), '60', 'one that was over begins again');
    });
});
