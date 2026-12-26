// How much the public page gives out, by visitor and to all together, so that many visitors, or one who means harm, cost no more
// than this. What is over the limit is told to come back later.

import { isIP } from 'node:net';

/** A measure that fills up again by itself: per_s each second, up to most. */
export class Measure {
    constructor(per_s, most = per_s, clock = Date.now) {
        Object.assign(this, { per_s, most, clock, left: most, at: clock() });
    }

    _fill() {
        const now = this.clock();
        this.left = Math.min(this.most, this.left + Math.max(0, now - this.at) / 1000 * this.per_s);
        this.at = now;
    }

    take(many = 1) {
        this._fill();
        if (this.left < many) return false;
        this.left -= many;
        return true;
    }

    /** Takes it in any case, and says how many milliseconds to wait until it is made up for. */
    borrow(many) {
        this._fill();
        this.left -= many;
        return this.left >= 0 ? 0 : -this.left / this.per_s * 1000;
    }
}

/**
 * Who asks, by the address Cloudflare gives. With IPv6 one household has a whole network of addresses, often a /56,
 * so only its first 56 bits count. Without that header it is somebody on this PC.
 */
export function visitorOf(headers) {
    const address = headers['cf-connecting-ip'];
    const kind = typeof address === 'string' ? isIP(address) : 0;
    if (kind === 4) return address;
    if (kind !== 6 || address.includes('.')) return 'here';
    const [front, back] = address.toLowerCase().split('::');
    const parts = (text) => text ? text.split(':') : [];
    const all = back === undefined ? parts(front) : [...parts(front), ...Array(Math.max(0, 8 - parts(front).length - parts(back).length)).fill('0'), ...parts(back)];
    const [a, b, c, d] = all.map(part => parseInt(part, 16) || 0);
    return [a, b, c, d & 0xff00].map(part => part.toString(16)).join(':');
}

const LIMITS = {
    visitor: { per_s: 15, most: 90 }, // a page that is opened asks for some dozens at once
    all: { per_s: 900, most: 1800 },
    // that are sent at the same time. The first film, two side by side and an open one, each with a jump, are some.
    // One ends after longest_ms, or when its visitor takes less than slow_per_s for slow_ms, so that nobody holds all places. A browser asks for the rest
    films: { visitor: 8, all: 48, longest_ms: 5 * 60000, slow_ms: 30000, slow_per_s: 50000 },
    picture_bytes: { per_s: 3e6, most: 6e6 },
    film_bytes: { per_s: 3e6, most: 3e6 },
    word_bytes: { per_s: 1e6, most: 3e6 }, // everything else, with its headers
    visitor_words: { per_s: 40e3, most: 400e3 }, // of these for one visitor. The page and all that is on it are some 30 KB
    refusal_bytes: { per_s: 50e3, most: 200e3 }, // the words for those who are refused. Their own, or refusals would use up the words of the others
    visitors: 20000, // that are remembered. All above share one measure
};
const FORGET_MS = 120000;

export class Limits {
    constructor(limits = {}, clock = Date.now) {
        this.limits = { ...LIMITS, ...limits };
        this.clock = clock;
        const measure = ({ per_s, most }) => new Measure(per_s, most, clock);
        this.all = measure(this.limits.all);
        this.picture_bytes = measure(this.limits.picture_bytes);
        this.film_bytes = measure(this.limits.film_bytes);
        this.word_bytes = measure(this.limits.word_bytes);
        this.refusal_bytes = measure(this.limits.refusal_bytes);
        this.visitors = new Map(); // address: {measure, films, asked, looked}
        this.films = 0;
    }

    /** The visitor who asks, or null when there is too much of it. */
    ask(headers) {
        let who = visitorOf(headers);
        if (!this.visitors.has(who)) {
            if (this.visitors.size >= this.limits.visitors) who = 'others';
            const { visitor: { per_s, most }, visitor_words: words } = this.limits;
            if (!this.visitors.has(who)) this.visitors.set(who, { measure: new Measure(per_s, most, this.clock), words: new Measure(words.per_s, words.most, this.clock), films: 0, seen: 0, looked: 0, asked: 0 });
        }
        const visitor = this.visitors.get(who);
        visitor.asked = this.clock();
        // what one visitor asks too much is not taken from the others
        return visitor.measure.take() && this.all.take() ? visitor : null;
    }

    /** Whether so many bytes that are no picture and no film may go to a visitor, or to one who is refused (null). */
    words(visitor, many) {
        return visitor ? visitor.words.take(many) && this.word_bytes.take(many) : this.refusal_bytes.take(many);
    }

    /** Begins to send a film. Returns what to call at its end, or null when too many are under way. */
    film(visitor) {
        if (this.films >= this.limits.films.all || visitor.films >= this.limits.films.visitor) return null;
        this.films++;
        visitor.films++;
        let over = false;
        return () => {
            if (over) return;
            over = true;
            this.films--;
            visitor.films--;
        };
    }

    /** How many have asked for the page (what: "seen") or for what is live ("looked") in the last ms. */
    count(what, ms) {
        const since = this.clock() - ms;
        let many = 0;
        for (const visitor of this.visitors.values()) if (visitor[what] > since) many++;
        return many;
    }

    forget() {
        const before = this.clock() - FORGET_MS;
        for (const [who, visitor] of this.visitors) if (visitor.asked < before && !visitor.films) this.visitors.delete(who);
    }
}
