import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAR, NEAR, brainAgent, sleep, until, use, withOutside } from './helpers/drivers.js';

// How the one who plays is told of an enemy, and what counts as an answer. What it is told, and when, is in reflexes.test.js.

const DANGER = { n: 3, text: 'DANGER. Enemies in view: zombie (entity 7) 12 blocks away, coming.' };
const walks = (t) => until(t.body, () => t.runner.current?.name === 'goTo' && t.body.keys.length);
/** Which notices were answered. */
function answers({ runner }) {
    const accepted = [];
    runner.accept = n => accepted.push(n);
    return accepted;
}
const asked = async (agent, nth) => {
    for (let i = 0; i < 2000 && agent.asked.length < nth; i++) await sleep(1);
    assert.equal(agent.asked.length, nth, 'prompts');
    return agent.asked[nth - 1];
};

test('an outside agent that waits is told at once, and its next call is the answer', () => withOutside(async (t) => {
    const accepted = answers(t);
    const began = Date.now();
    const waiting = t.outside.call(t.claude, 'goTo', FAR);
    await walks(t);
    t.runner.emit('danger', DANGER, t.claude);
    const { text } = await waiting;
    assert.ok(Date.now() - began < 4000, 'it did not wait for the task');
    assert.match(text, /STILL RUNNING[\s\S]*zombie \(entity 7\) 12 blocks away[\s\S]*Decide what to do/);
    assert.ok(t.runner.current, 'the task goes on');
    await t.outside.call(t.claude, 'status', {});
    assert.deepEqual(accepted, [], 'to look is no answer');
    await t.outside.call(t.claude, 'lookAt', NEAR);
    assert.deepEqual(accepted, [3]);
}));

test('the brain is asked while its task goes on, and may leave it at that', () => withOutside(async (t) => {
    const accepted = answers(t);
    const agent = brainAgent(t);
    agent.hear('owner', 'walk there');
    (await asked(agent, 1)).answer(use('goTo', FAR));
    await walks(t);
    t.runner.emit('danger', DANGER, agent.driver);
    const second = await asked(agent, 2);
    assert.equal(t.runner.current?.name, 'goTo', 'the task goes on meanwhile');
    assert.ok(agent.told.some(text => /zombie \(entity 7\).*Decide/.test(text)));
    second.answer('I will just walk on.');
    await sleep(20);
    assert.deepEqual(accepted, [3]);
    assert.equal(t.runner.current?.name, 'goTo');
}));

test('with a goal, what the brain does about it is not cut off by the goal', () => withOutside(async (t) => {
    const accepted = answers(t);
    const agent = brainAgent(t);
    agent.setGoal('gold');
    (await asked(agent, 1)).answer(use('goTo', FAR));
    await walks(t);
    t.runner.emit('danger', DANGER, agent.driver);
    (await asked(agent, 2)).answer(use('goTo', NEAR));
    await until(t.body, () => accepted.length);
    await sleep(50);
    assert.equal(agent.asked.length, 2, 'the goal waits until that is done');
    await until(t.body, () => !t.runner.current);
    await asked(agent, 3);
}));

test('a danger after the owner stopped it asks nobody', () => withOutside(async (t) => {
    const agent = brainAgent(t);
    agent.stopByOwner();
    t.runner.emit('danger', DANGER, agent.driver);
    await sleep(20);
    assert.equal(agent.asked.length, 0);
}));
