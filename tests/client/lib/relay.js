// Sits between the mod and mindcraft and keeps what the mod sends, so that a test can tell what left the client.

import { WebSocket, WebSocketServer } from 'ws';
import { AGENT_PORT, RELAY_PORT } from './places.js';

export const relay = {
    from_mod: [], asked: [], // {text, message}
    said: [], // what the bot showed to the owner
    sockets: [],
    views: new Map(),
    view_ms: [],
};

export function startRelay() {
    const server = new WebSocketServer({ host: '127.0.0.1', port: RELAY_PORT });
    server.on('connection', (from_mod, req) => {
        const to_agent = new WebSocket(`ws://127.0.0.1:${AGENT_PORT}/`, { headers: { authorization: req.headers.authorization } });
        const early = [];
        relay.sockets = [from_mod, to_agent];
        relay.views.clear();
        from_mod.on('message', data => {
            const text = data.toString();
            const message = JSON.parse(text);
            relay.from_mod.push({ text, message });
            if (relay.views.has(message.id)) relay.view_ms.push(Date.now() - relay.views.get(message.id));
            relay.views.delete(message.id);
            if (to_agent.readyState === WebSocket.OPEN) to_agent.send(text);
            else early.push(text);
        });
        to_agent.on('open', () => early.forEach(text => to_agent.send(text)));
        to_agent.on('message', data => {
            const { id, op, text } = JSON.parse(data.toString());
            if (['aim', 'hold'].includes(op)) relay.asked.push({ after: relay.from_mod.length, message: JSON.parse(data.toString()) });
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
