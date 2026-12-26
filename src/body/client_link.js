import { Buffer } from 'buffer';
import { EventEmitter } from 'events';
import { randomBytes, timingSafeEqual } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import path from 'path';
import process from 'process';
import { WebSocketServer } from 'ws';

const PROTOCOL = 16; // the mod's number for the messages below. Both change together
const DEFAULT_PORT = 8790;
const PING_MS = 1000; // the mod lets go of everything when it hears nothing for 5 seconds
const SILENCE_MS = 5000;
const ANSWER_MS = 10000;

/** Where the port and token are kept, which the mod reads too: in the user's home folder, so nothing has to be copied. */
export function clientFile() {
    return process.env.MINDCRAFT_CLIENT_FILE || path.join(homedir(), '.mindcraft-plus', 'client.json');
}

/** Reads the port and token, and makes them the first time. */
export function clientConfig(file = clientFile()) {
    if (existsSync(file)) {
        const config = JSON.parse(readFileSync(file, 'utf8'));
        if (!Number.isInteger(config.port) || typeof config.token !== 'string' || config.token.length < 32)
            throw new Error(`${file} does not hold a port and a token. Delete it to have a new one made.`);
        return config;
    }
    const config = { port: DEFAULT_PORT, token: randomBytes(32).toString('hex') };
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(config, null, 4), { mode: 0o600 });
    return config;
}

/**
 * The connection to the mod in the owner's client. Node listens, on this computer only, and the mod connects with the
 * token. One mod at a time. The MCP servers of outside agents (mcp.js) connect to the same port, at /agent, and are handed
 * on with the event 'agent'.
 *
 * Node sends {id, op, ...} and gets back {id, ...} or {id, error}. The mod sends {event, ...} by itself. Emits
 * 'connected' with the mod's hello, 'disconnected', and 'event' with everything else the mod sends.
 */
export class ClientLink extends EventEmitter {
    constructor({ port, token }) {
        super();
        this.port = port;
        this.token = Buffer.from(`Bearer ${token}`);
        this.socket = null;
        this.next_id = 1;
        this.asked = new Map(); // id: {op, resolve, reject, timer}
    }

    /** Starts listening. Rejects when the port is taken, as by another bot that plays through a client. */
    async listen() {
        this.server = new WebSocketServer({ host: '127.0.0.1', port: this.port, maxPayload: 4 * 1024 * 1024, verifyClient: ({ req }) => this._allowed(req) });
        await new Promise((resolve, reject) => {
            this.server.once('listening', resolve);
            this.server.once('error', reject);
        });
        this.port = this.server.address().port;
        this.server.on('error', err => console.error('Client link error:', err));
        this.server.on('connection', (socket, req) => {
            if (req.url === '/agent') this.emit('agent', socket);
            else this._connected(socket);
        });
    }

    close() {
        clearInterval(this.pinging);
        for (const socket of this.server.clients) socket.terminate();
        return new Promise(resolve => this.server.close(() => resolve()));
    }

    get connected() {
        return this.socket !== null;
    }

    _allowed(req) {
        // a web page in the owner's browser can reach this port too, and browsers always say which page it is
        if (req.headers.origin !== undefined) return false;
        // and a name of its own that it has pointed at this computer would be in Host
        if (![`127.0.0.1:${this.port}`, `localhost:${this.port}`].includes(req.headers.host)) return false;
        const given = Buffer.from(req.headers.authorization ?? '');
        return given.length === this.token.length && timingSafeEqual(given, this.token) && (req.url === '/agent' || this.socket === null);
    }

    _connected(socket) {
        if (this.socket) return socket.terminate(); // two came in at once
        this.socket = socket;
        let heard = Date.now();
        clearInterval(this.pinging);
        this.pinging = setInterval(() => {
            if (Date.now() - heard > SILENCE_MS) return socket.terminate();
            socket.ping();
        }, PING_MS);
        socket.on('pong', () => { heard = Date.now(); });
        socket.on('error', err => console.error('Client link error:', err.message));
        socket.on('message', data => {
            // what was read with the hello of an outdated mod still comes after terminate(), and has the address of the server in it
            if (socket.readyState !== socket.OPEN) return;
            heard = Date.now();
            let message;
            try { message = JSON.parse(data.toString()); } catch { return socket.terminate(); }
            this._received(message);
        });
        socket.on('close', () => {
            clearInterval(this.pinging);
            this.socket = null;
            for (const { reject, timer } of this.asked.values()) {
                clearTimeout(timer);
                reject(new Error('The Minecraft client disconnected.'));
            }
            this.asked.clear();
            this.emit('disconnected');
        });
    }

    _received(message) {
        if (message.event === 'hello') {
            if (message.protocol !== PROTOCOL) {
                console.error(`The mod in the Minecraft client is of another version (it speaks ${message.protocol}, this speaks ${PROTOCOL}). Build and install it again.`);
                return this.socket.terminate();
            }
            this.emit('connected', message);
        } else if (message.event) {
            this.emit('event', message);
        } else {
            const asked = this.asked.get(message.id);
            if (!asked) return;
            this.asked.delete(message.id);
            clearTimeout(asked.timer);
            if (message.error) asked.reject(new Error(message.error));
            else asked.resolve(message);
        }
    }

    /** Gives up on the questions of these kinds that are not answered yet. An answer that still comes reaches nobody. */
    giveUp(ops, why) {
        for (const [id, { op, reject, timer }] of [...this.asked]) {
            if (!ops.includes(op)) continue;
            this.asked.delete(id);
            clearTimeout(timer);
            reject(new Error(why));
        }
    }

    /** Asks the mod for something, and gives its answer. */
    ask(op, params = {}) {
        return new Promise((resolve, reject) => {
            if (!this.socket) return reject(new Error('The Minecraft client is not connected.'));
            const id = this.next_id++;
            const timer = setTimeout(() => {
                this.asked.delete(id);
                reject(new Error(`The Minecraft client did not answer (${op}).`));
            }, ANSWER_MS);
            this.asked.set(id, { op, resolve, reject, timer });
            this.socket.send(JSON.stringify({ id, op, ...params }));
        });
    }
}
