import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ClientAgent } from '../../src/body/client_agent.js';

/** An agent whose game takes some time for a look: {view, looks}. */
function looker(ms, fails = false) {
    const agent = { looks: 0, last_view: null, body: { view: () => new Promise((resolve, reject) => {
        const n = ++agent.looks;
        setTimeout(() => fails ? reject(new Error('gone')) : resolve(n), ms);
    }) } };
    agent.recent = () => ClientAgent.prototype.recentView.call(agent);
    return agent;
}

async function passes(ms) {
    for (let i = 0; i < ms; i += 50) {
        mock.timers.tick(50);
        await Promise.resolve();
        await Promise.resolve();
    }
}

test('a prompt that asks for the view twice takes one look, however long that takes', async t => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1.7e12 });
    t.after(() => mock.timers.reset());
    for (const ms of [100, 1400, 3000, 6000]) {
        const agent = looker(ms);
        let answers = null;
        const twice = async () => { answers = [await agent.recent(), await agent.recent()]; };
        twice().catch(assert.ifError);
        await passes(ms + 50);
        assert.deepEqual(answers, [1, 1], `a look of ${ms} ms`);
        // what is asked for later is about how it is then
        await passes(1600);
        agent.recent();
        assert.equal(agent.looks, 2, `later, after a look of ${ms} ms`);
    }
});

test('after a look that failed it looks again', async t => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1.7e12 });
    t.after(() => mock.timers.reset());
    const agent = looker(2000, true);
    let error = null;
    agent.recent().catch(e => { error = e; });
    await passes(2050);
    assert.equal(error?.message, 'gone');
    await passes(200);
    agent.recent().catch(() => {});
    assert.equal(agent.looks, 2);
});
