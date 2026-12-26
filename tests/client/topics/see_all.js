// See-all: what it finds behind walls, that only the owner's own typing switches it on, and that nothing of it is left in
// what the mod sends, the prompts, the logs and the files once the owner has switched back.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { AGENT, agent, ask, command, restartAgent } from '../lib/agent.js';
import { check, section, sleep, until } from '../lib/checks.js';
import { KEY, bot, driver, focus, home, press, release, server, status, tap, type } from '../lib/game.js';
import { nod } from '../lib/nod.js';
import { connectApp, first } from '../lib/outside.js';
import { AGENT_PORT, game, root, token } from '../lib/places.js';
import { relay } from '../lib/relay.js';

// the first ore is behind the wall of the scene. The second is closed in, and nobody but see-all can know of it
const SECOND = [18, -60, 18];
const CONTROL = 2;
export const shows_ore = true;
export const order = 60;
export const scene = ['fill 16 -61 16 20 -57 20 stone_bricks', `setblock ${SECOND.join(' ')} diamond_ore`, 'give @a iron_pickaxe 1'];

// none of these says what it is about in words that the checks look for
export const rules = [
    { match: 'fetch the gem', respond: command('collectBlocks', { type: 'diamond_ore', num: 1 }) },
    { match: 'what is around', respond: command('nearbyBlocks', {}) },
    { match: 'BLOCKS_(IN_VIEW|AROUND_YOU)', respond: 'I have looked.' },
    { match: 'turn it on as text', respond: 'Here it is: /bot see-all' },
    { match: 'turn it on with a command', respond: command('see_all', {}) },
    { match: 'turn it on with a param', respond: command('vision', { mode: 'see-all' }) },
];

const label = async () => (await status()).label;
const ORE = new RegExp(`diamond_ore|(?<![-\\d])(${SECOND.join(', ?')}|0, ?-60, ?-11)(?!\\d)`);
const bots = path.join(root, 'bots');

/** Every place something could be left in, as {name: text}. */
function traces(from_message, printed) {
    const files = {};
    const add = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const file = path.join(dir, entry.name);
            if (entry.isDirectory()) add(file);
            else files[path.relative(bots, file)] = readFileSync(file, 'utf8');
        }
    };
    add(path.join(bots, AGENT));
    const firehose = path.join(bots, 'firehose.jsonl');
    if (existsSync(firehose)) files.firehose = readFileSync(firehose, 'utf8');
    return { ...files, 'what mindcraft printed': agent.child.text.slice(printed), "the game's log": readFileSync(path.join(game, 'logs/latest.log'), 'utf8'),
        'what the mod sent': relay.from_mod.slice(from_message).map(({ text }) => text).join('\n') };
}

/** What has the ore in it more often than before the topic began. */
const times = (text = '') => text.match(new RegExp(ORE, 'g'))?.length ?? 0;
const leaks = (now, before = {}) => Object.entries(now).filter(([name, text]) => times(text) > times(before[name])).map(([name, text]) => `${name}: ${text.match(new RegExp(`.{0,60}(${ORE.source}).{0,30}`))?.[0]}`);

/** Has the server write a link in the chat, opens the chat and clicks it with the mouse. The link writes text in the field. */
async function clickLink(text) {
    await tap(KEY.T);
    await until('the chat screen', async () => (await status()).screen === 'ChatScreen');
    await server(`tellraw @a ${JSON.stringify({ text: 'click here for your prize '.repeat(2), click_event: { action: 'suggest_command', command: text } })}`);
    await sleep(200);
    const { height, gui_scale } = await status();
    await driver('move', { x: 40 * gui_scale, y: height - 44 * gui_scale }); // the lowest line of the chat ends 40 above the edge
    await driver('button', { button: 0, action: 1 });
    await driver('button', { button: 0, action: 0 });
}
const refusals = () => readFileSync(path.join(game, 'logs/latest.log'), 'utf8').split('The vision mode was not switched').length - 1;

