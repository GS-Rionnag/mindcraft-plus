// Plays milestone 1, or with --outside milestone 2, in a real Minecraft client, with the real agent, the mock model and a real
// MCP client.
//
// Usage: npm run test:client            (builds the mod, opens a game window for a minute or two)
//        npm run test:client -- --outside (milestone 2, the outside agents)
//        npm run test:client -- --focus (only that it plays on when the real focus comes and goes: takes it for a moment)
//
// It starts a development client in client-mod/run/dev, offline, with a new flat world, and mindcraft with body
// "client". A second mod in that client (client-mod/src/dev) plays the owner. Between the mod and mindcraft sits a relay
// that keeps everything the mod sends, so that the test can tell what left the client. It joins no server, uses no
// account and no LLM, and gives no input to the operating system.

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { WebSocket, WebSocketServer } from 'ws';
import { io } from 'socket.io-client';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const mod = path.join(root, 'client-mod');
const game = path.join(mod, 'run/dev');
const temp = mkdtempSync(path.join(tmpdir(), 'mindcraft-client-test-'));
const real_focus = process.argv.includes('--focus');
const only_outside = process.argv.includes('--outside');

const AGENT = 'client_tester';
// test clients in two worktrees can run at once when each has a slot of its own
const SLOT = 10 * Number(process.env.CLIENT_TEST_SLOT ?? 0);
const MINDSERVER_PORT = 8097 + SLOT;
const AGENT_PORT = 8796 + SLOT;
const RELAY_PORT = 8797 + SLOT;
const DRIVER_PORT = 8798 + SLOT;
const KEY = { W: 87, T: 84, TAB: 258, ENTER: 257, SLASH: 47, LEFT_ALT: 342, LEFT_WINDOWS: 343 };
const ALT = 4;

const sleep = (ms) => new Promise(resolve => { setTimeout(resolve, ms); });
const children = [];
const began = Date.now();
let failures = 0;

const section = (name) => console.log(`\n-- ${name} (${Math.round((Date.now() - began) / 1000)} s)`);

function check(what, ok, detail = '') {
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${detail === '' ? '' : `  [${detail}]`}`);
}

async function until(what, fn, seconds = 15) {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
        const value = await fn();
        if (value) return value;
        await sleep(50);
    }
    throw new Error(`Waited ${seconds} s for: ${what}`);
}

function kill(child) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
    else child.kill();
}

function start(command, args, options) {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    child.text = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { child.text += data; });
    children.push(child);
    return child;
}

// ---- the relay: records what the mod sends ----

const relay = { from_mod: [], said: [], sockets: [], views: new Map(), view_ms: [] };
function startRelay(token) {
    const server = new WebSocketServer({ host: '127.0.0.1', port: RELAY_PORT });
    server.on('connection', (from_mod, req) => {
        const to_agent = new WebSocket(`ws://127.0.0.1:${AGENT_PORT}/`, { headers: { authorization: req.headers.authorization } });
        const early = [];
        relay.sockets = [from_mod, to_agent];
        from_mod.on('message', data => {
            const text = data.toString();
            const message = JSON.parse(text);
            relay.from_mod.push({ text, message });
            if (relay.views.has(message.id)) relay.view_ms.push(Date.now() - relay.views.get(message.id));
            if (to_agent.readyState === WebSocket.OPEN) to_agent.send(text);
            else early.push(text);
        });
        to_agent.on('open', () => early.forEach(text => to_agent.send(text)));
        to_agent.on('message', data => {
            const { id, op, text } = JSON.parse(data.toString());
            if (op === 'say') relay.said.push(text);
            if (op === 'view') relay.views.set(id, Date.now());
            from_mod.send(data.toString());
        });
        to_agent.on('ping', () => from_mod.ping());
        for (const [one, other] of [[from_mod, to_agent], [to_agent, from_mod]]) {
            one.on('close', () => other.terminate());
            one.on('error', () => other.terminate());
        }
    });
    return server;
}

// ---- the driver: the owner's hands, and the state of the game ----

