import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { setImmediate } from 'node:timers';
import { buildCommand } from '../../src/agent/commands/index.js'; // from the list the client has put in place
import { FAR, NEAR, brainAgent, sleep, until, use, withOutside } from './helpers/drivers.js';

// The rule: every stop ends a period, and what was begun in it can neither act nor come back. Only the owner's next
// request or a resume begins another.

const walk = async ({ body, runner }, start) => {
    start();
    const { z } = body.state;
    await until(body, state => state.z > z + 0.5 && runner.current);
};
const claudeWalks = (t) => walk(t, () => t.outside.call(t.claude, 'goTo', FAR));
const brainWalks = (t) => walk(t, () => t.agent.runTask('goTo', FAR));
const thinking = async ({ agent }, nth) => {
    const began = Date.now();
    while (agent.asked.length < nth) {
        assert.ok(Date.now() - began < 5000, `the model is not asked a prompt number ${nth}`);
        await sleep(1);
    }
    return agent.asked[nth - 1];
};
const ask = (t, message, nth) => { t.agent.hear('owner', message); return thinking(t, nth); };

const DEEP = { '0,64,0': 'water', '0,63,0': 'water', '0,62,0': 'water' };

/** Nobody has anything left to do, but the player is in deep water. */
const afloat = async (t) => {
    Object.assign(t.body.state, { in_water: true, on_ground: false });
    await t.agent.runTask('lookAt', NEAR);
    await t.runner.release(t.agent.driver);
    assert.equal(t.runner.driver, null);
    assert.ok(t.body.has_control && t.body.keys.join() === 'jump', 'it is kept afloat');
};

const STATES = {
    'idle': () => {},
    'Claude plays': claudeWalks,
    'Claude plays and has asked for another task': async (t) => { await claudeWalks(t); t.outside.call(t.claude, 'goTo', FAR); },
    'Claude is between two tasks': (t) => t.outside.call(t.claude, 'lookAt', NEAR),
    'the brain plays': brainWalks,
    'the brain is between two tasks': (t) => t.agent.runTask('lookAt', NEAR),
    'nothing to do, and kept afloat': afloat,
    'the brain waits for Claude to end': async (t) => { await claudeWalks(t); t.agent.runTask('goTo', FAR); },
    'the brain thinks': (t) => ask(t, 'walk there', 1),
    'the brain has a goal': async (t) => { (await ask(t, 'your goal is gold', 1)).answer(use('goal', { prompt: 'gold' })); await thinking(t, 2); },
    'dead, while the brain played': async (t) => { await brainWalks(t); t.body.owner('died'); },
    'dead, while Claude played': async (t) => { await claudeWalks(t); t.body.owner('died'); },
    'out of the world': async (t) => { await brainWalks(t); t.body.owner('left'); },
    'disconnected from the game': async (t) => { await brainWalks(t); t.body.owner('disconnected'); },
    'stopped already': async (t) => { await brainWalks(t); t.body.owner('input'); },
    'stopped already, and Claude let go on': async (t) => {
        await claudeWalks(t);
        t.body.owner('input');
        await t.outside.call(t.claude, 'resume', { restart_task: false });
    },
};
const inTheGame = (reason) => ({ body, agent }) => {
    if (body.has_control) body.owner(reason); // the mod lets go first
    agent.stopByOwner();
};
const STOPS = {
    '/bot stop': inTheGame('command'),
    'the stop key': inTheGame('key'),
    'the keyboard or mouse': ({ body }) => { if (body.has_control) body.owner('input'); }, // which stops only a bot that plays
    '!stop on the web page': ({ agent }) => agent.runUserCommand('ADMIN', buildCommand('stop', {})),
    '!stop as a message': ({ agent }) => agent.hear('ADMIN', '!stop'),
};

