// The real mindcraft with the mock model, and the web page to ask it things from.

import path from 'node:path';
import process from 'node:process';
import { io } from 'socket.io-client';
import { kill, start, until } from './checks.js';
import { status } from './game.js';
import { AGENT_PORT, MINDSERVER_PORT, root, tempFile, token } from './places.js';
import { said } from './wall.js';

export const AGENT = 'client_tester';

/** What the mock model answers to run a command. */
export const command = (name, params) => '```command\n' + JSON.stringify({ name, params }) + '\n```';
export const walkTo = (block_type, closeness = 2) => command('goTo', { target: { block_type }, closeness });

export const agent = { child: null, runs: [], file: null, page: null };

const CONNECTED = 'is connected to the Minecraft client of TestOwner';
export const connections = () => agent.child.text.split(CONNECTED).length - 1;
export const connected = (limit) => until('the mod to connect', connections, limit);

function launch(profile, settings = {}) {
    agent.file ??= tempFile('agent.json', { port: AGENT_PORT, token });
    agent.child = start(process.execPath, ['main.js'], { cwd: root,
        env: { ...process.env, MINDCRAFT_CLIENT_FILE: agent.file, MINDSERVER_PORT, PROFILES: JSON.stringify([profile]),
            SETTINGS_JSON: JSON.stringify({ body: 'client', init_message: '', load_memory: false, listen_cooldown: 50, ...settings }) } });
    agent.runs.push(agent.child);
}

/**
 * @param {Object[]} rules - what the mock model answers to what, the first that matches. See src/models/mock.js.
 * @param {Object} [settings] - other than the usual ones, as in settings.js.
 */
export function startAgent(rules, settings) {
    launch(tempFile('profile.json', { name: AGENT, model: { api: 'mock', params: { rules } }, embedding: 'mock' }), settings);
}

export async function openPage() {
    agent.page = io(`http://localhost:${MINDSERVER_PORT}`);
    await new Promise(resolve => { agent.page.once('connect', resolve); });
}

/** Asks the bot something from the web page. */
export const ask = (message) => {
    said('owner', message);
    return agent.page.emit('send-message', AGENT, { from: 'ADMIN', message });
};

/** Runs a command with the web page's form for it. */
export const askCommand = (name, params = {}) => new Promise(resolve => { agent.page.emit('run-command', AGENT, { name, params }, resolve); });

/** Starts the agent's process again, as the web page can. */
export async function restartAgent() {
    const before = connections();
    agent.page.emit('restart-agent', AGENT);
    await until('the mod to connect to the new process', () => connections() > before, 40);
    await until('the state of the world', async () => (await status()).label !== '');
}

/** Starts mindcraft again with a profile that has no model. It stays so. */
export async function restartWithoutModel() {
    agent.page.close();
    const before = agent.child;
    kill(before);
    await until('mindcraft to be gone', () => before.exitCode !== null || before.signalCode !== null);
    launch(path.join(root, 'profiles/outside_agents.json'));
    await connected(40);
}
