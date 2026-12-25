// One body for two jobs at once: the main job, such as a walk, and one beside it, such as a look at a cow. A person's feet
// carry on over ground already seen while the eyes are somewhere else, so the eyes are what is lent.

const ENDED = 'This job has ended.';

/** The body, with some of it replaced. All the rest goes through, also what a body learns to do later. */
function share(body, own) {
    return new Proxy(body, {
        get(target, key) {
            if (key in own) return own[key];
            const value = target[key];
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
}

/**
 * Hands out two shares, each of which looks like the body: main and side.
 *
 * eyes is what the two agree by: the main job writes spare, for how many ms it can do without its eyes from now on, way,
 * the yaw it goes along, and why, what keeps it from lending them. glance is as spare, for a small turn, with which the way
 * stays on the screen: that is also possible down a slope. lent is true while the side job has them. The main job
 * goes on aiming meanwhile. past is written by the side job: creatures the walk is to pass at a distance, as in aside.js. Its newest wish is kept, and sent when it gets the eyes back.
 *
 * Once ended() is true nothing goes from a share to the client any more, whoever has control by then.
 */
export class Limbs {
    constructor(body, interrupted = () => false) {
        this.body = body;
        this.interrupted = interrupted;
        this.closed = false;
        this.eyes = { spare: 0, glance: 0, way: 0, why: '', lent: false, past: [] };
        this.wish = null; // where the main job wants to look, as [method, ...params]
        const wish = (name) => (...params) => this._act(() => {
            this.wish = [name, ...params];
            return this.eyes.lent ? Promise.resolve({}) : body[name](...params);
        });
        const refuse = () => Promise.reject(new Error('A job cannot do this with its share of the body.'));
        const control = { takeControl: refuse, releaseControl: refuse };
        this.main = share(body, {
            ...control,
            hold: (keys, on) => this._act(() => body.hold(keys, on)),
            select: (slot) => this._act(() => body.select(slot)),
            aimAt: wish('aimAt'),
            aimAlong: wish('aimAlong'),
            aimAtCreature: wish('aimAtCreature'),
            // it must not act on where the other job aims
            nextState: async () => this._state(await body.nextState(), !this.eyes.lent),
        });
        const withEyes = (name) => (...params) => this._act(() => this.eyes.lent ? body[name](...params) : Promise.reject(new Error('The eyes were not lent.')));
        this.side = share(body, {
            ...control,
            hold: refuse,
            select: refuse,
            aimAt: withEyes('aimAt'),
            aimAlong: withEyes('aimAlong'),
            aimAtCreature: withEyes('aimAtCreature'),
            nextState: async () => this._state(await body.nextState(), this.eyes.lent),
        });
    }

    ended() {
        return this.closed || this.interrupted();
    }

    _act(act) {
        return this.ended() ? Promise.reject(new Error(ENDED)) : act();
    }

    _state(state, has_eyes) {
        return has_eyes ? state : { ...state, aimed: false };
    }

    /** The side job takes the eyes. */
    borrow() {
        if (!this.ended()) this.eyes.lent = true;
    }

    giveBack() {
        if (!this.eyes.lent) return;
        this.eyes.lent = false;
        if (this.ended() || !this.wish) return;
        const [name, ...params] = this.wish;
        // when the owner has taken control the main job hears of it by itself
        this.body[name](...params).catch(() => {});
    }

    close() {
        this.closed = true;
    }
}