for (const [state, enter] of Object.entries(STATES)) {
    test(`a stop by the owner holds for every driver: ${state}`, async () => {
        for (const [how, stop] of Object.entries(STOPS)) {
            await withOutside(async (t) => {
                const agent = t.agent = brainAgent(t);
                await enter(t);
                if (how === 'the keyboard or mouse' && !t.body.has_control) return;
                await stop(t);
                const asked = agent.asked.length;
                assert.ok(t.outside.stopped, how);
                assert.equal(agent.mayAct(), false, how);
                assert.equal(agent.self_prompter.isActive(), false, how);
                assert.equal(await agent.runTask('goTo', NEAR), undefined, `${how}: the brain, in a turn that went on`);
                await until(t.body, () => !t.runner.current);
                assert.equal(t.body.has_control, false, `${how}: the owner has the controls`);
                assert.deepEqual(t.body.keys, [], how);

                // a message is for the brain only
                (await ask(t, 'look at that', asked + 1)).answer(use('lookAt', { target: NEAR.target }));
                await thinking(t, asked + 2); // it is asked again with what came of that
                assert.match(agent.told.at(-1), /You look at/, `${how}: the brain does what it was asked`);
                assert.equal(t.runner.current, null, `${how}: nothing that waited starts`);
                const refused = await t.outside.call(t.claude, 'goTo', NEAR);
                assert.match(refused.text, /call resume/, how);
            });
        }
    });
}

test('kept afloat it only holds jump, says why, and gives the controls back on the ground or to the next task', async () => {
    await withOutside(async (t) => {
        t.agent = brainAgent(t);
        const asked = [];
        for (const name of ['hold', 'aimAt', 'aimAlong', 'takeControl']) {
            const own = t.body[name];
            t.body[name] = (...args) => { asked.push([name, ...args]); return own.apply(t.body, args); };
        }
        await t.agent.runTask('lookAt', NEAR);
        asked.length = 0;
        const listeners = t.body.listenerCount('state');
        Object.assign(t.body.state, { in_water: true, on_ground: false, yaw: 30, pitch: 5 });
        await t.runner.release(t.agent.driver);
        for (let i = 0; i < 50; i++) await t.body.nextState();
        assert.deepEqual(asked, [['aimAlong', 30, 5], ['hold', ['jump'], undefined, 'Keeping you afloat']]);
        assert.ok(t.body.has_control);

        // another task takes over, and after it the player is kept afloat again
        await t.outside.call(t.claude, 'lookAt', NEAR);
        assert.equal(t.runner.driver, t.claude);
        await t.runner.release(t.claude);
        assert.equal(asked.at(-1).at(-1), 'Keeping you afloat');

        Object.assign(t.body.state, { on_ground: true, in_water: false });
        for (let i = 0; i < 5; i++) await t.body.nextState();
        assert.equal(t.body.has_control, false);
        assert.equal(t.body.listenerCount('state'), listeners);
    }, {}, DEEP);
});

test('an outside agent that stops in deep water is told who has the controls', async () => {
    await withOutside(async (t) => {
        await t.outside.call(t.claude, 'lookAt', NEAR);
        Object.assign(t.body.state, { in_water: true, on_ground: false });
        const answer = await t.outside.call(t.claude, 'stop');
        assert.match(answer.text, /keeping them afloat/);
        assert.doesNotMatch(answer.text, /owner has the controls/);
        assert.match((await t.outside.call(t.claude, 'status')).text, /Has the controls: nobody.*keeping them afloat/);
    }, {}, DEEP);
});

test('an outside agent that stops under water under a roof is told that the player drowns there', async () => {
    await withOutside(async (t) => {
        await t.outside.call(t.claude, 'lookAt', NEAR);
        Object.assign(t.body.state, { in_water: true, on_ground: false, air: 200 });
        assert.match((await t.outside.call(t.claude, 'stop')).text, /UNDER A ROOF with 10 seconds of air left/);
        t.body.state.air = 100;
        const { text } = await t.outside.call(t.claude, 'status');
        assert.match(text, /UNDER A ROOF with 5 seconds of air left/);
        assert.doesNotMatch(text, /keeping them afloat/);
    }, {}, { ...DEEP, '0,65,0': 'water', '0,66,0': 'stone' });
});

test('kept afloat also when the agent lets go while the player bobs out of the water', async () => {
    await withOutside(async (t) => {
        await t.outside.call(t.claude, 'lookAt', NEAR);
        Object.assign(t.body.state, { in_water: true, on_ground: false });
        await t.body.nextState();
        t.body.state.in_water = false;
        await t.body.nextState();
        await t.runner.release(t.claude);
        assert.ok(t.body.has_control);
        assert.deepEqual(t.body.keys, ['jump']);
    });
});