let driver = null;
function startDriver() {
    const waiting = new Map();
    let next = 1;
    const server = createServer(socket => {
        socket.on('error', () => {});
        const lines = createInterface({ input: socket });
        lines.on('error', () => {}); // the game closed
        lines.on('line', line => {
            const answer = JSON.parse(line);
            waiting.get(answer.id)(answer);
            waiting.delete(answer.id);
        });
        driver = (op, params = {}) => new Promise((resolve, reject) => {
            waiting.set(next, answer => answer.error ? reject(new Error(`${op}: ${answer.error}`)) : resolve(answer));
            socket.write(JSON.stringify({ id: next++, op, ...params }) + '\n');
        });
    });
    server.listen(DRIVER_PORT, '127.0.0.1');
    return server;
}

const status = () => driver('status');
const server = (command) => driver('server', { command });
const press = (key, mods = 0) => driver('key', { key, action: 1, mods });
const release = (key, mods = 0) => driver('key', { key, action: 0, mods });

/** Types a command in the game, as the owner would. */
async function type(text) {
    await press(KEY.SLASH);
    await release(KEY.SLASH);
    await until('the chat screen', async () => (await status()).screen === 'ChatScreen');
    await driver('type', { text: text.substring(1) });
    await press(KEY.ENTER);
    await release(KEY.ENTER);
}

const walking = async () => {
    const now = await status();
    return now.bot && now.down.includes('key.forward') && now;
};
const bot = (on) => until(`control to be the ${on ? 'bot' : 'owner'}'s`, async () => (await status()).bot === on);
const home = async () => {
    await server('tp @a 0.5 -60 0.5 0 0');
    await sleep(300);
};

const command = (name, params) => '```command\n' + JSON.stringify({ name, params }) + '\n```';
const walkTo = (block_type, closeness = 2) => command('goTo', { target: { block_type }, closeness });
const PROFILE = {
    name: AGENT,
    model: { api: 'mock', params: { rules: [
        { match: 'say hello', respond: 'Hello owner, only you can read this.' },
        { match: 'walk to the gold', respond: 'On my way. ' + walkTo('gold_block') },
        { match: 'walk to the lapis', respond: walkTo('lapis_block') },
        { match: 'look at the emerald', respond: command('lookAt', { target: { block_type: 'emerald_block' } }) },
        { match: 'look at the wall', respond: command('lookAt', { target: { block_type: 'stone_bricks' } }) },
        { match: 'find diamonds', respond: command('lookAt', { target: { block_type: 'diamond_ore' } }) },
        { match: 'with the goal', respond: walkTo('gold_block') },
        { match: 'Action output|done again', respond: 'That is done.' },
    ] } },
    embedding: 'mock',
};

/** With the real focus of this computer, taken and lost again. */
async function focusTest(ask) {
    section('with the real focus of this computer, and without it again');
    await driver('take_focus');
    const focused = await until('the real focus', async () => (await status()).really_focused, 5).catch(() => false);
    check('the window has the real focus', focused);
    await home();
    ask('walk to the gold');
    await until('walking', walking);
    await sleep(500);
    check('taking the focus does not stop it', (await status()).bot);
    await driver('minimize'); // the focus really goes to another window
    await until('the focus to be gone', async () => !(await status()).focused, 5);
    const left = await until('the walk to end', async () => { const now = await status(); return !now.bot && now; }, 40);
    check('really losing it does not either', Math.abs(left.z - 15.5) < 2.6, `z ${left.z.toFixed(2)}`);
}

