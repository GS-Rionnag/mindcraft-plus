// Several steps in one answer: how they are read, that they are done in a row, and what ends them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Agent } from '../../src/agent/agent.js';
import { buildCommand, getCommandDocs, parseCommandBlock, parseSteps, stepsOf } from '../../src/agent/commands/index.js';
import { StepList } from '../../src/body/steps.js';
import { Prompter } from '../../src/models/prompter.js';
import { commandIn, listen, stepsFrom } from '../client/courses/big/listen.js';
import { failureOf } from '../client/courses/big/faults.js';
import { LiveRows } from '../client/recording/live.js';
import { watchSteps } from '../client/recording/who_asked.js';
import { FAR, NEAR, brainAgent, sleep, until, use, withOutside } from './helpers/drivers.js';

const line = (name, params) => JSON.stringify(params ? { name, params } : { name });
const block = (body, label = 'command') => `Tools first.\n\`\`\`${label}\n${body}\n\`\`\``;
const list = (...steps) => block(steps.map(([name, params]) => line(name, params)).join('\n'));
const WOOD = line('collectBlocks', { type: 'oak_log', num: 3 }), PLANKS = line('craftRecipe', { recipe_name: 'oak_planks' }), LOOK = line('stats');
const names = (parsed) => parsed && stepsOf(parsed).map(({ commandName, error }) => error ? 'error' : commandName.slice(1));

// ---- reading ----

test('an answer is read however the model writes its steps', () => {
    const three = ['collectBlocks', 'craftRecipe', 'stats'];
    const [wood, planks, look] = [WOOD, PLANKS, LOOK];
    for (const [what, answer, wanted] of [
        ['one on each line', block(`${wood}\n${planks}\n${look}`), three],
        ['a JSON list', block(`[${wood}, ${planks}, ${look}]`), three],
        ['a list over several lines', block(`[\n  ${wood},\n  ${planks},\n  ${look}\n]`), three],
        ['a list with a comma too many', block(`[${wood}, ${planks}, ${look},]`), three],
        ['a list without its end', block(`[${wood},\n${planks},\n${look}`), three],
        ['commas between them', block(`${wood},\n${planks},\n${look},`), three],
        ['all on one line', block(`${wood} ${planks} ${look}`), three],
        ['over several lines each', block([wood, planks, look].map(text => JSON.stringify(JSON.parse(text), null, 4)).join('\n')), three],
        ['numbered', block(`1. ${wood}\n2. ${planks}\n3) ${look}`), three],
        ['with dashes', block(`- ${wood}\n- ${planks}\n- ${look}`), three],
        ['with empty lines and Windows line ends', block(`${wood}\r\n\r\n${planks}\r\n${look}\r\n`), three],
        ['with remarks', block(`// wood\n${wood} // three\n# then\n${planks}\n${look}`), three],
        ['no end of the block', `Tools.\n\`\`\`command\n${wood}\n${planks}\n${look}`, three],
        ['no end of the block, and words after it', `Tools.\n\`\`\`command\n${wood}\n${planks}\n${look}\n\nThat gives me tools.`, three],
        ['a label on the line of the first', `Tools. \`\`\`command ${wood}\n${planks}\n${look}\`\`\``, three],
        ['the label json', block(`${wood}\n${planks}\n${look}`, 'json'), three],
        ['no label', block(`${wood}\n${planks}\n${look}`, ''), three],
        ['the label in the plural', block(`${wood}\n${planks}\n${look}`, 'commands'), three],
        ['braces and quotes inside a text', block(`${line('goal', { prompt: 'a "}{" b' })}\n${look}`), ['goal', 'stats']],
        ['the last line cut off', `Tools.\n\`\`\`command\n${wood}\n${planks}\n{"name": "craftRec`, ['collectBlocks', 'craftRecipe', 'error']],
        ['the last line cut off, with an end', block(`${wood}\n${planks}\n{"name": "craftRecipe", "params": {"reci`), ['collectBlocks', 'craftRecipe', 'error']],
        ['a brace too few in the middle', block(`${wood}\n${planks.slice(0, -1)}\n${look}`), ['collectBlocks', 'error', 'stats']],
        ['a comma too many in the middle', block(`${wood}\n${planks.slice(0, -1)},}\n${look}`), ['collectBlocks', 'error', 'stats']],
        ['a line in words is a step that cannot be read', block(`${wood}\nthen make planks\n${look}`), ['collectBlocks', 'error', 'stats']],
        ['a command there is none of', block(`${wood}\n${line('flyAway')}\n${look}`), ['collectBlocks', 'error', 'stats']],
        ['one that is no object', block(`[${wood}, "stats"]`), ['collectBlocks', 'error']],
        ['one only for the owner', block(`${wood}\n${line('restart')}`), ['collectBlocks', 'error']],
        ['a list of something else', block('[{"name": "Steve"}, {"name": "Alex"}]', 'json'), null],
        ['code of another kind', block('let a = {"name": "stats"};', 'js'), null],
        ['steps without a block', `${wood}\n${planks}`, null],
    ]) assert.deepEqual(names(parseSteps(answer)), wanted, what);
});