test('a task that waits for another to end does not start after a stop, even if the brain was asked for something since', async () => {
    await withOutside(async (t) => {
        await claudeWalks(t);
        const waiting = t.runner.run('goTo', FAR, t.claude);
        t.runner.stop('command');
        t.runner.allow();
        assert.equal((await waiting).status, 'refused');
        assert.equal(t.body.has_control, false);
    });
});

test('control that comes only after the stop goes straight back', async () => {
    await withOutside(async (t) => {
        const agent = brainAgent(t);
        const { takeControl } = t.body;
        t.body.takeControl = async (driver) => { await sleep(20); await takeControl.call(t.body, driver); };
        const walked = agent.runTask('goTo', FAR);
        await until(t.body, () => t.runner.current);
        agent.stopByOwner();
        await walked;
        assert.ok(t.body.log.includes('take'));
        assert.equal(t.body.has_control, false);
        assert.deepEqual([t.body.keys, t.body.aim], [[], undefined], 'and nothing was done with it');
    });
});

const LATE = {
    'a task': use('goTo', FAR),
    'a goal': use('goal', { prompt: 'gold' }),
    'a timer': use('setTimer', { seconds: 1, message: 'gold' }),
    'words': 'I am on my way.',
};
for (const [what, answer] of Object.entries(LATE)) {
    test(`an answer of the model that comes after a stop does nothing: ${what}`, async () => {
        for (const and_then of ['nothing', 'a new message', 'resume']) {
            await withOutside(async (t) => {
                const agent = t.agent = brainAgent(t);
                const late = await ask(t, 'walk there', 1);
                agent.stopByOwner();
                if (and_then === 'a new message') await ask(t, 'hello', 2);
                if (and_then === 'resume') { agent.resume(); await thinking(t, 2); }
                const asked = agent.asked.length;
                late.answer(answer);
                await sleep(20);
                assert.equal(t.runner.current, null, and_then);
                assert.equal(agent.self_prompter.isActive(), false, and_then);
                assert.deepEqual([agent.timers, agent.said, agent.asked.length], [[], [], asked], and_then);
            });
        }
    });
}

test('a stop while the answer of the model is being written down also ends it', async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        const prompt = await ask(t, 'your goal is gold', 1);
        agent.history.add = () => sleep(20);
        prompt.answer(use('goal', { prompt: 'gold' }));
        await sleep(5);
        agent.stopByOwner();
        agent.hear('owner', 'hello');
        await sleep(60);
        assert.equal(agent.self_prompter.isActive(), false);
        assert.deepEqual([agent.asked.length, agent.said], [2, []]);
    });
});

test('a goal that was stopped says nothing more, also when its third answer without a command comes late', async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        agent.setGoal('gold');
        for (const nth of [1, 2]) (await thinking(t, nth)).answer('Hello.');
        const late = await thinking(t, 3);
        agent.stopByOwner();
        const said = [...agent.said];
        late.answer('Hello.');
        await sleep(20);
        assert.deepEqual(agent.said, said);
    });
});

test('a message that was not read yet when the stop came is not answered, and the next one is', async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        agent.hear('owner', 'walk there');
        agent.stopByOwner();
        await ask(t, 'hello', 1);
        assert.deepEqual(agent.told, ['hello']);
    });
});

test('/bot resume does again what the last stop cut off, and nothing from before', async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        await brainWalks(t);
        agent.stopByOwner();
        await until(t.body, () => !t.runner.current);
        agent.hear('owner', 'hello');
        agent.stopByOwner();
        const { z } = t.body.state;
        assert.match(await agent.resume(), /may act again/);
        assert.equal(t.body.state.z, z);
    });
});

test('a goal and timers from before a stop are over, and /bot resume brings the goal back', async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        (await ask(t, 'your goal is gold', 1)).answer(use('setTimer', { seconds: 1, message: 'gold' }));
        (await thinking(t, 2)).answer(use('goal', { prompt: 'gold' }));
        await thinking(t, 3);
        agent.stopByOwner();
        agent.stopByOwner();
        (await ask(t, 'hello', 4)).answer('Hello.');
        agent.asked[2].answer(use('goTo', FAR));
        await sleep(1100);
        agent.self_prompter.update(1);
        assert.equal(agent.asked.length, 4);
        agent.resume();
        for (let i = 0; i < 20 && agent.asked.length < 5; i++) { await sleep(5); agent.self_prompter.update(1); }
        assert.equal(agent.self_prompter.prompt, 'gold');
        assert.equal(agent.asked.length, 5);
        agent.stopByOwner();
    });
});

