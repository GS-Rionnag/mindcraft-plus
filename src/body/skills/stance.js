import { KEY_TICKS } from '../human.js';

export const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/** The hands and feet in a fight: they ask only for what is new, and do not wait for the answers, which would cost ticks. */
export class Stance {
    constructor(ctx) {
        this.ctx = ctx;
        this.body = ctx.body;
        this.held = null;
        this.aimed = null;
        this.keys = [];
        this.states = 0;
        this.pressed = -KEY_TICKS;
    }

    _ask(promise) {
        promise.catch(error => { this.error ??= error; });
    }

    async next() {
        const state = await this.ctx.nextState();
        this.states++;
        if (this.ctx.disturbed !== this.disturbed) this.forget(); // by a reflex
        this.disturbed = this.ctx.disturbed;
        if (this.error) throw this.error;
        return state;
    }

    /** Holds these keys and no others. Fingers press others only so often, so this has to be asked for in every state. */
    hold(keys) {
        const text = [...keys].sort().join();
        if (text === this.held) return;
        if (keys.some(key => !this.keys.includes(key))) {
            if (this.states - this.pressed < KEY_TICKS) return;
            this.pressed = this.states;
        }
        this.keys = keys;
        this.held = text;
        this._ask(this.body.hold(keys));
    }

    face(id, orders = {}) {
        const text = JSON.stringify([id, orders]);
        if (text === this.aimed) return;
        this.aimed = text;
        this._ask(this.body.aimAtCreature(id, orders));
    }

    along(yaw, pitch) {
        if (Array.isArray(this.aimed) && Math.abs(wrap(yaw - this.aimed[0])) < 6 && Math.abs(pitch - this.aimed[1]) < 4) return;
        this.aimed = [yaw, pitch];
        this._ask(this.body.aimAlong(yaw, pitch));
    }

    /**
     * The end of a fight: the eyes stay where they are, and no key is held. The mod goes on with an order to hit or shoot until it gets
     * another, so without this it would go on hitting while whoever drives thinks of what is next.
     */
    async rest() {
        // after a journey that was cut short before it looked anywhere, only the mod knows whom it is still to hit
        const id = typeof this.aimed === 'string' ? JSON.parse(this.aimed)[0] : this.aimed ? undefined : this.body.state?.creature?.id;
        if (id !== undefined) {
            this.aimed = null;
            await this.body.aimAtCreature(id).catch(() => {});
        }
        await this.body.hold([]).catch(() => {});
    }

    /** Something else had the body meanwhile. */
    forget() {
        this.held = this.aimed = null;
    }
}

/** Lets another skill go on until something comes up. */
export class CutShort extends Error {}
export function cutShort(ctx, comesUp) {
    const own = Object.create(ctx);
    own.nextState = async () => {
        const state = await ctx.nextState();
        if (comesUp(state)) throw new CutShort();
        return state;
    };
    return own;
}