test('eight steps count at most, and of several blocks the last, and the model is told', () => {
    const many = parseSteps(block(Array(11).fill(LOOK).join('\n')));
    assert.equal(stepsOf(many).length, 8);
    assert.match(many.note, /You gave 11 steps, and only the first 8/);
    assert.equal(parseSteps(block(Array(8).fill(LOOK).join('\n'))).note, undefined);
    for (const two of [`${block(WOOD)}\n${block(LOOK)}`, `\`\`\`command\n${WOOD}\n\`\`\`command\n${LOOK}\n\`\`\``]) {
        const parsed = parseSteps(two);
        assert.deepEqual(names(parsed), ['stats']);
        assert.match(parsed.note, /2 command blocks, and only the last/);
    }
});

test('one command is read as ever, and so is every answer of the first day with Claude', () => {
    const answers = JSON.parse(readFileSync(new URL('./samples/claude_day_1.json', import.meta.url), 'utf8')).filter(({ kind }) => kind === 'answer')
        .map(({ text }) => text.replace(/^\{"name".*\}$/m, '```command\n$&\n```')); // the sample was written without the fence
    let commands = 0;
    for (const answer of [...answers, block(LOOK), block('{"name": "stats",}'), block('["stats"]'), block('{"name": "flyAway"}'), block('no JSON'), block(''), 'Hello.', '']) {
        const before = parseCommandBlock(answer);
        assert.deepEqual(parseSteps(answer), before, answer);
        if (before && !before.error) commands++;
    }
    assert.equal(answers.length, 60);
    assert.equal(commands, 54 + 1);
});

test('only the client body is told of lists and reads them', () => {
    assert.doesNotMatch(getCommandDocs({}), /at most 8/);
    assert.match(getCommandDocs({}), /Use one command per response/);
    assert.match(getCommandDocs({ takes_steps: true }), /Give all the steps you can foresee, one on each line, at most 8\./);
    assert.match(Agent.prototype.readCommand(block(`${WOOD}\n${LOOK}`)).error, /not valid JSON/);
    assert.equal(Agent.prototype.readCommand(`\`\`\`command\n${LOOK}`), null);
    const [example] = getCommandDocs({ takes_steps: true }).match(/```command[\s\S]*?```/);
    assert.deepEqual(names(parseSteps(example)), ['collectBlocks', 'craftRecipe', 'craftRecipe']);
});

// ---- doing ----

const thinking = async (agent, nth) => {
    const began = Date.now();
    while (agent.asked.length < nth) {
        assert.ok(Date.now() - began < 5000, `the model is not asked a prompt number ${nth}`);
        await sleep(1);
    }
    return agent.asked[nth - 1];
};
/** A brain with a goal that is asked for the first time. */
async function withGoal(t, options) {
    const agent = t.agent = brainAgent(t, options);
    await agent.runUserCommand('ADMIN', buildCommand('goal', { prompt: 'gold' }));
    if (!options) await thinking(agent, 1);
    return agent;
}
/** Tasks that take no time in place of the skills. @returns what was begun */
function quick(t, tasks = {}) {
    const begun = [];
    t.runner.tasks = Object.fromEntries(Object.keys(t.runner.tasks).map(name => [name, { run: async (ctx, params) => { begun.push([name, ...Object.values(params)].filter(value => value !== undefined).join(' ')); await tasks[name]?.(ctx, params); } }]));
    return begun;
}