test('a stop just after /bot resume keeps the goal for the next resume', async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        await STATES['the brain has a goal'](t);
        agent.stopByOwner();
        const { add } = agent.history;
        agent.history.add = () => sleep(20);
        agent.resume();
        agent.stopByOwner();
        await sleep(40);
        assert.equal(agent.self_prompter.isActive(), false);
        agent.history.add = add;
        agent.resume();
        await sleep(5);
        assert.equal(agent.self_prompter.isActive(), true);
        agent.stopByOwner();
    });
});

test('a new goal does not wait for the model to answer for the one that was stopped', async () => {
    for (const end of ['stop', 'endGoal', 'stfu']) {
        await withOutside(async (t) => {
            const agent = t.agent = brainAgent(t);
            const command = (name, params = {}) => agent.runUserCommand('ADMIN', buildCommand(name, params));
            await command('goal', { prompt: 'gold' });
            const old = await thinking(t, 1);
            await command(end);
            agent.shut_up = false; // as the next message of the owner does
            await command('goal', { prompt: 'iron' });
            await sleep(20);
            assert.equal(agent.asked.length, 2, end);
            assert.match(agent.told.at(-1), /iron/);

            old.answer(use('goTo', FAR));
            await sleep(20);
            assert.equal(t.runner.current, null, `${end}: the old answer does nothing`);
            assert.equal(agent.self_prompter.isActive(), true);
            agent.asked[1].answer(use('lookAt', { target: NEAR.target }));
            await thinking(t, 3);
            assert.match(agent.told.at(-1), /You look at/, `${end}: the new goal goes on`);
        });
    }
});

test('a turn of the old goal does not go on beside the new goal', async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        const command = (name, params = {}) => agent.runUserCommand('ADMIN', buildCommand(name, params));
        await command('goal', { prompt: 'gold' });
        (await thinking(t, 1)).answer(use('goTo', NEAR));
        await until(t.body, state => state.z > 1);
        await command('stfu'); // leaves the walk going
        agent.shut_up = false; // as the next message of the owner does
        await command('goal', { prompt: 'iron' });
        await thinking(t, 2);
        await until(t.body, () => !t.runner.current);
        await sleep(20);
        assert.equal(agent.asked.length, 2, 'the model is asked for the new goal only');
        agent.asked[1].answer(use('lookAt', { target: NEAR.target }));
        await thinking(t, 3);
        assert.match(agent.told.at(-1), /You look at/);
    });
});

test('a model that ends its own goal has a last word, but does not go on beside a new goal', async () => {
    for (const new_goal of [false, true]) {
        await withOutside(async (t) => {
            const agent = t.agent = brainAgent(t);
            await agent.runUserCommand('ADMIN', buildCommand('goal', { prompt: 'gold' }));
            (await thinking(t, 1)).answer(use('endGoal'));
            const last = await thinking(t, 2);
            assert.match(agent.told.at(-1), /Self-prompting stopped/);
            if (new_goal) {
                await agent.runUserCommand('ADMIN', buildCommand('goal', { prompt: 'iron' }));
                await thinking(t, 3);
            }
            last.answer(new_goal ? use('goTo', FAR) : 'I have the gold.');
            await sleep(20);
            assert.equal(t.runner.current, null);
            assert.equal(agent.said.includes('I have the gold.'), !new_goal);
            assert.equal(agent.asked.length, new_goal ? 3 : 2);
        });
    }
});

test('a model that ended its own goal does nothing more once the owner ends it too', async () => {
    for (const commands of [['endGoal'], ['stfu'], ['goal', 'endGoal']]) {
        await withOutside(async (t) => {
            const agent = t.agent = brainAgent(t);
            const command = (name) => agent.runUserCommand('ADMIN', buildCommand(name, name === 'goal' ? { prompt: 'iron' } : {}));
            await agent.runUserCommand('ADMIN', buildCommand('goal', { prompt: 'gold' }));
            (await thinking(t, 1)).answer(use('endGoal'));
            const last = await thinking(t, 2);
            for (const name of commands) await command(name);
            agent.shut_up = false; // as the next message of the owner does
            last.answer(use('goTo', FAR));
            await sleep(20);
            assert.equal(t.runner.current, null, commands.join());
        });
    }
});

