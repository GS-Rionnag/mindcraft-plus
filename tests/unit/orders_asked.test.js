import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandExists } from '../../src/agent/commands/index.js';
import { Prompter } from '../../src/models/prompter.js';
import { FAR, NEAR, brainAgent, sleep, until, use, withOutside } from './helpers/drivers.js';

// Who writes the orders for creatures: the model is asked once beside its first job, and an outside agent with its first answer.

const ORDERS = 'zombie: kill, leave at 8';
const zombie = { id: 7, type: 'zombie', living: true, enemy: true, x: 0.5, y: 64, z: 12, height: 1.95, width: 0.6 };
/** The body of these tests has no pockets. */
const withOrders = (fn, options) => withOutside(async (t) => {
    t.body.inventory = () => Promise.resolve({ items: [{ slot: 0, name: 'stone_sword', count: 1 }, { slot: 38, name: 'iron_chestplate', count: 1 }], selected: 0 });
    await fn(t);
}, { orders: true, ...options });
const asked = async (agent, nth = 1) => {
    for (let i = 0; i < 500 && agent.beside.length < nth; i++) await sleep(1);
    assert.ok(agent.beside.length >= nth, `the model is not asked for orders ${nth} times`);
    return agent.beside[nth - 1];
};
const settled = () => sleep(5);

test('the model is asked once, beside its first job, which does not wait for that', () => withOrders(async (t) => {
    const agent = brainAgent(t);
    agent._mindNow().owner_wrote = ['get me 8 oak logs, quick'];
    const done = agent.runTask('goTo', NEAR);
    const question = await asked(agent);
    assert.match(await done, /You walked to/, 'the job is done, and there is no answer yet');
    assert.equal(t.meetings.text('andy'), null, 'and nothing is made up');
    assert.match(question.question, /goTo.*"get me 8 oak logs, quick".*20 of 20 health.*iron_chestplate.*stone_sword/s);
    assert.match(question.prompt, /<who and when>/);
    question.answer(ORDERS);
    await settled();
    assert.equal(t.meetings.text('andy'), `1. ${ORDERS}`);
    await agent.runTask('goTo', FAR);
    await agent.runTask('goTo', NEAR);
    assert.equal(agent.beside.length, 1, 'once');
}));

test('an answer that cannot be read is told what is wrong, once; "none" is an answer', async () => {
    await withOrders(async (t) => {
        const agent = brainAgent(t);
        await agent.runTask('goTo', NEAR);
        (await asked(agent)).answer('Kill all zombies!');
        const again = await asked(agent, 2);
        assert.match(again.question, /You wrote:\nKill all zombies!\n\nNothing was changed.*no colon/s);
        again.answer('hm');
        await settled();
        assert.equal(agent.beside.length, 2);
        assert.equal(t.meetings.text('andy'), null);
        assert.match(agent.bot.modes.behavior_log, /could not be read, so there are none/);
    });
    await withOrders(async (t) => {
        const agent = brainAgent(t);
        await agent.runTask('goTo', NEAR);
        (await asked(agent)).answer('none');
        await settled();
        await agent.runTask('goTo', FAR);
        assert.equal(agent.beside.length, 1);
    });
});

test('an answer that comes after a stop by the owner is dropped, and the next job asks again', () => withOrders(async (t) => {
    const agent = brainAgent(t);
    const walks = agent.runTask('goTo', FAR);
    const question = await asked(agent);
    t.body.owner('input');
    await walks;
    question.answer(ORDERS);
    await settled();
    assert.equal(t.meetings.text('andy'), null);
    assert.equal(t.body.has_control, false);
    agent.period = { turns: 0 };
    t.runner.allow();
    await agent.runTask('goTo', NEAR);
    (await asked(agent, 2)).answer(ORDERS);
    await settled();
    assert.equal(t.meetings.text('andy'), `1. ${ORDERS}`);
}));

test('a model that fails is asked again with the next job, and what it has written itself meanwhile stays', () => withOrders(async (t) => {
    const agent = brainAgent(t);
    await agent.runTask('goTo', NEAR);
    (await asked(agent)).answer('My brain disconnected, try again.');
    await settled();
    await agent.runTask('goTo', FAR);
    const second = await asked(agent, 2);
    assert.match(agent.writeOrders('zombie: ignore, leave never'), /as they were understood/);
    second.answer(ORDERS);
    await settled();
    assert.equal(t.meetings.text('andy'), '1. zombie: ignore, leave never');
}));