test('the steps are done in a row, and one report says what came of each', async () => {
    await withOutside(async (t) => {
        const agent = await withGoal(t);
        const begun = quick(t, { collectBlocks: ctx => ctx.log('3 oak_log arrived.'), craftRecipe: (ctx, { recipe_name }) => recipe_name === 'iron_sword' ? ctx.fail('You still need 2 iron_ingot.') : ctx.log('Made.') });
        agent.asked[0].answer(block([WOOD, PLANKS, line('craftRecipe', { recipe_name: 'iron_sword' }), line('craftRecipe', { recipe_name: 'torch' }), 'and so on'].join('\n')));
        await thinking(agent, 2);
        assert.deepEqual(begun, ['collectBlocks oak_log 3', 'craftRecipe oak_planks 1', 'craftRecipe iron_sword 1']);
        assert.equal(agent.told.at(-1), 'What came of your 5 steps:\n1. collectBlocks type="oak_log" num=3: done. 3 oak_log arrived.\n2. craftRecipe recipe_name="oak_planks": done. Made.\n' +
            '3. craftRecipe recipe_name="iron_sword": FAILED. You still need 2 iron_ingot.\nNot done: craftRecipe recipe_name="torch"; one that could not be read.');

        // one alone is reported as ever
        agent.asked[1].answer(block(PLANKS));
        await thinking(agent, 3);
        assert.equal(agent.told.at(-1), 'Action output:\nMade.');

        // what cannot be read ends the list only when it is its turn
        agent.asked[2].answer(`\`\`\`command\n${PLANKS}\n{"name": "craftRec`);
        await thinking(agent, 4);
        assert.match(agent.told.at(-1), /^What came of your 2 steps:\n1\. .*done\. Made\.\n2\. FAILED\. This line is not valid JSON/);

        agent.asked[3].answer(block(Array(9).fill(PLANKS).join('\n')));
        await thinking(agent, 5);
        assert.match(agent.told.at(-1), /\n8\. craftRecipe .*done\. Made\.\nYou gave 9 steps, and only the first 8/);
    });
});

test('a command that was refused before it reached the body has failed, and one that needs no body has not', async () => {
    await withOutside(async (t) => {
        const agent = await withGoal(t);
        const begun = quick(t);
        agent.setTimer = () => ({ running: [] });
        agent.asked[0].answer(list(['setTimer', { seconds: 5, message: 'x' }], ['attack', { target: { player: 'bob' } }], ['craftRecipe', { recipe_name: 'torch' }]));
        await thinking(agent, 2);
        assert.deepEqual(begun, []);
        assert.match(agent.told.at(-1), /1\. setTimer .*: done\. Timer set.*\n2\. attack .*: FAILED\. You attack a player only when .*\nNot done: craftRecipe/s);
    });
});

test('eight steps that take no time are no endless loop, and neither are two such lists', async () => {
    await withOutside(async (t) => {
        const agent = await withGoal(t); // whose cleanKill throws
        let killed = null;
        agent.cleanKill = why => { killed = why; };
        const begun = quick(t);
        for (const nth of [1, 2]) (await thinking(agent, nth)).answer(block(Array(8).fill(PLANKS).join('\n')));
        await thinking(agent, 3);
        assert.equal(begun.length, 16);
        assert.equal(killed, null);
    });
});

test('no new step begins once 4 health are lost, and 3 are no reason', async () => {
    for (const [lost, wanted] of [[3, 3], [4, 1], [9, 1]]) {
        await withOutside(async (t) => {
            const agent = await withGoal(t);
            const begun = quick(t, { collectBlocks: () => { t.body.state.health -= lost; } });
            agent.asked[0].answer(block([WOOD, PLANKS, PLANKS].join('\n')));
            await thinking(agent, 2);
            assert.equal(begun.length, wanted, `${lost} lost`);
            assert.equal(/Not done, because your health went from 20 to \d+: craft/.test(agent.told.at(-1)), lost >= 4);
        });
    }
});