test('a goal that was ended is not in the memory any more, for when the process crashes just after', async () => {
    for (const end of ['endGoal', 'stfu']) {
        await withOutside(async (t) => {
            const agent = t.agent = brainAgent(t);
            let saved = null;
            agent.history.save = () => {
                saved = agent.self_prompter.isActive() ? agent.self_prompter.prompt : null; // what History writes
                return Promise.resolve();
            };
            await agent.runUserCommand('ADMIN', buildCommand('goal', { prompt: 'gold' }));
            await thinking(t, 1);
            assert.equal(saved, 'gold');
            await agent.runUserCommand('ADMIN', buildCommand(end));
            assert.equal(saved, null, end);
        });
    }
});

test('!endGoal also ends a goal that was stopped, so that /bot resume does not bring it back', async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        await STATES['the brain has a goal'](t);
        agent.stopByOwner();
        await agent.runUserCommand('ADMIN', buildCommand('endGoal'));
        assert.match(await agent.resume(), /outside agent may act again/, 'there is nothing else to resume');
        assert.equal(agent.self_prompter.isActive(), false);
        assert.equal(agent.asked.length, 2);
    });
});

test('!endGoal, or a new goal, while /bot resume does the task again: the old goal does not come back', async () => {
    for (const command of [buildCommand('endGoal'), buildCommand('goal', { prompt: 'iron' })]) {
        await withOutside(async (t) => {
            const agent = t.agent = brainAgent(t);
            await agent.runUserCommand('ADMIN', buildCommand('goal', { prompt: 'gold' }));
            (await thinking(t, 1)).answer(use('goTo', FAR));
            await until(t.body, state => state.z > 1);
            t.body.owner('input');
            await until(t.body, () => !t.runner.current);
            const { z } = t.body.state;
            const resumed = agent.resume();
            await until(t.body, state => state.z > z + 0.5);
            await agent.runUserCommand('ADMIN', command);
            await resumed;
            await sleep(20);
            const left = command.commandName === '!goal' ? 'iron' : null;
            assert.equal(agent.self_prompter.isActive() ? agent.self_prompter.prompt : null, left);
            agent.stopByOwner();
            assert.equal(agent.cut.goal, left);
        });
    }
});

test('!endGoal just when the task that /bot resume did again is done: the goal does not start', async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        await agent.runUserCommand('ADMIN', buildCommand('goal', { prompt: 'gold' }));
        (await thinking(t, 1)).answer(use('goTo', NEAR));
        await until(t.body, state => state.z > 1);
        t.body.owner('input');
        await until(t.body, () => !t.runner.current);
        agent.history.add = () => sleep(30); // the result is written down before the goal goes on
        const resumed = agent.resume();
        await until(t.body, () => t.runner.current);
        await until(t.body, () => !t.runner.current);
        await agent.runUserCommand('ADMIN', buildCommand('endGoal'));
        await resumed;
        assert.equal(agent.self_prompter.isActive(), false);
        assert.equal(agent.asked.length, 1);
    });
});

test('an outside agent that may go on does not let the brain go on', async () => {
    await withOutside(async (t) => {
        const agent = brainAgent(t);
        agent.stopByOwner();
        await t.outside.call(t.claude, 'resume', {});
        assert.equal(await agent.runTask('goTo', NEAR), undefined);
        assert.equal((await t.outside.call(t.claude, 'lookAt', NEAR)).error, false);
    });
});

test("the model's own !stop ends what it does itself, and is not a stop by the owner", async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        await claudeWalks(t);
        (await ask(t, 'stop Claude', 1)).answer(use('stop'));
        await thinking(t, 2);
        assert.match(agent.told.at(-1), /Only the owner can stop it/);
        assert.equal(t.outside.stopped, null);
        assert.equal(t.runner.current?.driver, t.claude);
        await t.outside.call(t.claude, 'stop', {});
        agent.asked[1].answer(use('stop'));
        await thinking(t, 3);
        assert.match(agent.told.at(-1), /Agent stopped/);
        assert.equal(t.outside.stopped, null);
    });
});

