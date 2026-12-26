// The video of the test that is opened, from its computer to the pages. One at a time: a game draws for it, and the
// graphics card has one encoder for all.

const WIDEST = 1920;
const FASTEST = 120;
const CLOCK_MS = 2000;
const STATE_MS = 1000; // a state older than this is asked for again
const SLOW_PAGE = 4 * 1024 * 1024; // bytes that wait for a page, above which it gets none until the next key picture

const within = (value, least, most, usual) => Math.min(most, Math.max(least, Math.round(Number(value)) || usual));

export class LiveVideo {
    constructor(wall) {
        this.wall = wall;
        this.now = null; // {key, entry, handle, pages: Map(socket: {got, whole}), told, stated}
    }

    /** Whether pictures of this run come as a video now. */
    comes(key) { return this.now?.key === key && Date.now() - this.now.told < STATE_MS; }

    /** Whether the video also tells what the test does now. */
    tells(key) { return this.now?.key === key && Date.now() - this.now.stated < STATE_MS; }

    connect(socket) {
        socket.on('message', data => {
            let message;
            try { message = JSON.parse(data.toString()) ?? {}; } catch { return; }
            if (message.open) this._open(socket, message.open);
            const page = this.now?.pages.get(socket);
            if (!page) return;
            if (message.got !== undefined) {
                page.got = Number(message.got) || 0;
                // the slowest page says how much may be on its way
                this.now.handle?.got(Math.min(...[...this.now.pages.values()].map(({ got }) => got)));
            }
            if (message.key) this.now.handle?.key();
        });
        socket.on('close', () => this._leave(socket));
        socket.on('error', () => {});
    }

    _leave(socket) {
        const { now } = this;
        if (!now?.pages.delete(socket) || now.pages.size) return;
        this.now = null;
        clearInterval(now.clock);
        now.handle?.close();
    }

    _open(socket, { key, width, height, fps }) {
        this._leave(socket);
        const entry = this.wall.runs.get(key);
        if (!entry?.view?.video) return this._say(socket, { end: 'This test gives no video', again: true });
        if (this.now && this.now.key !== key) this._end('Another test was opened', false);
        if (this.now) {
            this.now.pages.set(socket, { got: 0, whole: false });
            this._say(socket, { offset: entry.machine.offset });
            return this.now.handle?.key();
        }
        const now = { key, entry, handle: null, pages: new Map([[socket, { got: 0, whole: false }]]), told: 0, stated: 0 };
        this.now = now;
        const tell = () => { for (const page of now.pages.keys()) this._say(page, { offset: entry.machine.offset }); };
        now.tell = tell;
        now.clock = setInterval(tell, CLOCK_MS);
        const size = { width: within(width, 320, WIDEST, 1280), height: within(height, 180, WIDEST, 720), fps: within(fps, 1, FASTEST, 60) };
        const handle = entry.machine.video(entry.run.id, size, packet => { if (this.now === now) this._packet(now, packet); }, why => { if (this.now === now) this._end(why, true); });
        if (this.now === now) now.handle = handle;
        else handle?.close();
    }

    /** Ends what runs for all pages. again: whether they may ask again by themselves. */
    _end(why, again) {
        const { now } = this;
        this.now = null;
        clearInterval(now.clock);
        now.handle?.close();
        for (const socket of now.pages.keys()) this._say(socket, { end: why, again });
    }

    _say(socket, what) { if (socket.readyState === 1) socket.send(JSON.stringify(what)); }

    _packet(now, packet) {
        const size = packet.readUInt32BE(4);
        const about = JSON.parse(packet.subarray(8, 8 + size).toString());
        if (about.end) return this._end(about.end, about.again ?? false);
        if (!now.told) now.tell(); // by now the clocks are compared
        now.told = Date.now();
        if (about.state) {
            now.stated = now.told;
            this.wall._isNow(now.entry, about.state);
        }
        const body = packet.subarray(4);
        for (const [socket, page] of now.pages) {
            if (socket.readyState !== 1) continue;
            if (socket.bufferedAmount > SLOW_PAGE) page.whole = false;
            else if (about.key) page.whole = true;
            // each picture builds on the one before it, so a page begins with a key picture
            if (page.whole) socket.send(body);
        }
    }
}
