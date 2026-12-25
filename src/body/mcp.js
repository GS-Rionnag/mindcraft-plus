// The MCP server that lets an outside agent, such as Claude or Codex, play through the owner's Minecraft client. The agent's
// app starts it (see client-mod/README.md) and talks to it over stdin and stdout, so nothing but messages may be
// written there. It passes each call on to mindcraft, which has to be running. Without it the tools are there, and say so.

import path from 'path';
import process from 'process';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';
import { McpServer, CLIENT_INFO_META_KEY, fromJsonSchema } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { WebSocket } from 'ws';
import { clientConfig, clientFile } from './client_link.js';
import { INSTRUCTIONS, TOOLS } from './tools.js';

const ANSWER_MS = 45000; // more than any call takes
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const NOT_RUNNING = 'mindcraft is not running, or not with the setting body: "client". Do not keep trying. Ask the owner to ' +
    `start it with "node main.js" in ${root}, and to be in a Minecraft world with the mod.`;

let connection = null; // a promise of the open socket
let next_id = 1;
const waiting = new Map(); // id: function(answer)

function connect() {
    connection ??= new Promise((resolve, reject) => {
        if (!existsSync(clientFile())) throw new Error('mindcraft has never run with body "client"');
        const { port, token } = clientConfig();
        const socket = new WebSocket(`ws://127.0.0.1:${port}/agent`, { headers: { authorization: `Bearer ${token}` }, handshakeTimeout: 5000 });
        socket.on('error', reject);
        socket.once('open', () => {
            resolve(socket);
            socket.on('close', () => {
                connection = null;
                for (const answer of [...waiting.values()]) answer({ text: 'mindcraft stopped, and the task with it. Tell the owner.', error: true });
            });
        });
        socket.on('message', data => {
            const { id, ...answer } = JSON.parse(data.toString());
            waiting.get(id)?.(answer);
        });
    }).catch(error => {
        connection = null;
        throw error;
    });
    return connection;
}

async function call(agent, tool, params) {
    let socket;
    try {
        socket = await connect();
    } catch (error) {
        console.error('Could not connect to mindcraft:', error.message);
        return { text: NOT_RUNNING, error: true };
    }
    const id = next_id++;
    return new Promise(resolve => {
        const done = (answer) => {
            clearTimeout(timer);
            waiting.delete(id);
            resolve(answer);
        };
        const timer = setTimeout(() => done({ text: 'mindcraft did not answer. Call status to see how things stand.', error: true }), ANSWER_MS);
        waiting.set(id, done);
        socket.send(JSON.stringify({ id, agent, tool, params }), error => error && done({ text: NOT_RUNNING, error: true }));
    });
}

function makeServer() {
    const server = new McpServer({ name: 'mindcraft', title: 'Minecraft', version: '1.0.0' }, { instructions: INSTRUCTIONS });
    for (const { name, description, inputSchema, annotations } of TOOLS) {
        server.registerTool(name, { description, annotations, inputSchema: fromJsonSchema(inputSchema) }, async (params, ctx) => {
            // newer clients say who they are with each request, older ones when they connect
            const client = ctx.mcpReq.envelope?.[CLIENT_INFO_META_KEY] ?? server.server.getClientVersion();
            const agent = client?.title ?? client?.name;
            // the owner interrupted their agent in its own app. They want the player to stop too
            ctx.mcpReq.signal.addEventListener('abort', () => {
                call(agent, 'stop', {}).catch(error => console.error('Could not stop:', error));
            });
            const { text, error } = await call(agent, name, params);
            return { content: [{ type: 'text', text }], isError: error };
        });
    }
    return server;
}

serveStdio(makeServer, { onerror: error => console.error('MCP error:', error) });
process.stdin.on('close', () => process.exit(0)); // the app has gone. mindcraft then ends the agent's task