test('a cut-off task is forgotten once the owner lets everyone go on', async () => {
    await withOutside(async (t) => {
        const agent = brainAgent(t);
        await claudeWalks(t);
        t.body.owner('input');
        await until(t.body, () => !t.runner.current);
        agent.hear('owner', 'hello');
        agent.stopByOwner();
        assert.match(await agent.resume() ?? '', /^$|may act again/);
        agent.stopByOwner();
        assert.match((await t.outside.call(t.claude, 'resume', {})).text, /No task was started/);
    });
});

// ---- over a restart of the agent process ----

async function withStopFile(fn) {
    const folder = mkdtempSync(path.join(tmpdir(), 'mindcraft-stop-'));
    try {
        await fn(path.join(folder, 'stop.json'));
    } finally {
        rmSync(folder, { recursive: true });
    }
}

test('a stop of outside agents outlives a restart, until resume or a new start of mindcraft', async () => {
    await withStopFile(async (stop_file) => {
        await withOutside(({ runner }) => runner.stop('command'), { stop_file });
        await withOutside(async (t) => {
            assert.match((await t.outside.call(t.claude, 'goTo', NEAR)).text, /owner told you to stop/);
            assert.match(await brainAgent(t).resume(), /may act again/);
            assert.ok(!existsSync(stop_file));
            assert.equal((await t.outside.call(t.claude, 'goTo', NEAR)).error, false);
        }, { stop_file });
        await withOutside(({ outside }) => assert.equal(outside.stopped, null), { stop_file });
        writeFileSync(stop_file, JSON.stringify({ outside: 'command', brain: { goal: 'gold', turn: true }, mindcraft: process.ppid + 1 }));
        await withOutside(t => {
            assert.equal(t.outside.stopped, null, 'mindcraft was started anew');
            assert.equal(brainAgent(t).mayAct(), true);
        }, { stop_file });
    });
});

test('a stop of the brain outlives a restart too, with its goal', async () => {
    await withStopFile(async (stop_file) => {
        await withOutside(async (t) => {
            t.agent = brainAgent(t);
            await STATES['the brain has a goal'](t);
            t.agent.stopByOwner();
        }, { stop_file });
        await withOutside(async (t) => {
            const agent = t.agent = brainAgent(t);
            // the memory was saved before the stop
            await agent._begin({ self_prompt: 'gold', self_prompting_state: 1, timers: [{ seconds: 0, message: 'gold', at: 0 }] }, 'Agent process restarted.');
            await sleep(20);
            assert.deepEqual([agent.asked.length, agent.timers.length, agent.self_prompter.isActive()], [0, 0, false]);
            assert.equal(await agent.runTask('goTo', NEAR), undefined);
            agent.resume();
            await thinking(t, 1);
            assert.equal(agent.self_prompter.prompt, 'gold');
            assert.ok(!existsSync(stop_file));
        }, { stop_file });
        await withOutside(async (t) => {
            const agent = t.agent = brainAgent(t);
            agent._begin(null, 'Agent process restarted.');
            await thinking(t, 1); // it was not stopped, so it goes on as ever
        }, { stop_file });
    });
});

test('a stop file that cannot be read counts as a stop for everyone', async () => {
    await withStopFile(async (stop_file) => {
        mkdirSync(stop_file); // a folder in its place cannot be read as a file, on any system
        await withOutside(async (t) => {
            const agent = t.agent = brainAgent(t);
            assert.match((await t.outside.call(t.claude, 'goTo', NEAR)).text, /owner has stopped the bot/);
            assert.equal(agent.mayAct(), false);
            await ask(t, 'hello', 1);
            assert.equal(agent.mayAct(), true);
        }, { stop_file });
    });
});

test('a stop file that cannot be removed at first does not keep the agent from resuming, and is removed later', async () => {
    await withStopFile(async (stop_file) => {
        await withOutside(async (t) => {
            const agent = brainAgent(t);
            await claudeWalks(t);
            t.body.owner('input');
            rmSync(stop_file);
            mkdirSync(stop_file);
            assert.match(await agent.resume(), /Claude carries on/);
            assert.match((await t.outside.call(t.claude, 'wait', {})).text, /DONE/);
            agent._open();
            rmdirSync(stop_file);
            writeFileSync(stop_file, JSON.stringify({ outside: 'input', mindcraft: process.ppid }));
            await sleep(1200);
            assert.ok(!existsSync(stop_file));
        }, { stop_file });
    });
});