test('the model changes its orders with a command, and only the owner\'s words let it name a player', () => withOrders((t) => {
    const agent = brainAgent(t);
    assert.ok(commandExists('!setOrders'));
    assert.match(agent.writeOrders('player Steve: kill, leave at 5'), /owner has not asked in the game to attack Steve.*can write "attack Steve"/);
    agent.owner_wrote = ['if Steve comes near, fight him'];
    assert.match(agent.writeOrders('player Steve: kill, leave at 5'), /1\. player Steve: kill/);
    assert.match(agent.writeOrders('villager: kill, leave at 5'), /owner's own word/);
    agent.owner_wrote.push('trade with the villager then come back');
    assert.match(agent.writeOrders('villager: kill, leave at 5'), /owner's own word/);
    assert.match(agent.writeOrders('villager: ignore, leave never'), /1\. villager: ignore/);
    agent.owner_wrote.push("and don't hit my pets");
    assert.match(agent.writeOrders('pet: kill, leave at 5'), /owner's own word.*Ask the owner/);
}));

test('the owner\'s word is for one job: after it the order is gone, and they are asked again', () => withOrders(async (t) => {
    const agent = brainAgent(t);
    t.meetings.spent = words => agent.wordSpent(words);
    agent._askForOrders = () => {};
    const steve = 'zombie: kill, leave at 5\nplayer Steve: kill, leave at 5';
    agent.owner_wrote = ['if Steve comes near, fight him', 'and get wood'];
    assert.match(agent.writeOrders(steve), /1\. /);
    // a job that it breaks off for another is not the one it was for
    const first = agent.runTask('goTo', FAR);
    await until(t.body, state => state.z > 1);
    const second = agent.runTask('goTo', NEAR);
    await first;
    assert.match(t.meetings.text('andy'), /Steve/);
    assert.match(await second, /Over with this job.*player Steve.*ask the owner again/);
    assert.equal(t.meetings.text('andy'), '1. zombie: kill, leave at 5');
    assert.match(agent.writeOrders(steve), /owner's own word/);
    assert.deepEqual(agent.owner_wrote, ['and get wood']);

    // nor does it outlast a stop, or a restart
    agent.owner_wrote = ['fight Steve'];
    assert.match(agent.writeOrders(steve), /1\. /);
    agent.stopByOwner();
    assert.equal(t.meetings.text('andy'), '1. zombie: kill, leave at 5');
}));

test('the question of its own does not drop the conversation that runs at the same time, nor is it dropped', async () => {
    const waiting = [];
    const prompter = Object.assign(Object.create(Prompter.prototype), {
        agent: { name: 'andy' }, profile: { conversing: 'talk' }, cooldown: 0, last_prompt_time: 0, convo_examples: null,
        chat_model: { sendRequest: (messages, prompt) => new Promise(resolve => { waiting.push({ prompt, resolve }); }) },
    });
    const talk = prompter.promptConvo([{ role: 'user', content: 'hello' }]);
    const beside = prompter.promptBeside('orders?', 'now', 'orders');
    await settled();
    assert.equal(waiting.length, 2);
    waiting.find(({ prompt }) => prompt === 'orders?').resolve('<think>hm</think>none');
    waiting.find(({ prompt }) => prompt === 'talk').resolve('hi');
    assert.deepEqual([await talk, await beside], ['hi', 'none']);
});

// ---- outside agents ----

test('an outside agent is asked with the first answer, which comes early, and only once', () => withOrders(async (t) => {
    const { outside, claude } = t;
    const began = Date.now();
    t.body.memory.entities = [];
    const first = await outside.call(claude, 'goTo', { target: { block_loc: [0, 64, 900] }, closeness: 1 });
    assert.ok(Date.now() - began < 2500, `${Date.now() - began} ms`);
    assert.match(first.text, /STILL RUNNING[^]*You have written no orders for creatures yet/);
    assert.ok(t.runner.current, 'the job goes on');
    assert.match((await outside.call(claude, 'setOrders', { orders: ORDERS })).text, /1\. zombie: kill, leave at 8/);
    assert.ok(t.runner.current, 'also then');
    assert.match((await outside.call(claude, 'status', {})).text, /Your orders for creatures: 1\. zombie: kill, leave at 8/);
    assert.equal((await outside.call(claude, 'setOrders', { orders: 'zombie' })).error, true);
    assert.equal((await outside.call(claude, 'setOrders', { orders: 'pet: kill, leave at 4' })).error, true);
    const second = await outside.call(claude, 'goTo', { target: { block_loc: [0, 64, Math.round(t.body.state.z) + 4] }, closeness: 1 });
    assert.match(second.text, /DONE/);
    assert.doesNotMatch(second.text, /written no orders/);
}));

test('an outside agent that waits hears at once of what hits the player, when it has no order for that', () => withOrders(async (t) => {
    const { body, outside, claude, meetings } = t;
    meetings.asked('Claude');
    const call = outside.call(claude, 'goTo', FAR);
    await until(body, ({ z }) => z > 6);
    body.memory.entities = [{ ...zombie, z: body.state.z + 3, seen_at: Date.now() }];
    Object.assign(body.state, { health: 17, hurt: { count: 1, kind: 'mob', from: 0, by: 7 } });
    const { text } = await call;
    assert.match(text, /STILL RUNNING[^]*A zombie hit you: 17 of 20 health left\. You have no order that fits it, so goTo goes on\./);
}, { wait_ms: 4000 }));

test('what happens between two tasks of an outside agent is told with its next answer', () => withOrders(async (t) => {
    t.meetings.asked('Claude');
    await t.outside.call(t.claude, 'goTo', NEAR);
    t.runner.emit('reflex', 'You killed a zombie.', t.claude);
    assert.match((await t.outside.call(t.claude, 'status', {})).text, /^<game_data[^>]*>\nSince your last call: You killed a zombie\.(?![^]*You killed)/);
    assert.doesNotMatch((await t.outside.call(t.claude, 'status', {})).text, /You killed/);
}));

test('the command in a turn of the model', () => withOrders(async (t) => {
    const agent = brainAgent(t);
    agent.hear('owner', 'mind the zombies');
    for (let i = 0; i < 500 && !agent.asked.length; i++) await sleep(1);
    agent.asked[0].answer(use('setOrders', { orders: ORDERS }));
    for (let i = 0; i < 500 && agent.asked.length < 2; i++) await sleep(1);
    assert.match(agent.told.at(-1), /Your orders for creatures, as they were understood/);
    assert.equal(t.meetings.text('andy'), `1. ${ORDERS}`);
}));