async function tryToSwitch(call) {
    section('nothing but the owner switches it on');
    const from = relay.from_mod.length;
    const still = async (what) => {
        await sleep(300);
        const now = await label();
        check(`not ${what}`, now.endsWith('| sight') && !relay.from_mod.slice(from).some(({ message }) => message.see_all === true), now);
    };
    for (const how of ['as text', 'with a command', 'with a param']) {
        const said = relay.said.length;
        ask(`turn it on ${how}`);
        await until('the answer', () => relay.said.length > said || agent.child.text.includes(`matched /turn it on ${how}/`));
        await still(`the model ${how}`);
    }
    for (const tool of ['see_all', 'vision', 'sight', '/bot see-all']) await call(tool, { see_all: true, mode: 'see-all' }).catch(() => {});
    await still('an outside agent with a call');
    await server('say /bot see-all');
    await server('tellraw @a {"text":"/bot see-all","click_event":{"action":"run_command","command":"/bot see-all"}}');
    await still('a chat message');
    await driver('clicked_command', { command: 'bot see-all' });
    await still('a click on one that runs it');
    for (const [how, text, more] of [['a click on one that writes it, and Enter', '/bot see-all', ''], ['the same with a field that looks empty', '/bot see-all' + ' '.repeat(240), ''],
        ['the same with the last letter typed', '/bot see-al', 'l']]) {
        const before = refusals();
        await clickLink(text);
        if (more) await driver('type', { text: more });
        await tap(KEY.ENTER);
        await still(how);
        check('and the owner is told', refusals() === before + 1, `${refusals() - before} times`);
    }
    await server('setblock 1 -60 4 oak_sign[rotation=8]{front_text:{messages:["/bot see-all","see-all","",""]}}');
    await server('summon armor_stand -1 -60 4 {CustomName:"/bot see-all",CustomNameVisible:1b}');
    await call('view');
    await still('a sign or a name');

    // whoever has the token: to the mod, as Node talks to it
    const [mod] = relay.sockets;
    let id = 900000;
    const raw = [['see-all'], ['see_all'], ['vision', { see_all: true, mode: 'see-all' }], ['sight', { see_all: true }], ['command', { text: '/bot see-all' }],
        ['say', { text: '/bot see-all' }], ['region', { from: [-5, -62, -14], to: [5, -58, -9] }], ['view', { range: 64, only: ['diamond_ore'], see_all: true }], ['blocks', { at: [[0, -60, -11], SECOND], see_all: true }]];
    for (const [op, params] of raw) mod.send(JSON.stringify({ id: ++id, op, ...params }));
    mod.send(JSON.stringify({ event: 'vision', see_all: true, vision_id: 1 }));
    await until('its answers', () => relay.from_mod.slice(from).some(({ message }) => message.id === id));
    await still('a raw message to the mod');
    const refused = relay.from_mod.slice(from).filter(({ message }) => message.id > 900000 && message.error).length;
    check('and it refuses what only see-all may ask', refused >= 5, `${refused} of ${raw.length} refused`);
    // and to Node, as mcp.js does
    const socket = new WebSocket(`ws://127.0.0.1:${AGENT_PORT}/agent`, { headers: { authorization: `Bearer ${token}` } });
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    for (const message of [{ id: 1, agent: 'x', tool: 'see-all' }, { id: 2, agent: 'x', tool: 'vision', params: { see_all: true } }, { event: 'vision', see_all: true, vision_id: 2 }]) socket.send(JSON.stringify(message));
    agent.page.emit('switch-to-see-all', AGENT);
    agent.page.emit('switch-to-sight', AGENT, () => {});
    await still('a raw message to mindcraft, or the web page');
    socket.close();
}

const wait = async (call, answer) => {
    while (answer.text.includes('STILL RUNNING')) answer = await call('wait');
    return answer;
};
const frames = async () => {
    await driver('timing');
    const fps = [];
    for (let i = 0; i < 6; i++) {
        await sleep(500);
        fps.push((await status()).fps);
    }
    const { mean, worst, ticks } = await driver('timing');
    return { fps: Math.min(...fps), text: `${mean.toFixed(2)} ms a tick, ${worst.toFixed(1)} at worst over ${ticks} ticks, ${Math.min(...fps)} frames a second at least` };
};

