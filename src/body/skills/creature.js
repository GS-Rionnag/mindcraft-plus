import { distance, findSomebody, flatDistance } from './look.js';
import { Companion } from './follow.js';
import { sameBlock } from './hands.js';

// Getting the crosshair on somebody, to click on them.

const NEAR = 2; // blocks from their feet. One reaches 3 from the eye
const TRIES = 6;
const AIMING = 30; // states
const SEARCH = 40; // blocks walked without getting nearer
const MOVED = 0.15; // blocks they may be from where was aimed

/** Goes to a creature or player and gets the crosshair on it. */
export class Visitor extends Companion {
    /** @returns {Promise<string | null>} why that did not work. */
    async reach() {
        const { track } = this;
        for (let tries = 0; tries < TRIES; tries++) {
            if (!track.in_view && !await this.regain()) return this.lostText().replace(/\.$/, '');
            const state = await this.ctx.nextState();
            if (await this._aim(state)) return null;
            if (distance(state, track.ground) <= NEAR && tries > 1) continue;
            const { reason } = await this.walk(() => ({ ...track.ground, radius: track.in_view ? NEAR : 1 }), () => null, SEARCH);
            if (reason && flatDistance(await this.ctx.nextState(), track.at) > NEAR + 1) return `you could not get to it: ${reason}`;
        }
        return 'you could not get the crosshair on it: it moves too much, or something is in the way';
    }

    onIt(state) {
        return state.target?.entity === this.track.id;
    }

    /** Aims at the middle of it, and again when it walks on. @returns {Promise<boolean>} whether the crosshair is on it. */
    async _aim(state) {
        if (this.onIt(state)) return true;
        if (distance(state, this.track.at) > NEAR + 1.5) return false;
        let aimed = null;
        for (let i = 0; i < AIMING; i++) {
            const { at } = this.track;
            const point = { x: at.x, y: at.y + (at.height ?? 1) * 0.6, z: at.z, room: 0.1 };
            if (!aimed || distance(aimed, point) > MOVED) {
                aimed = point;
                await this.body.aimAt(point);
            }
            const now = await this.ctx.nextState();
            if (this.onIt(now)) return true;
        }
        return false;
    }
}

/** Finds a creature or player and goes to it: a Visitor with the crosshair on it, or null when the task has failed. */
export async function visit(ctx, target) {
    const found = await findSomebody(ctx, target, 64);
    if (!found) return null;
    const visitor = new Visitor(ctx, found);
    const problem = await visitor.reach();
    if (!problem) return visitor;
    ctx.fail(`You did not get to ${found.name}: ${problem}.`);
    return null;
}

export const isOn = (state, block) => sameBlock(state.target?.block, block);