/** A Claude or Codex of our own: the SDK's client, which starts the MCP server as their apps do. */
async function outsideTest(agent_file, restartAgent, restartWithoutModel) {
    section('an outside agent plays');
    const mcp = new Client({ name: 'test-app', title: 'Test App', version: '1' });
    await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'src/body/mcp.js')],
        env: { ...process.env, MINDCRAFT_CLIENT_FILE: agent_file }, stderr: 'inherit' }));
    const heard = [];
    const call = async (name, args = {}) => {
        const { content, isError } = await mcp.callTool({ name, arguments: args });
        heard.push(content[0].text);
        return { text: content[0].text, error: !!isError };
    };
    const to = (block_type) => call('goTo', { target: { block_type }, closeness: 2 });
    const first = (text) => text.split('\n')[0].slice(0, 150);
    console.log(`      tools: ${(await mcp.listTools()).tools.map(tool => tool.name).join(', ')}`);

    await driver('focus_event', { focused: true });
    if ((await status()).screen === 'PauseScreen') await press(256);
    await home();
    const view = await call('view');
    check('it is told what is in view', view.text.includes('gold_block') && !view.error);
    const walk = to('gold_block');
    const during = await until('walking', walking);
    await driver('screenshot', { name: '3-outside.png' });
    check('the label shows who plays', during.label === 'Test App has control | sight', during.label);
    const walked = await walk;
    const at_gold = await status();
    check('it walked to the gold and was told so', walked.text.includes('DONE') && Math.abs(at_gold.z - 15.5) < 2.6, `z ${at_gold.z.toFixed(2)}`);
    await call('stop');
    check('its stop gives the controls back', (await status()).label === 'You have control | sight');

    section('the owner takes over from it');
    await home();
    const cut = to('redstone_block');
    await until('walking', walking);
    await press(KEY.W);
    await release(KEY.W);
    const told = await cut;
    check('it is told that the owner stopped it', told.error && told.text.includes('owner took the controls'), first(told.text));
    const retry = await to('gold_block');
    check('trying again is refused', retry.error && !(await status()).bot, first(retry.text));
    await type('/bot resume');
    await until('walking', walking);
    let resumed = await call('wait');
    while (resumed.text.includes('STILL RUNNING')) resumed = await call('wait');
    check('/bot resume lets it finish', resumed.text.includes('DONE') && (await status()).z > 23, first(resumed.text));

    await type('/bot stop');
    await restartAgent();
    const after = await to('gold_block');
    check('a stop outlives a restart of the agent process', after.error && after.text.includes('owner told you to stop'), first(after.text));
    await type('/bot resume');
    await until('the answer', () => relay.said.some(text => text.includes('may act again')));
    const allowed = await to('gold_block');
    check('and /bot resume lifts it', !allowed.text.includes('told you to stop') && !allowed.error, first(allowed.text));

    section('it and the built-in brain');
    await home();
    const mine = to('redstone_block');
    await until('walking', walking);
    await type('/bot look at the emerald');
    const ended = await mine;
    check('/bot takes over from it, and it is told', ended.error && ended.text.includes(AGENT), first(ended.text));
    await until('the brain to be done', async () => !(await status()).bot);
    await type('/bot walk to the gold');
    const brain = await until('walking', walking);
    check('the label shows the brain', brain.label === `${AGENT} has control | sight`, brain.label);
    const refused = await to('redstone_block');
    check('it cannot take over from the brain', refused.error && refused.text.includes('REFUSED'), first(refused.text));
    await until('the brain to be done', async () => !(await status()).bot);

    section('what it is given');
    await home();
    await call('lookAt', { target: { block_type: 'stone_bricks' } });
    const from = relay.from_mod.length;
    const wall = await call('view');
    const hunt = await call('lookAt', { target: { block_type: 'diamond_ore' } });
    check('the ore behind the wall is not found', wall.text.includes('stone_bricks') && hunt.text.includes('FAILED'), first(hunt.text));
    check('nor is it in a result or in what the mod sent', !relay.from_mod.slice(from).some(({ text }) => text.includes('diamond_ore')) &&
        !heard.some(text => /diamond_ore: \d/.test(text)));
    await call('stop');

    section('without a model');
    relay.said.length = 0;
    await restartWithoutModel();
    await type('/bot say hello');
    const answer = await until('an answer', () => relay.said.find(text => text.includes('no brain')));
    check('/bot says that there is none', answer.includes('/bot cannot answer'), answer);
    await driver('screenshot', { name: '4-no-model.png' });
    await home();
    const alone = await to('gold_block');
    check('and the outside agent still plays, through the same connection of its app', alone.text.includes('DONE'), first(alone.text));
    await mcp.close();
    await until('its controls to go back when its app closes', async () => !(await status()).bot, 5);
    check('closing its app gives the controls back', true);
}

