// A Claude or Codex of our own: the SDK's client, which starts the MCP server as their apps do.

import path from 'node:path';
import process from 'node:process';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { agent } from './agent.js';
import { root } from './places.js';
import { said, task } from './wall.js';

const open = new Set();
const ASKS = ['status', 'inventory', 'view', 'resume']; // tools that do nothing in the game
const SAME_TASK = [...ASKS, 'wait', 'stop'];

/** Connects an app: {call, to, heard, tools, close}. call gives {text, error}, and heard has every text it was given. */
export async function connectApp(title = 'Test App') {
    const mcp = new Client({ name: 'test-app', title, version: '1' });
    await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'src/body/mcp.js')],
        env: { ...process.env, MINDCRAFT_CLIENT_FILE: agent.file }, stderr: 'inherit' }));
    const heard = [];
    const call = async (name, args = {}) => {
        if (!SAME_TASK.includes(name)) task(name, args);
        const { content, isError } = await mcp.callTool({ name, arguments: args });
        heard.push(content[0].text);
        if (!content[0].text.includes('STILL RUNNING')) {
            if (!ASKS.includes(name)) said('report', content[0].text);
            task(null);
        }
        return { text: content[0].text, error: !!isError };
    };
    const app = {
        call,
        /** Walks there and gives how that ended. The first task of an app is answered early, to ask for its orders for creatures. */
        to: async (block_type) => {
            let answer = await call('goTo', { target: { block_type }, closeness: 2 });
            while (answer.text.includes('STILL RUNNING')) answer = await call('wait');
            return answer;
        },
        heard,
        tools: async () => (await mcp.listTools()).tools.map(tool => tool.name),
        close: async () => {
            open.delete(app);
            await mcp.close();
        },
    };
    open.add(app);
    // the owner may have stopped the bot in the topic before, which also holds for outside agents
    await call('resume', { restart_task: false });
    heard.length = 0;
    return app;
}

/** Closes what a topic left open. */
export async function closeApps() {
    for (const app of open) await app.close();
}

export const first = (text) => text.split('\n')[0].slice(0, 150);