test('the goal is set by a list, and what stood after it is told as not done', async () => {
    await withOutside(async (t) => {
        const agent = t.agent = brainAgent(t);
        const begun = quick(t);
        agent.hear('owner', 'get gold');
        (await thinking(agent, 1)).answer(list(['craftRecipe', { recipe_name: 'torch' }], ['goal', { prompt: 'gold' }], ['collectBlocks', { type: 'stone' }]));
        await thinking(agent, 2);
        await sleep(20);
        assert.equal(agent.asked.length, 2, 'only the goal asks');
        assert.deepEqual(begun, ['craftRecipe torch 1']);
        assert.match(agent.told.join('\n'), /2\. goal prompt="gold": done\.\nNot done, because what you began with the last one goes on from here: collectBlocks/);
    });
});

// ---- the owner ----

const LOOKS_AT = ['lookAt', { target: NEAR.target }];
/** A list of three walks and looks, stopped in its step number n (from 0). */
async function inStep(t, n) {
    const agent = await withGoal(t);
    const steps = [LOOKS_AT, LOOKS_AT, LOOKS_AT, LOOKS_AT];
    steps[n] = ['goTo', FAR];
    const begun = [];
    const { run } = t.runner;
    t.runner.run = function(name, ...rest) { begun.push(name); return run.call(this, name, ...rest); };
    agent.asked[0].answer(list(...steps));
    await until(t.body, state => state.z > 1 && t.runner.current?.name === 'goTo');
    return { agent, begun };
}

test('the owner stops it, touches a key or clicks in the middle of any step: nothing follows, and /bot resume does that step again and then asks', async () => {
    for (const [how, stop] of Object.entries({
        '/bot stop': ({ agent, body }) => { body.owner('command'); agent.stopByOwner(); },
        'a key or the mouse': ({ body }) => body.owner('input'),
        '!stop': ({ agent }) => agent.hear('ADMIN', '!stop'),
    })) for (let n = 0; n < 4; n++) {
        await withOutside(async (t) => {
            const { agent, begun } = await inStep(t, n);
            await stop(t);
            const pressed = t.body.log.length;
            await until(t.body, () => !t.runner.current);
            await sleep(30);
            const where = `${how} in step ${n + 1}`;
            assert.equal(begun.length, n + 1, where);
            assert.deepEqual([t.body.has_control, t.body.keys, agent.asked.length], [false, [], 1], where);
            assert.ok(t.body.log.slice(pressed).every(did => !/hold|take|aim/.test(did)), `${where}: ${t.body.log.slice(pressed)}`);
            const told = agent.told.at(-1);
            assert.match(told, new RegExp(`${n + 1}\\. goTo .*: cut off, not finished\\.`), where);
            assert.equal(told.match(/lookAt[^;]*?(?=;|\.$)/g)?.length ?? 0, told.includes('Not done') ? 3 - n : 0, where);

            t.body.state.z = 38; // nearly there
            agent.resume();
            await thinking(agent, 2);
            await sleep(20);
            assert.deepEqual(begun.slice(n + 1), ['goTo'], `${where}: only the step that was cut off is done again`);
            assert.match(agent.told.join('\n'), /goTo was done again from the start/);
            assert.equal(agent.asked.length, 2);
        });
    }
});

test('the owner writes in the middle of any step: words change nothing, and an order ends the list', async () => {
    for (let n = 0; n < 4; n++) for (const order of [false, true]) {
        await withOutside(async (t) => {
            const { agent, begun } = await inStep(t, n);
            agent.hear('owner', order ? 'look over there' : 'how are you?');
            const reply = await thinking(agent, 2);
            assert.equal(t.runner.current?.name, 'goTo', 'it goes on while the model thinks');
            if (!order) {
                reply.answer('Fine.');
                await sleep(5);
                assert.ok(agent.said.includes('Fine.'));
                t.body.state.z = 38;
                await thinking(agent, 3);
                assert.equal(begun.length, 4, 'all is done');
                return;
            }
            reply.answer(`Yes.\n${use(...LOOKS_AT)}`);
            await until(t.body, () => !t.runner.current);
            await sleep(30);
            assert.deepEqual(begun.slice(n + 1), ['lookAt'], 'only what the owner asked for');
            assert.ok(agent.told.some(text => /goTo .*: cut off, not finished/.test(text)));
        });
    }
});