async function main() {
    const token = randomBytes(32).toString('hex');
    const file = (name, content) => {
        writeFileSync(path.join(temp, name), JSON.stringify(content));
        return path.join(temp, name);
    };
    startRelay(token);
    startDriver();

    mkdirSync(game, { recursive: true });
    // quiet, no welcome screens, and pausing when unfocused as in a normal game
    writeFileSync(path.join(game, 'options.txt'), ['onboardAccessibility:false', 'pauseOnLostFocus:true', 'soundCategory_master:0.0',
        'tutorialStep:none', 'renderDistance:6', 'narrator:0', 'skipMultiplayerWarning:true', 'maxFps:60'].join('\n') + '\n');

    const wrapper = path.join(mod, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
    const client = start(`"${wrapper}"`, ['--console=plain', 'runDevClient'], { cwd: mod, shell: true,
        env: { ...process.env, MINDCRAFT_CLIENT_FILE: file('mod.json', { port: RELAY_PORT, token }), MINDCRAFT_DEV_PORT: DRIVER_PORT } });
    const agent_file = file('agent.json', { port: AGENT_PORT, token });
    const mindcraft = (profile) => start(process.execPath, ['main.js'], { cwd: root,
        env: { ...process.env, MINDCRAFT_CLIENT_FILE: agent_file, MINDSERVER_PORT, PROFILES: JSON.stringify([profile]),
            SETTINGS_JSON: JSON.stringify({ body: 'client', init_message: '', load_memory: false, listen_cooldown: 50 }) } });
    const agent = mindcraft(file('profile.json', PROFILE));
    client.on('exit', code => { client.gone = true; if (!main.done) console.log(client.text.slice(-3000), '\nThe client exited with', code); });

    await until('the game window', () => { if (client.gone) throw new Error('The client did not start.'); return driver; }, 150);
    await until('the title screen', async () => { const now = await status(); return now.screen === 'TitleScreen' && !now.overlay; }, 60);
    check('the window opened without taking focus', !(await status()).really_focused);
    await driver('world', { name: `test-${Date.now()}` });
    await until('the world', async () => (await status()).x !== undefined, 60);
    await until('the mod to connect', () => agent.text.includes('is connected to the Minecraft client of TestOwner'));

    // the course: gold on open ground, diamonds behind a wall, an emerald behind glass, lapis across a pit
    // and redstone further on, with nothing in between
    for (const line of ['time set noon', 'setblock 6 -60 26 redstone_block', 'setblock 0 -60 15 gold_block', 'fill -6 -60 -8 6 -54 -8 stone_bricks', 'setblock 0 -60 -11 diamond_ore',
        'setblock 12 -60 0 emerald_block', 'fill 10 -60 -4 10 -57 4 glass', 'fill -10 -63 -8 -7 -61 8 air', 'setblock -18 -60 0 lapis_block']) await server(line);
    await home();
    await sleep(1000);

    const page = io(`http://localhost:${MINDSERVER_PORT}`);
    await new Promise(resolve => { page.once('connect', resolve); });
    const ask = (message) => page.emit('send-message', AGENT, { from: 'ADMIN', message });
    if (real_focus) {
        await focusTest(ask);
        return page.close();
    }
    if (only_outside) return outsideTest(agent_file, async () => {
        const connections = () => agent.text.split('is connected to the Minecraft client').length;
        const before = connections();
        page.emit('restart-agent', AGENT);
        await until('the mod to connect to the new process', () => connections() > before, 40);
        await until('the state of the world', async () => (await status()).label !== '');
    }, async () => {
        page.close();
        kill(agent);
        await until('mindcraft to be gone', () => agent.exitCode !== null || agent.signalCode !== null);
        const without = mindcraft(path.join(root, 'profiles/outside_agents.json'));
        await until('the mod to connect to it', () => without.text.includes('is connected to the Minecraft client of TestOwner'), 40);
    });

    section('/bot, with the window focused');
    await driver('focus_event', { focused: true });
    if ((await status()).screen === 'PauseScreen') await press(256);
    await until('the game to be on screen', async () => (await status()).screen === null);
    await type('/bot say hello');
    await until('the reply', () => agent.text.includes('full response to owner'));
    await sleep(500);
    check('a reply does not take control', !(await status()).bot);
    await driver('screenshot', { name: '1-reply.png' });

    section('walking, and what it looks like');
    const walk_from = relay.from_mod.length;
    await type('/bot walk to the gold');
    await until('walking', walking);
    await until('sprinting', async () => (await status()).down.includes('key.sprint'));
    await driver('screenshot', { name: '2-walking.png' });
    const there = await until('the bot to hand control back', async () => { const now = await status(); return !now.bot && now; }, 25);
    check('it walked to the gold block', Math.abs(there.z - 15.5) < 2.6 && there.z < 15, `z ${there.z.toFixed(2)}, gold at 15, ${there.fps} fps`);
    check('no key is held afterwards', there.down.length === 0, there.down.join());

    section('turning');
    await home();
    await type('/bot look at the emerald');
    await bot(true);
    await bot(false);
    const states = relay.from_mod.slice(walk_from).filter(({ message }) => message.event === 'state' && message.bot);
    const yaws = states.map(({ message }) => message.yaw);
    const total = yaws.slice(1).reduce((sum, yaw, i) => sum + Math.abs(yaw - yaws[i]), 0);
    // over a fifth of a second, since a slow frame shows as one jump in a single tick
    const fastest = Math.max(...yaws.slice(4).map((yaw, i) => Math.abs(yaw - yaws[i]) * 5));
    check('it turned smoothly', fastest < 450 && total > 60, `${total.toFixed(0)} degrees, at most ${fastest.toFixed(0)} per second, ${(await status()).fps} fps`);
    writeFileSync(path.join(game, 'turn.json'), JSON.stringify(yaws));

    section('the owner takes over');
    for (const [name, input, after] of [
        ['a key', () => press(KEY.W), () => release(KEY.W)],
        ['a click', () => driver('button', { button: 2, action: 1 }), () => driver('button', { button: 2, action: 0 })],
        ['the wheel', () => driver('scroll'), () => {}],
        // the first move after the cursor was grabbed may be the grab's own
        ['the mouse', async () => { await driver('move', { x: 500, y: 300 }); await driver('move', { x: 503, y: 300 }); }, () => {}],
    ]) {
        await home();
        await type('/bot walk to the gold');
        await until('walking', walking);
        await sleep(400);
        await input();
        const now = await status();
        // what is held now is only what the owner pressed
        const own = name === 'a key' ? now.down.join() === 'key.forward' : !now.down.some(key => ['key.forward', 'key.sprint'].includes(key));
        check(`${name} takes control at once and lets go of the bot's keys`, !now.bot && own, `held: ${now.down.join() || 'nothing'}`);
        await after();
    }
    const stood = (await status()).z;
    await sleep(1500);
    const still = await status();
    check('it stays stopped', !still.bot && Math.abs(still.z - stood) < 0.5);

    await type('/bot resume');
    await bot(true);
    const resumed = await until('the walk to end', async () => { const now = await status(); return !now.bot && now; }, 25);
    check('/bot resume starts the walk again from there', Math.abs(resumed.z - 15.5) < 2.6, `z ${resumed.z.toFixed(2)}`);

    await home();
    await type('/bot walk to the gold');
    await until('walking', walking);
    await type('/bot stop');
    const stopped = await status();
    check('/bot stop stops it', !stopped.bot && stopped.down.length === 0);

    section('chat');
    await home();
    await type('/bot walk to the gold');
    await until('walking', walking);
    await press(KEY.T);
    await release(KEY.T);
    await until('chat to open', async () => (await status()).screen === 'ChatScreen');
    await driver('type', { text: 'w' });
    await sleep(600);
    const chatting = await status();
    await sleep(600);
    const waited = await status();
    check('while chat is open it waits with no key held', chatting.bot && chatting.down.length === 0 && Math.abs(waited.z - chatting.z) < 0.1);
    await press(256);
    check('it carries on when chat closes', !!await until('walking again', walking));

    section('switching away and back while it walks');
    for (const [key, mods] of [[KEY.LEFT_ALT, ALT], [KEY.TAB, ALT], [KEY.LEFT_WINDOWS, 0]]) await press(key, mods);
    await driver('focus_event', { focused: false });
    await driver('move', { x: 10, y: 10 });
    await driver('scroll');
    await sleep(700);
    const away = await status();
    check('Alt, Alt+Tab, the Windows key and losing focus do not stop it', away.bot && away.down.includes('key.forward') && !away.paused, `z ${away.z.toFixed(2)}`);
    for (const [key, mods] of [[KEY.TAB, ALT], [KEY.LEFT_ALT, 0], [KEY.LEFT_WINDOWS, 0]]) await release(key, mods);
    await driver('focus_event', { focused: true });
    await driver('move', { x: 480, y: 270 });
    check('coming back does not stop it', (await status()).bot);
    await driver('move', { x: 483, y: 270 });
    check('the next mouse movement does', !(await status()).bot);

    section('in the background, asked from the web page');
    await driver('focus_event', { focused: false });
    await until('the game to pause for the owner', async () => (await status()).paused, 5);
    await home();
    ask('walk to the gold');
    const background = await until('walking', walking);
    // someone may have clicked the window, which only the minimized walk below rules out
    check('it starts from the pause menu, in a window told it has no focus', !background.paused && background.screen === null,
        background.really_focused ? 'but the window had the real focus' : 'and it had none');
    const arrived = await until('the walk to end', async () => { const now = await status(); return !now.bot && now; }, 25);
    check('and walks there', Math.abs(arrived.z - 15.5) < 2.6, `z ${arrived.z.toFixed(2)}, ${arrived.fps} fps`);
    await driver('minimize');
    await home();
    await sleep(500);
    ask('walk to the gold');
    await until('walking', walking);
    const minimized = await until('the walk to end', async () => { const now = await status(); return !now.bot && now; }, 40);
    check('also while minimized', minimized.minimized && !minimized.focused && Math.abs(minimized.z - 15.5) < 2.6, `z ${minimized.z.toFixed(2)}, ${minimized.fps} fps`);

    section('what it sees');
    await home();
    ask('look at the wall');
    await bot(true);
    await bot(false);
    ask('find diamonds');
    await bot(true);
    await bot(false);
    const everything = relay.from_mod.map(entry => entry.text).join('\n');
    check('the ore behind the wall is in nothing the mod sent', !everything.includes('diamond_ore'), `${relay.from_mod.length} messages`);
    check('the wall and the emerald behind glass are', everything.includes('stone_bricks') && everything.includes('emerald_block'));
    await server('fill 0 -60 -8 0 -59 -8 air');
    await home();
    ask('find diamonds');
    await bot(true);
    await bot(false);
    check('with a hole in the wall the ore is seen', relay.from_mod.some(entry => entry.text.includes('diamond_ore')));

    section('a pit in the way');
    await home();
    ask('walk to the lapis');
    await bot(true);
    const pit = await until('the walk to end', async () => { const now = await status(); return !now.bot && now; }, 25);
    check('it stops at the edge', pit.x > -6.4 && pit.x < -2 && pit.y > -60.1, `x ${pit.x.toFixed(2)}, pit from -6`);

    section('a goal');
    await driver('focus_event', { focused: true });
    if ((await status()).screen === 'PauseScreen') await press(256);
    await home();
    ask('!goal("stand at the gold")');
    await until('walking', walking);
    await press(KEY.W);
    await release(KEY.W);
    await sleep(5000); // it would prompt itself again after 2 seconds
    check('the owner taking over stops it too', !(await status()).bot);
    await type('/bot resume');
    check('and resume starts it again', !!await until('walking', walking));
    ask('!endGoal');
    await bot(false);

    section('losing the connection');
    await home();
    ask('walk to the gold');
    await until('walking', walking);
    relay.sockets.forEach(socket => socket.terminate());
    await sleep(150);
    const cut = await status();
    check('it lets go and gives control back', !cut.bot && cut.down.length === 0);
    await until('the mod to connect again', () => agent.text.split('is connected to the Minecraft client').length > 2);
    check('and connects again by itself', true);

    console.log(`      a look over the view took ${Math.min(...relay.view_ms)} to ${Math.max(...relay.view_ms)} ms`);
    const { said, outside_focus } = await status();
    if (outside_focus.length) console.log(`      someone else changed the focus of the window: ${outside_focus.join(', ')}`);
    check('nothing was said to the server', said.length === 0, said.join(' | '));
    page.close();
}

async function run() {
    try {
        await main();
    } catch (error) {
        failures++;
        console.log('FAIL ', error.message);
        if (driver) console.log(JSON.stringify(await Promise.race([status(), sleep(2000)]).catch(() => null)));
    }
    main.done = true;
    writeFileSync(path.join(game, 'agent.log'), children.slice(1).map(child => child.text).join('\n----\n'));
    children.forEach(kill);
    await sleep(500);
    rmSync(temp, { recursive: true, force: true });
    console.log(`\n${failures ? `${failures} FAILED` : 'All passed'} in ${Math.round((Date.now() - began) / 1000)} s. Screenshots: ${path.join(game, 'screenshots')}`);
    process.exit(failures ? 1 : 0);
}

run().catch(error => {
    console.error(error);
    process.exit(1);
});
