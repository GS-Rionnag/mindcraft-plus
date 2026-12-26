import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, readFileSync } from 'fs';
import { setSettings } from '../../src/agent/settings.js';
import { History } from '../../src/agent/history.js';

const name = 'unit_test_history';
after(() => rmSync(`./bots/${name}`, { recursive: true, force: true }));

// summarizing prints the whole memory, which here is thousands of filler characters
const console_log = console.log;
console.log = () => {};
after(() => { console.log = console_log; });

// a history whose model answers every request for a summary with one of the given length
function historyWithSummary(length, settings = {}) {
    setSettings({ max_messages: 15, ...settings });
    const agent = { name, prompter: { promptMemSaving: async () => 'x'.repeat(length) } };
    return new History(agent);
}

test('a memory summary of the length that was asked for is kept whole', async () => {
    const history = historyWithSummary(4000);
    await history.summarizeMemories([]);
    assert.equal(history.memory.length, 4000);
});

test('a summary that overshoots a little is kept whole too', async () => {
    const history = historyWithSummary(5500);
    await history.summarizeMemories([]);
    assert.equal(history.memory.length, 5500);
});

test('a summary far over the limit is cut off and says so', async () => {
    const history = historyWithSummary(9000);
    await history.summarizeMemories([]);
    assert.ok(history.memory.startsWith('x'.repeat(6000) + '...'));
    assert.match(history.memory, /Memory truncated to 6000 chars/);
});

test('the limit comes from the max_memory_chars setting', async () => {
    const history = historyWithSummary(2000, { max_memory_chars: 1000 });
    assert.equal(history.max_memory_chars, 1000);
    await history.summarizeMemories([]);
    assert.match(history.memory, /Memory truncated to 1500 chars/);
});

test('an empty summary leaves the old memory alone', async () => {
    const history = historyWithSummary(0);
    history.memory = 'what I knew before';
    await history.summarizeMemories([]);
    assert.equal(history.memory, 'what I knew before');
});

test('a turn is stored with the time it was added, and the model gets it without', async () => {
    const history = historyWithSummary(100, { max_messages: 6 });
    let summarized = null;
    history.agent.prompter.promptMemSaving = async (turns) => { summarized = turns; return 'summary'; };
    history.agent.self_prompter = { state: 0, isStopped: () => true };
    const before = Date.now();
    await history.add('someone', 'hello');
    assert.ok(history.turns[0].time >= before);
    assert.deepEqual(history.getHistory(), [{ role: 'user', content: 'someone: hello' }]);
    for (let i = 0; i < 5; i++) await history.add(i % 2 ? 'someone' : name, 'turn ' + i);
    assert.ok(summarized.length > 0 && summarized.every(turn => !('time' in turn)), 'the summary is asked for without times');
    const stored = JSON.parse(readFileSync(history.full_history_fp, 'utf8'));
    assert.ok(stored.length > 0 && stored.every(turn => Number.isFinite(turn.time)), 'and the file keeps them');
});

// ---- beside the game, in the owner's client ----

const ticks = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** A history in the client, whose model answers when the test does. */
function besideTheGame(max_messages) {
    const history = historyWithSummary(1, { body: 'client', max_messages: 30 });
    const asked = [];
    history.agent.prompter = { profile: { max_messages }, promptMemSaving: turns => new Promise((resolve, reject) => asked.push({ turns, resolve, reject })) };
    const say = async (count) => { for (let i = 0; i < count; i++) await history.add(i % 2 ? name : 'system', `turn ${history.turns.length}`); };
    return { history, asked, say };
}

test('a profile has its own number of messages, and else the setting counts', () => {
    assert.equal(besideTheGame(80).history.max_messages, 80);
    assert.equal(besideTheGame(undefined).history.max_messages, 30);
    const { max_messages, cooldown } = JSON.parse(readFileSync(new URL('../../profiles/claude_code.json', import.meta.url), 'utf8'));
    assert.deepEqual([max_messages, cooldown], [80, 0]);
});

test('in the client nobody waits for a summary, the old turns stay until it has come, and only one is made at a time', async () => {
    const { history, asked, say } = besideTheGame(8);
    await say(12); // would never end if it waited
    await ticks();
    assert.equal(asked.length, 1);
    assert.equal(history.getHistory().length, 12);
    assert.equal(history.memory, '');
    const { length } = asked[0].turns;
    assert.equal(length, 6);
    asked[0].resolve('what happened');
    await history.compacting;
    assert.equal(history.memory, 'what happened');
    assert.deepEqual(history.turns.map(({ content }) => content), Array.from({ length: 6 }, (_, i) => `turn ${i + 6}`));
    assert.equal(asked.length, 1);
    await say(2);
    await ticks();
    assert.equal(asked.length, 2, 'the next one when there are as many again');
    asked[1].resolve('more');
    await history.compacting;
});

test('a summary that does not come loses no turns, and is not asked for again at every message', async () => {
    const { history, asked, say } = besideTheGame(8);
    history.memory = 'before';
    await say(8);
    await ticks();
    asked[0].resolve('My brain disconnected, try again.');
    await history.compacting;
    assert.deepEqual([history.memory, history.turns.length], ['before', 8]);
    await say(1);
    await ticks();
    assert.equal(asked.length, 1);
    await say(1);
    await ticks();
    assert.equal(asked.length, 2);
    const error = console.error;
    console.error = () => {};
    asked[1].reject(new Error('gone'));
    await history.compacting;
    console.error = error;
    assert.equal(history.turns.length, 10);
    // not for ever, or no question would fit in the model any more
    let most = 0;
    for (let i = 2; i < 9 && history.turns.length >= most; i++) {
        most = history.turns.length;
        await say(2);
        await ticks();
        asked[i]?.resolve('');
        await history.compacting;
    }
    assert.deepEqual([most, history.turns.length], [14, 10]);
    assert.equal(history.memory, 'before');
});

test('a summary that comes after the chat was cleared brings nothing back', async () => {
    const { history, asked, say } = besideTheGame(8);
    await say(8);
    await ticks();
    history.clear();
    await say(3);
    asked[0].resolve('what happened');
    await history.compacting;
    assert.deepEqual([history.memory, history.turns.length], ['', 3]);
});

test('with mineflayer a message waits for the summary, as before', async () => {
    const history = historyWithSummary(1, { max_messages: 4 });
    let answer;
    history.agent.prompter.promptMemSaving = () => new Promise(resolve => { answer = resolve; });
    for (let i = 0; i < 3; i++) await history.add('system', `turn ${i}`);
    let added = false;
    const last = history.add('system', 'turn 3').then(() => { added = true; });
    await ticks();
    assert.equal(added, false);
    answer('summary');
    await last;
    assert.deepEqual([history.memory, history.turns.length], ['summary', 1]);
});