// ---- any order of events ----

/** The same numbers for the same seed, so that a run that failed can be done again. */
const random = (seed) => () => {
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
};

/**
 * Plays events in a random order, and compares who may act and who has the controls with a second, much simpler account of
 * the rule: whether each of the two may act, and in which period every prompt was asked.
 */
async function playRandomly(seed, steps) {
    const next = random(seed);
    const pick = (list) => list[Math.floor(next() * list.length)];
    const events_so_far = [];
    const play = async (t) => {
        const { body, runner, outside, claude } = t;
        const agent = t.agent = brainAgent(t);
        const may = { brain: true, claude: true };
        let period = 0;
        const asked_in = new Map(); // the period of each prompt
        agent.asked.push = (prompt) => { asked_in.set(prompt, period); return Array.prototype.push.call(agent.asked, prompt); };

        let brain_tasks = 0; // those that got as far as the body
        const { takeControl } = body;
        body.takeControl = async (name) => {
            if (name === agent.name) brain_tasks++;
            if (next() < 0.3) await sleep(3); // a stop can come before the mod answers
            return takeControl.call(body, name);
        };
        let writing = 0;
        const { add } = agent.history;
        agent.history.add = async (...line) => {
            writing++;
            if (next() < 0.3) await sleep(3); // and before an answer is written down
            await add(...line);
            writing--;
        };
        // Each goal has a SelfPrompter of its own, which waits 2 seconds between two turns. Those ran out at any moment, also while it was
        // looked at what an old answer did, and then the prompt for the goal of now was taken for its doing.
        let prompter = agent.self_prompter;
        Object.defineProperty(agent, 'self_prompter', { get: () => prompter, set: other => { prompter = Object.assign(other, { cooldown: 0 }); } });
        const letsGo = () => !runner.driver && !runner.current && body.has_control; // when it has seen the player stand
        /** Waits until all that was begun has had its effect. A task that goes on is not waited for. */
        const settled = async () => {
            let quiet = 0;
            for (let rounds = 0; quiet < 2; rounds++) {
                await sleep(5);
                await new Promise(setImmediate); // by then every timer that was due has run, also on a busy computer
                quiet = writing || agent.actions.waiting || agent.player_message_timer || runner.current?.interrupted || letsGo() ? 0 : quiet + 1;
                assert.ok(rounds < 1000, 'something does not end'); // and not after some seconds, in which a busy computer does next to nothing
            }
        };
        const doings = () => ({ asked: agent.asked.length, said: agent.said.length, timers: agent.timers.length, goal: agent.self_prompter.isActive(), brain_tasks });

        const far = () => ({ target: { block_loc: [0, 64, body.state.z > 0 ? -40 : 40] }, closeness: 1 });
        const ANSWERS = {
            'a task': () => use('goTo', far()),
            'a goal': () => use('goal', { prompt: 'gold' }),
            'a timer': () => use('setTimer', { seconds: 600, message: 'time' }),
            'the end of its goal': () => use('endGoal'),
            'its own stop': () => use('stop'),
            'words': () => 'Hello.',
        };
        /** The model answers a prompt of this period or of an earlier one. Returns what must be true afterwards. */
        const answer = async (late) => {
            if (late) await settled(); // what came just before has its effect first
            const prompts = agent.asked.filter(prompt => !prompt.answered && (asked_in.get(prompt) < period) === late);
            if (!prompts.length) return;
            const what = pick(Object.keys(ANSWERS));
            events_so_far.push(`    with ${what}`);
            const before = doings();
            const { tick } = body;
            // a task of now stands still, or it could come to its end meanwhile and have the model asked
            if (late) body.tick = () => { if (!runner.current) tick.call(body); };
            pick(prompts).answer(ANSWERS[what]());
            if (late) return () => {
                body.tick = tick;
                assert.deepEqual(doings(), before, 'an answer from before a stop did something');
            };
        };
        const stop = (how) => { may.brain = may.claude = false; period++; how({ body, agent }); };
        const notByOwner = (reason) => () => {
            if (!body.has_control) return;
            may.brain = false;
            if (runner.driver === claude) may.claude = false;
            period++;
            body.owner(reason);
        };
        const { 'the keyboard or mouse': touch, ...anytime } = STOPS;
        const EVENTS = {
            ...Object.fromEntries(Object.entries(anytime).map(([name, how]) => [name, () => stop(how)])),
            'the keyboard or mouse': () => { if (body.has_control) stop(touch); },
            'death': notByOwner('died'),
            'leaving the world': notByOwner('left'),
            'a lost connection': notByOwner('disconnected'),
            '/bot <message>': () => { may.brain = true; agent.hear('owner', 'do something'); },
            'a command on the web page': () => { may.brain = true; agent.runUserCommand('ADMIN', buildCommand('goTo', far())); },
            'a goal on the web page': () => { may.brain = true; agent.runUserCommand('ADMIN', buildCommand('goal', { prompt: 'iron' })); },
            '!endGoal on the web page': () => { may.brain = true; agent.runUserCommand('ADMIN', buildCommand('endGoal', {})); },
            '!stfu on the web page': () => { may.brain = true; agent.runUserCommand('ADMIN', buildCommand('stfu', {})); },
            '/bot resume': () => {
                const for_claude = !may.claude && agent.last_stopped === claude;
                if (!for_claude) may.brain = true;
                if (!for_claude || !outside.unfinished || !runner.driver) may.claude = true;
                agent.resume();
            },
            'the model answers': () => answer(false),
            'the model answers a prompt from before a stop': () => answer(true),
            'Claude starts a task': () => { outside.call(claude, 'goTo', far()); },
            'Claude calls stop': () => { outside.call(claude, 'stop', {}); },
            'Claude calls resume': () => {
                if (!runner.driver || runner.driver === claude) may.claude = true;
                outside.call(claude, 'resume', { restart_task: next() < 0.5 });
            },
            'time passes': () => { agent.self_prompter.update(1); agent._letGo(); },
        };
        const whoMayAct = () => assert.deepEqual({ brain: agent.mayAct(), claude: outside.stopped === null }, may, 'who may act');

        for (let step = 0; step < steps; step++) {
            const name = pick(Object.keys(EVENTS));
            events_so_far.push(name);
            const check = await EVENTS[name]();
            whoMayAct();
            // sometimes the next event comes while what this one began is still on its way
            if (!check && next() < 0.3) continue;
            await settled();
            whoMayAct();
            check?.();

            const plays = runner.current?.driver;
            if (!may.brain) {
                assert.notEqual(plays, agent.driver, 'the brain plays');
                assert.deepEqual([agent.self_prompter.isActive(), agent.timers.length], [false, 0], 'a goal or timer goes on');
                assert.ok(agent.asked.every(prompt => asked_in.get(prompt) < period), 'the model was asked while stopped');
            }
            if (!may.claude) assert.notEqual(plays, claude, 'Claude plays');
            if (!plays) {
                assert.equal(body.has_control, runner.driver !== null, 'the bot has the controls although nobody plays, or the other way round');
                assert.deepEqual(body.keys, []);
            }
            if (!may.brain && !may.claude) assert.equal(body.has_control, false, 'the owner has the controls');
        }
        agent.stopByOwner();
        while (runner.current || agent.actions.waiting) await sleep(5);
    };
    try {
        await withOutside(play, { hold_ms: 600_000 }); // or Claude lets go by itself after a while
    } catch (error) {
        throw new Error(`seed ${seed}: ${error.message}\nafter:\n${events_so_far.slice(-25).join('\n')}`, { cause: error });
    }
}

test('whatever the order of events, a stop holds until the next request, and the controls are where they belong', async (t) => {
    for (const print of ['log', 'warn']) t.mock.method(console, print, () => {});
    const games = await Promise.allSettled(Array.from({ length: 40 }, (_, seed) => playRandomly(seed, 60)));
    const failed = games.filter(({ status }) => status === 'rejected');
    assert.equal(failed.length, 0, `${failed.length} of ${games.length} failed. ${failed[0]?.reason.message}`);
});