test('a command from the web page ends the list also when no step was cut off by it', async () => {
    await withOutside(async (t) => {
        const agent = await withGoal(t);
        const begun = quick(t, { collectBlocks: () => sleep(30) });
        agent.asked[0].answer(block([WOOD, PLANKS, PLANKS].join('\n')));
        while (!begun.length) await sleep(1);
        await agent.runUserCommand('ADMIN', buildCommand('goal', { prompt: 'iron' }));
        await sleep(60);
        assert.equal(begun.length, 1);
        assert.match(agent.told.join('\n'), /Not done, because you were asked for something else: craftRecipe/);
    });
});

// ---- answers without a command ----

test('an answer to the goal without a command is asked again at once with a line, and after three the goal ends', async () => {
    await withOutside(async (t) => {
        const agent = await withGoal(t);
        agent.self_prompter.cooldown = 60000; // a pause would show
        quick(t);
        agent.asked[0].answer(block(PLANKS));
        (await thinking(agent, 2)).answer('I think.');
        await thinking(agent, 3);
        assert.match(agent.told.at(-1), /^Your answer had no command block.*$/);
        agent.asked[2].answer(block(PLANKS)); // which counts anew
        for (const nth of [4, 5, 6]) (await thinking(agent, nth)).answer('Hm.');
        await sleep(20);
        assert.equal(agent.asked.length, 6);
        assert.equal(agent.self_prompter.isActive(), false);
        assert.ok(agent.said.some(text => /did not use command in the last 3/.test(text)));
    });
});

test('the last word after its own goal is no answer that lacks a command', async () => {
    await withOutside(async (t) => {
        const agent = await withGoal(t);
        agent.asked[0].answer(use('endGoal'));
        (await thinking(agent, 2)).answer('Good night.');
        await sleep(20);
        assert.equal(agent.asked.length, 2);
        assert.ok(agent.said.includes('Good night.'));
    });
});

/** The bot's own prompter, with a model that takes so many milliseconds. */
const realPrompter = (answers, ms) => (agent) => Object.assign(Object.create(Prompter.prototype), {
    agent, profile: { conversing: '' }, cooldown: 0, last_prompt_time: 0,
    replaceStrings: () => Promise.resolve(''), _saveLog: () => Promise.resolve(),
    chat_model: { sendRequest: async () => { const answer = answers(agent); await sleep(ms); return answer; } },
});

test('the owner gets every answer, whenever they write', async (t) => {
    for (const print of ['log', 'warn']) t.mock.method(console, print, () => {});
    let got = 0;
    for (let at = 0; at < 14; at++) {
        await withOutside(async (t) => {
            let last = null;
            // the goal's questions have words, commands and lists for answers
            const goal = [block(PLANKS), 'Hm.', block(`${PLANKS}\n${PLANKS}`)];
            let nth = 0;
            const agent = await withGoal(t, { prompter: agent => realPrompter(() => {
                last = agent.told.at(-1);
                return last === 'who are you?' ? 'I am andy.' : goal[nth++ % 3];
            }, 26)(agent) });
            quick(t, { craftRecipe: () => sleep(12) });
            await sleep(3 + at * 9);
            agent.hear('owner', 'who are you?');
            await sleep(150);
            if (agent.said.filter(text => text === 'I am andy.').length === 1) got++;
            assert.ok(agent.self_prompter.isActive(), 'and the goal goes on');
        });
    }
    assert.equal(got, 14);
});

test('a goal does not end because the owner wrote three times while it thought', async (t) => {
    for (const print of ['log', 'warn']) t.mock.method(console, print, () => {});
    await withOutside(async (t) => {
        const agent = await withGoal(t, { prompter: realPrompter(agent => agent.told.at(-1).startsWith('hello') ? 'Hello.' : block(PLANKS), 30) });
        const begun = quick(t);
        for (let i = 0; i < 4; i++) {
            await sleep(15);
            agent.hear('owner', `hello ${i}`);
            await sleep(45);
        }
        await sleep(100);
        assert.ok(agent.self_prompter.isActive());
        assert.ok(begun.length > 0);
        assert.equal(agent.said.filter(text => text === 'Hello.').length, 4);
    });
});

