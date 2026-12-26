// The opened test as a video: H.264 packets from the server, decoded by the browser and drawn on a canvas.
//
// A <video> element holds back a second or more. Here a picture shows as long after it was drawn as the line needs, and a little
// longer when the line is uneven. What comes too late is decoded, since later pictures build on it, and not shown.

const EVEN_OUT_MS = 150; // the longest a picture waits so that the next ones come evenly
const RECENT = 180; // packets by which the line is judged
const GOT_MS = 80; // how often the other side is told what has arrived
const QUIET_MS = 2500; // no packet for so long: the line is broken
const AGAIN_MS = 5000;

/** Where in a picture its units begin: [{type, at}]. */
export function units(data) {
    const found = [];
    for (let i = 0; i + 3 < data.length; i++) {
        if (data[i] || data[i + 1] || data[i + 2] !== 1) continue;
        found.push({ type: data[i + 3] & 31, at: i + 3 });
        if (found.at(-1).type === 1 || found.at(-1).type === 5) break; // the picture itself, and nothing follows that matters here
        i += 3;
    }
    return found;
}

/** What the decoder has to know, from a key picture: "avc1.640020". null if this is none. */
export function codecOf(data) {
    const all = units(data);
    const sps = all.find(({ type }) => type === 7);
    if (!sps || !all.some(({ type }) => type === 5)) return null;
    return `avc1.${[...data.subarray(sps.at + 1, sps.at + 4)].map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** How long after it was drawn a picture is shown, from how long the last ones took to come. */
export function delayFor(took) {
    if (!took.length) return 0;
    const sorted = [...took].sort((a, b) => a - b);
    return Math.min(sorted[Math.floor(0.95 * (sorted.length - 1))] + 4, sorted[0] + EVEN_OUT_MS);
}

export class Video {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {function} changed - called when pictures begin or stop to come
     */
    constructor(canvas, changed) {
        this.canvas = canvas;
        this.draw = canvas.getContext('2d', { alpha: false, desynchronized: true });
        this.changed = changed;
        this.key = null;
        this.shows = false;
    }

    /** Shows this run, or nothing if key is null. */
    open(key) {
        if (key === this.key) return;
        this._stop();
        this.key = key;
        if (key && 'VideoDecoder' in globalThis) this._start();
    }

    _start() {
        clearTimeout(this.again);
        const socket = new WebSocket(`ws://${location.host}/video`);
        socket.binaryType = 'arraybuffer';
        Object.assign(this, { socket, offset: 0, waiting: [], took: [], got: 0, delay: null, faults: 0, since: null, heard: performance.now(), came: 0, bytes: 0, drawn: 0, counted: performance.now() });
        socket.addEventListener('open', () => socket.send(JSON.stringify({ open: { key: this.key, width: 1280, height: 720, fps: 60 } })));
        socket.addEventListener('message', ({ data }) => {
            if (this.socket !== socket) return;
            if (typeof data !== 'string') return this._packet(data);
            const said = JSON.parse(data);
            if (said.offset !== undefined) this.offset = said.offset;
            if (said.end) {
                this.reason = said.end;
                this._stop();
                if (said.again) this._later();
            }
        });
        socket.addEventListener('close', () => {
            if (this.socket !== socket) return;
            this._stop();
            this._later();
        });
        // by a clock and not with a packet: the last ones of a bunch must be told too, or the other side waits for them for ever
        let told = -1, told_at = 0;
        this.telling = setInterval(() => {
            if (socket.readyState !== WebSocket.OPEN || told === this.got && performance.now() - told_at < 1000) return;
            told = this.got;
            told_at = performance.now();
            socket.send(JSON.stringify({ got: told }));
        }, GOT_MS);
        const frame = () => {
            if (this.socket !== socket) return;
            this._show();
            requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
    }

    _later() {
        this.again = setTimeout(() => { if (this.key) this._start(); }, AGAIN_MS);
    }

    _stop() {
        clearTimeout(this.again);
        clearInterval(this.telling);
        const { socket } = this;
        this.socket = null;
        socket?.close();
        this._closeDecoder();
        this._shown(false);
    }

    _closeDecoder() {
        if (this.decoder && this.decoder.state !== 'closed') this.decoder.close();
        this.decoder = null;
        this.newest?.close();
        this.newest = null;
    }

    _shown(shows) {
        if (this.shows === shows) return;
        this.shows = shows;
        this.changed();
    }

    _packet(buffer) {
        const now = Date.now();
        this.heard = performance.now();
        const size = new DataView(buffer).getUint32(0);
        const about = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
        const data = new Uint8Array(buffer, 4 + size);
        this.got = about.n;
        if (!data.length) return;
        this.came++;
        this.bytes += data.length;
        const at = about.at + this.offset; // by the clock of this computer
        this.took.push(now - at);
        if (this.took.length > RECENT) this.took.shift();
        // a jump of the delay would be a jump in the film, unless pictures come too late anyway
        const right = delayFor(this.took);
        this.delay = this.delay === null || Math.abs(right - this.delay) > 200 ? right : this.delay + Math.max(-0.5, Math.min(4, right - this.delay));
        this.waiting.push({ at, key: about.key, data });
    }

    _decode({ at, key, data }) {
        if (!this.decoder) {
            const codec = key && codecOf(data);
            if (!codec) return this._askForKey();
            const decoder = new VideoDecoder({
                output: picture => {
                    if (this.decoder !== decoder) return picture.close();
                    this.newest?.close(); // it came and went between two pictures of the screen
                    this.newest = picture;
                },
                error: error => {
                    if (this.decoder !== decoder) return;
                    console.warn('video:', error.message);
                    this._closeDecoder();
                    this._askForKey();
                    if (++this.faults > 5) { // this browser cannot, and the single pictures go on
                        this._stop();
                    }
                },
            });
            this.decoder = decoder;
            decoder.configure({ codec, optimizeForLatency: true, hardwareAcceleration: this.faults > 2 ? 'prefer-software' : 'no-preference' });
        }
        try {
            this.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: Math.round(at * 1000), data }));
        } catch { // it was closed by a fault that is told apart
            this._closeDecoder();
            this._askForKey();
        }
    }

    _askForKey() {
        if (performance.now() - (this.asked ?? 0) < 400) return;
        this.asked = performance.now();
        if (this.socket?.readyState === WebSocket.OPEN) this.socket.send('{"key":true}');
    }

    /** How well it goes, for whoever measures: data-video on the canvas, once a second. */
    _count() {
        const s = (performance.now() - this.counted) / 1000;
        if (s < 1) return;
        const each = (sum) => Math.round(sum / s * 10) / 10;
        this.canvas.dataset.video = JSON.stringify({ came: each(this.came), drawn: each(this.drawn), mbit: each(this.bytes * 8 / 1e6), delay_ms: Math.round(Date.now() - this.at), waits_ms: Math.round(this.delay), fastest_ms: Math.round(Math.min(...this.took)), faults: this.faults });
        Object.assign(this, { came: 0, bytes: 0, drawn: 0, counted: performance.now() });
    }

    /** With each picture of the screen: what is due goes to the decoder, and the newest it gave is drawn. */
    _show() {
        this._count();
        if (performance.now() - this.heard > QUIET_MS && this.shows) this._shown(false);
        const due = Date.now() - (this.delay ?? 0) + 8;
        while (this.waiting.length && this.waiting[0].at <= due) this._decode(this.waiting.shift());
        // a decoder that cannot keep up begins anew with the next key picture, and never shows what is long gone
        if (this.decoder?.decodeQueueSize > 30) {
            this._closeDecoder();
            this._askForKey();
        }
        const picture = this.newest;
        if (!picture) return;
        this.newest = null;
        const { displayWidth: width, displayHeight: height } = picture;
        if (this.canvas.width !== width || this.canvas.height !== height) Object.assign(this.canvas, { width, height });
        this.draw.drawImage(picture, 0, 0);
        this.at = picture.timestamp / 1000;
        this.drawn++;
        picture.close();
        this.since ??= performance.now();
        this._shown(true);
    }

    /** The picture on the screen as a sharp JPEG: {at, body}. null when none shows. */
    async take() {
        if (!this.shows) return null;
        const { at } = this;
        const body = await new Promise(resolve => { this.canvas.toBlob(resolve, 'image/jpeg', 0.92); });
        return body && { at: Math.round(at), body };
    }
}