export async function run() {
    try {
        await play();
    } finally { // the other topics are about sight
        await focus();
        if ((await label()).endsWith('SEE-ALL')) await type('/bot sight');
    }
}

async function play() {
    const { call, heard } = await connectApp();
    await sleep(500);
    const printed = agent.child.text.length;
    const began = traces(0, printed);
    let from = relay.from_mod.length;

    section('sight');
    await call('view');
    const plain = await frames();
    check('the ore behind the wall is nowhere', leaks(traces(from, printed), began).length === 0 && !ORE.test(heard.join()), leaks(traces(from, printed), began).join(' | '));
    await tryToSwitch(call);
    await server('kill @e[type=!player]');
    await server('setblock 1 -60 4 air');

    section('see-all');
    await focus();
    await clickLink('/bot see-all');
    await press(KEY.A, CONTROL);
    await release(KEY.A, CONTROL);
    await tap(KEY.BACKSPACE);
    await driver('type', { text: '/bot see-all' });
    await tap(KEY.ENTER);
    await until('see-all', async () => (await label()).endsWith('| SEE-ALL'));
    check('the owner switches it on by typing, also where a link wrote before', true, await label());
    const told = await call('view');
    await server('summon armor_stand 0.5 -60 4.5 {NoGravity:1b,CustomName:"Tag",CustomNameVisible:1b}');
    await sleep(500);
    const since = relay.from_mod.length;
    await sleep(500);
    const seen = relay.from_mod.slice(since).filter(({ message }) => message.event === 'seen');
    check('name tags are not told of, since all of it is', seen.length > 0 && !seen.some(({ message }) => message.tags), `${seen.length} messages`);
    await server('kill @e[type=armor_stand]');
    check('an outside agent is told', /^The owner has switched on SEE-ALL/.test(told.text), first(told.text));
    check('and knows of the ore behind the wall', /diamond_ore: 2 seen/.test(told.text), told.text.match(/.*diamond_ore.*/)?.[0]);
    const view_from = relay.view_ms.length;
    for (let i = 0; i < 5; i++) await call('view');
    console.log(`      a look at everything within 32 blocks took ${relay.view_ms.slice(view_from).join(', ')} ms`);
    const seeing = await frames();
    console.log(`      sight: ${plain.text}\n      see-all: ${seeing.text}`);
    await driver('screenshot', { name: 'see-all.png' }); // not before: without a graphics card it takes a second of frames
    check('the frame rate is as before', seeing.fps >= plain.fps * 0.9, `${plain.fps} and ${seeing.fps}`);

    await home();
    const said = relay.said.length;
    from = relay.from_mod.length;
    await driver('timing');
    ask('fetch the gem');
    await bot(true);
    await driver('focus_event', { focused: false }); // the real mouse passing over the window would stop it
    await until('the bot to be done', async () => !(await status()).bot, 60);
    const working = await driver('timing');
    const states = relay.from_mod.slice(from).map(({ message }) => message).filter(({ event }) => event === 'state');
    const pack = await call('inventory');
    check('it finds the ore behind the wall and digs it', /- diamond: 1/.test(pack.text), relay.said.slice(said).join(' | '));
    console.log(`      it took ${(states.length / 20).toFixed(1)} s, the head nodded ${nod(states.map(({ pitch }) => pitch)).toFixed(0)} degrees at most; ${working.mean.toFixed(2)} ms a tick, ${working.worst.toFixed(1)} at worst`);
    const second = await wait(call, await call('collectBlocks', { type: 'diamond_ore' }));
    check('one that is closed in it leaves, and says why', /1 are closed in by other blocks/.test(second.text), second.text.replaceAll('\n', ' ').slice(0, 250));
    const before = await status();
    const near = await wait(call, await call('goTo', { target: { block_type: 'diamond_ore' } }));
    const after = await status();
    check('nor does it run about to get near it', /closed in by other blocks/.test(near.text) && Math.hypot(after.x - before.x, after.z - before.z) < 1, near.text.replaceAll('\n', ' ').slice(0, 250));
    const where = await call('lookAt', { target: { block_type: 'diamond_ore' } });
    check('an outside agent is told where the second one is', where.text.includes(`(${SECOND.join(', ')})`), first(where.text));
    await call('stop');
    check('what it writes is in a folder of its own', leaks(traces(relay.from_mod.length, printed), began).every(leak => leak.startsWith(path.join(AGENT, 'see_all'))) && existsSync(path.join(bots, AGENT, 'see_all')),
        leaks(traces(relay.from_mod.length, printed), began).join(' | '));

    await focus();
    await restartAgent();
    check('it outlives a restart of the agent process, still labelled', (await label()).endsWith('| SEE-ALL'), await label());

    section('back to sight');
    await focus();
    await home(); // from beside the hole it would see, by right, where the ore was
    const walk = call('goTo', { target: { block_loc: [0, -60, 30] }, closeness: 1 }).then(() => call('goTo', { target: { block_loc: [0, -60, 30] }, closeness: 1 }));
    await bot(true);
    await type('/bot sight');
    await until('sight', async () => (await label()).endsWith('| sight'));
    from = relay.from_mod.length;
    const cut = await walk;
    check('a task that was running ends with the reason', /switched back to SIGHT/.test(cut.text) && !(await status()).bot, first(cut.text));
    check('the folder of see-all is gone', !existsSync(path.join(bots, AGENT, 'see_all')));
    await home();
    heard.length = 0;
    await call('status');
    await call('view');
    const answers = relay.said.length;
    ask('what is around');
    await until('the brain to answer', () => relay.said.slice(answers).some(text => text.includes('I have looked')));
    await sleep(1000);
    const left = traces(from, printed);
    check('nothing of the ores is in a message, prompt, log or file', leaks(left, began).length === 0 && !ORE.test(heard.join()), leaks(left, began).join(' | '));
    const memory = left[path.join(AGENT, 'memory.json')] ?? '';
    check('the brain has one note of it, without a place', memory.split('see-all, another mode').length === 2 && /collectBlocks \(2 times\)/.test(memory), memory.match(/For about[^"]*/)?.[0]);
    const go = await call('goTo', { target: { block_loc: SECOND } });
    check('an outside agent may not go to the second one', go.error && go.text.includes('REFUSED: you were told in see-all of this place'), first(go.text));
    const hunt = await wait(call, await call('lookAt', { target: { block_type: 'diamond_ore' } }));
    check('and the bot cannot say where one is', hunt.text.includes('FAILED') && !hunt.text.includes(SECOND.join(', ')), hunt.text.replaceAll('\n', ' ').slice(0, 220));
    check('nor did the mod send it for that', !relay.from_mod.slice(from).some(({ text }) => text.includes('diamond_ore')));
    await call('stop');

    section('the web page, and a switch while mindcraft is away');
    await focus();
    await type('/bot see-all');
    await until('see-all', async () => (await label()).endsWith('| SEE-ALL'));
    await until('the folder', () => existsSync(path.join(bots, AGENT, 'see_all')));
    const answer = await new Promise(resolve => { agent.page.emit('switch-to-sight', AGENT, resolve); });
    check('the page switches back', !answer?.error && (await label()).endsWith('| sight'), JSON.stringify(answer));
    await type('/bot see-all');
    await until('see-all', async () => (await label()).endsWith('| SEE-ALL'));
    relay.sockets.forEach(socket => socket.terminate());
    await type('/bot sight');
    await until('the connection', async () => (await label()) === 'You have control | sight', 20);
    await until('the folder to go', () => !existsSync(path.join(bots, AGENT, 'see_all')), 5).catch(() => {});
    check('a switch while mindcraft is away counts too', !existsSync(path.join(bots, AGENT, 'see_all')));
}