// ---- the first 150 seconds of day 1 ----

test('from the first log to the stone sword takes one question, and 13 with one command each as on day 1', async () => {
    const day = JSON.parse(readFileSync(new URL('./samples/claude_day_1.json', import.meta.url), 'utf8'));
    const sword = day.findIndex(({ kind, text }) => kind === 'report' && /You crafted 1 stone_sword/.test(text));
    const played = day.slice(0, sword);
    const one_each = played.filter(({ kind }) => kind === 'task').map(({ data }) => [data.name, data.params]);
    // as crafting makes its own parts
    const at_once = [['collectBlocks', { type: 'oak_log', num: 10 }], ['craftRecipe', { recipe_name: 'wooden_pickaxe' }], ['collectBlocks', { type: 'stone', num: 8 }], ['craftRecipe', { recipe_name: 'stone_pickaxe' }], ['craftRecipe', { recipe_name: 'stone_sword' }]];
    for (const [answers, questions] of [[[at_once], 1], [one_each.map(step => [step]), 13]]) {
        await withOutside(async (t) => {
            const agent = await withGoal(t);
            const made = [];
            const makes = (ctx, thing) => { made.push(thing); ctx.log(`You crafted 1 ${thing}, and have 1 now.`); };
            quick(t, { collectBlocks: (ctx, { type, num }) => ctx.log(`${num} ${type} arrived in your inventory.`), craftRecipe: (ctx, { recipe_name }) => makes(ctx, recipe_name) });
            for (const [i, steps] of answers.entries()) (await thinking(agent, i + 1)).answer(list(...steps));
            await thinking(agent, answers.length + 1);
            assert.equal(made.at(-1), 'stone_sword');
            assert.equal(agent.asked.filter(({ answered }) => answered).length, questions);
        });
    }
});

// ---- the recording ----

test('the recording has each step when it begins, and the live chapters and the end of the day see it', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'steps-'));
    try {
        const file = path.join(dir, 'orders.jsonl');
        writeFileSync(file, '{"kind":"order","wall":1}\n');
        const events = [], state = { ended: false };
        const answer = list(['goTo', FAR], ['craftRecipe', { recipe_name: 'torch' }], ['endGoal']);
        listen(events, state)({ kind: 'answer', wall: Date.now(), text: answer, raw: answer, data: {} });
        assert.deepEqual([events.length, state.ended, commandIn(answer).steps], [1, false, 3], 'an answer alone is no step yet');

        class Steps extends StepList {}
        watchSteps(Steps, text => appendFileSync(file, text));
        const more = stepsFrom(file, events, state);
        const row = (wall) => appendFileSync(path.join(dir, 'ticks.jsonl'), `${JSON.stringify({ wall })}\n`);
        const live = new LiveRows(dir);
        const seen = [];
        const ended = [];
        await new Steps(stepsOf(parseSteps(answer)), { ended: () => null, health: () => 20, run: async () => {
            row(Date.now() - 1);
            await sleep(4);
            row(Date.now());
            seen.push(...live.take(events, more).flatMap(({ task }) => task ?? []));
            ended.push(state.ended);
            return { status: 'done', message: '' };
        } }).play();
        assert.deepEqual(seen.map(task => task.split(' ')[0]), ['goTo', 'craftRecipe', 'endGoal']);
        assert.deepEqual(ended, [false, false, true]);
        assert.deepEqual(events.slice(1).map(({ kind, data }) => [kind, data.name]), [['task', 'goTo'], ['task', 'craftRecipe'], ['task', 'endGoal']]);
        more();
        assert.equal(events.length, 4, 'each once');
    } finally {
        rmSync(dir, { recursive: true });
    }
});

test('a step that failed is counted as a fault as one alone is', () => {
    const report = 'SYSTEM: What came of your 3 steps:\n1. lookAt target=(1, 2, 3): done. You look at stone.\n2. craftRecipe recipe_name="torch": FAILED. You cannot craft torch. It takes coal.\nNot done: stats.';
    assert.equal(failureOf(report), failureOf('SYSTEM: Action output:\nYou cannot craft torch. It takes coal.'));
    assert.equal(failureOf(report.replace('FAILED', 'done')), null);
});
