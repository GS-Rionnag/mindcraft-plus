// The finger that taps for a card. It keeps to the limits it is given, whatever the unevenness does to a tap, and within
// them it is as fast as the card asks.

const TICK_MS = 50;
const SECOND = 1000 / TICK_MS;

const ticks = (ms) => Math.max(1, Math.ceil(ms / TICK_MS - 0.001));

export class Hand {
    /** @param {Object} limits - a set of human_limits.json */
    constructor(random, limits) {
        this.random = random;
        this.limits = limits;
        this.press = ticks(limits.shortest_press_ms);
        this.pause = ticks(limits.shortest_pause_ms);
        this.now = 0; // states
        this.next = 0; // when the rhythm asks for the next tap, in states and parts of one
        this.coming = null; // the tap it is about to make: {press, release, meant}
        this.pressed = null; // the state in which the key went down, while it is down
        this.release = 0;
        this.released = -SECOND;
        this.presses = []; // the states in which it pressed, of the last few
        // 7 a second are 7 in any second, 2.5 are 3 in any 1.2
        this.most = Math.ceil(limits.presses_per_second);
        this.within = this.most * SECOND / limits.presses_per_second;
    }

    /** How many states off a movement is. An uneven hand gets ready ahead, so that it can also come too early. */
    _off() {
        const { unevenness_ms, late_keys_percent } = this.limits;
        let off = this.random() * 100 < late_keys_percent ? 1 : 0;
        if (unevenness_ms) off += 0.5 + Math.sqrt(-2 * Math.log(1 - this.random())) * Math.cos(2 * Math.PI * this.random()) * unevenness_ms / TICK_MS;
        return off;
    }

    /** To be called once for every state. */
    tick() {
        this.now++;
    }

    /** Gets a tap of a card ready when the rhythm has come round. The first of a row waits for the feet to be down. */
    beat(card, on_ground) {
        const { now } = this;
        if (this.coming || now < this.next) return;
        const down = Math.max(card.down, this.press);
        const every = Math.max(card.every, SECOND / this.limits.presses_per_second, down + this.pause);
        const goes_on = now - this.next < every;
        if (!goes_on && !on_ground) return;
        const meant = goes_on ? this.next : now;
        this.next = meant + every;
        this.coming = { meant, press: meant + this._off(), release: meant + down + this._off() };
    }

    /** Whether the key is down now. @param {boolean} may_press - false when no new press may begin */
    holds(may_press) {
        const { now, coming } = this;
        if (this.pressed !== null) {
            if (now < this.release) return true;
            this.pressed = null;
            this.released = now;
        }
        if (!may_press) this.coming = null;
        if (!this.coming || now < coming.press || now - this.released < this.pause) return false;
        this.presses = this.presses.filter(at => now - at < this.within);
        if (this.presses.length >= this.most) return false;
        this.presses.push(now);
        // a limit held this one back, and the rhythm waits with it. Else it runs ahead, and every tap comes as early as
        // the limits let it: as even as a machine
        this.next += now - Math.ceil(coming.press);
        this.pressed = now;
        this.release = Math.max(Math.ceil(coming.release), now + this.press);
        this.off = now - Math.ceil(coming.meant); // for whoever looks how uneven it was
        this.coming = null;
        return true;
    }

    /** Lets go at once, and forgets the tap it was about to make. */
    letGo() {
        if (this.pressed !== null) this.released = this.now;
        this.pressed = this.coming = null;
    }
}
