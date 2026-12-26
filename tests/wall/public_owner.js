// Reads the owner's page as a browser on this PC does. It can only look: there is no code here to send that page anything but which
// tests are on the screen. Nothing a visitor sent comes here.

import { Buffer } from 'node:buffer';

const AGAIN_MS = 5000;
const ANSWER_MS = 15000;
const MOST_JSON = 32 * 1024 * 1024;
const ID = /^[\w-]{1,80}$/;
export const WIDTH = 640; // of a live picture

const good = (id) => { if (!ID.test(id)) throw new Error('not an id'); return id; };

export class OwnerPage {
    constructor({ port = 8600, told = () => {}, picture = () => {} } = {}) {
        this.at = `127.0.0.1:${port}`;
        this.told = told; // called when there is something new
        this.picture = picture; // called with a key and {at, old, body}
        this.runs = new Map(); // key: {view, now}
        this.letters = null; // null until they came
        this.reached = false;
        this.socket = null;
        this.wanted = false;
        this.looks_at = '';
        this.tried = 0;
    }

    // ---- what is asked for ----

    async _ask(where) {
        const answer = await fetch(`http://${this.at}${where}`, { redirect: 'error', signal: AbortSignal.timeout(ANSWER_MS) });
        if (!answer.ok) throw new Error(`${answer.status}`);
        return answer;
    }

    async _json(where) {
        const body = await (await this._ask(where)).text();
        if (body.length > MOST_JSON) throw new Error('too long');
        return JSON.parse(body);
    }

    films() { return this._json('/films'); }
    film(id) { return this._json(`/films/${good(id)}`); }
    wishes() { return this._json('/wishes'); }
    changed() { return this._json('/changed/all'); }
    async kept(id) { return Buffer.from(await (await this._ask(`/kept/${good(id)}`)).arrayBuffer()); }

    /** A film, or the clip of a note, as it comes. It may take long. */
    async video(id, note = null) {
        const answer = await fetch(`http://${this.at}/films/${good(id)}/${note === null ? 'video' : `note/${Number(note)}/clip.mp4`}`, { redirect: 'error' });
        if (!answer.ok) throw new Error(`${answer.status}`);
        return answer.body;
    }

    // ---- what it tells by itself ----

    open() {
        this.wanted = true;
        if (this.socket || Date.now() - this.tried < AGAIN_MS) return;
        this.tried = Date.now();
        const socket = new WebSocket(`ws://${this.at}/live`, { headers: { origin: `http://${this.at}` } });
        socket.binaryType = 'arraybuffer';
        this.socket = socket;
        this.looks_at = '';
        socket.addEventListener('message', ({ data }) => {
            if (this.socket !== socket) return;
            try {
                if (typeof data === 'string') this._hear(JSON.parse(data));
                else this._see(Buffer.from(data));
            } catch { /* one of another version */ }
        });
        socket.addEventListener('error', () => {});
        socket.addEventListener('close', () => {
            if (this.socket === socket) this._gone();
        });
    }

    _gone() {
        this.socket = null;
        this.reached = false;
        this.runs.clear();
        this.told();
    }

    close() {
        this.wanted = false;
        const { socket } = this;
        if (!socket) return;
        this._gone();
        socket.close();
    }

    _hear({ runs, keys, now, feedback }) {
        if (Array.isArray(feedback)) this.letters = feedback.filter(entry => entry && typeof entry === 'object');
        if (Array.isArray(runs) && Array.isArray(keys)) {
            this.reached = true;
            for (const view of runs) if (view && typeof view.key === 'string') this.runs.set(view.key, { ...this.runs.get(view.key), view });
            const there = new Set(keys);
            for (const key of this.runs.keys()) if (!there.has(key)) this.runs.delete(key);
        }
        if (now && this.runs.has(now.key)) this.runs.get(now.key).now = now;
        if (feedback || runs || now) this.told();
    }

    /** A picture: the length of its head, the head, and a JPEG. */
    _see(data) {
        const long = data.readUInt32BE(0);
        const { key, at, old } = JSON.parse(data.toString('utf8', 4, 4 + long));
        if (this.runs.has(key)) this.picture(key, { at, old, body: data.subarray(4 + long) });
    }

    /** Which tests are on the screen of somebody. small: one picture a second for all, whatever the owner looks at. */
    look(keys) {
        const text = JSON.stringify({ look: { tiles: Object.fromEntries(keys.map(key => [key, WIDTH])), big: null, small: true } });
        if (this.socket?.readyState !== 1 || text === this.looks_at) return;
        this.looks_at = text;
        this.socket.send(text);
    }
}
