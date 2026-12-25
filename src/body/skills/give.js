import { distance, findSomebody, flatDistance, settle, yawTo } from './look.js';
import { Companion } from './follow.js';
import { PICKED_UP_AFTER, entries, listed, throwOut } from './items.js';
import { itemCounts } from './hands.js';
import { groundAt } from './track.js';
import { OUT_OF_REACH, planToss } from './toss.js';

// Giving things to another player: throwing them so that they land at their feet.

const NEAR = 3; // blocks. What one throws while looking at a face comes down about there
const NEAREST = 1.9; // less than this and it would pick them up itself
const STANDS = 10; // states without a step, before it throws
const TRIES = 6;
const PATIENCE = 60000; // ms for them to stand still
const FAR = 64;
const ROUND = 8; // places around them to throw from
const LIES = 3; // blocks from them. What lies further off is something else

class Giver extends Companion {
    constructor(ctx, found) {
        super(ctx, found);
        const { memory } = this.body;
        this.world = { get: (x, y, z) => memory.get(x, y, z) };
    }

    gap(state) {
        return flatDistance(state, this.track.at);
    }

    /**
     * Gets to where a throw reaches them, with them standing still and in view, and looks at them.
     * @returns {Promise<string | null>} why that did not work.
     */
    async reach() {
        const { track } = this;
        const until = Date.now() + PATIENCE;
        const barred = []; // places it could not get to, or not throw from after all
        let reason = null;
        for (let tries = 0; tries < TRIES; tries++) {
            if (!await this._toStanding(until)) return track.in_view ? `${track.name} does not stand still` : this.lostText();
            const state = await this.ctx.nextState();
            if (this.gap(state) < NEAREST) await this._backUp(state);
            const now = await this._atRest();
            const plan = this._plan(now);
            // where chance can spoil it, a step to a better place is worth it, but not a search without end
            const spot = plan && (plan.sure || tries >= TRIES / 2) ? null : this._spot(now, barred, !!plan);
            if (!plan && !spot) break;
            if (spot) {
                barred.push(spot);
                ({ reason = null } = await this.walk(() => ({ ...spot, radius: 0.5 }), () => track.moving && track.in_view, 20));
                continue;
            }
            await this.body.aimAlong(plan.yaw, plan.pitch);
            await settle(this.ctx);
            const after = await this.ctx.nextState();
            // the aim is for the place it was worked out at
            if (distance(after, now) < 0.1 && this._ready(after)) return null;
        }
        return `there is no place from which you can throw something to their feet${reason ? `: ${reason}` : ''}`;
    }

    /** Waits until it has stopped. It slides on for a moment, and can come down from an edge with that. */
    async _atRest() {
        let state = await this.ctx.nextState();
        for (let i = 0, still = 0; i < 40 && still < 2; i++) {
            const before = state;
            state = await this.ctx.nextState();
            still = distance(state, before) < 0.01 ? still + 1 : 0;
        }
        return state;
    }

    _plan(state) {
        const gap = this.gap(state);
        return gap >= OUT_OF_REACH && gap <= NEAR + 1.5 ? planToss(this.world, state, this.track.at) : null;
    }

    /** Whether what it throws now gets there. */
    _ready(state) {
        const { track } = this;
        return track.in_view && !track.moving && !!this._plan(state);
    }

    /** Goes after them until they are near and stand. */
    async _toStanding(until) {
        const { track } = this;
        for (let still = 0; still < STANDS;) {
            const state = await this.ctx.nextState();
            if (Date.now() > until) return false;
            if (!track.found) {
                if (!await this.regain(() => Date.now() > until ? 'over' : null)) return false;
                continue;
            }
            if (track.comesAt(state, 2)) {
                await this.stepAside(state);
                continue;
            }
            if ((distance(state, track.ground) > NEAR + 1 || !track.in_view) && this.blocked_at !== track.ground) {
                still = 0;
                const { reason } = await this.walk(() => ({ ...track.ground, radius: track.in_view ? NEAR : Math.max(1, track.at.room ?? 0) }),
                    now => Date.now() > until || track.in_view && !!track.comesAt(now, 2.5), 60);
                if (reason) this.blocked_at = track.ground; // it may still throw something there from here
                continue;
            }
            await this.rest(state);
            await this.keepInView(state);
            still = track.moving || !track.in_view ? 0 : still + 1; // a name tag is not enough to throw at
        }
        return true;
    }

    /** A step or two away from them. */
    async _backUp(state) {
        const { at } = this.track;
        const gap = Math.max(this.gap(state), 0.1);
        const straight = Math.atan2(state.z - at.z, state.x - at.x);
        const free = () => {
            for (const turn of [0, 45, -45, 90, -90]) {
                const angle = straight + turn * Math.PI / 180;
                const off = NEAR - 0.4 - gap;
                const to = { x: state.x + Math.cos(angle) * off, z: state.z + Math.sin(angle) * off };
                if (this._isLevel(this.body.memory, state, to)) return to;
            }
            return null;
        };
        let to = free();
        if (!to) { // it may not have seen what is behind it
            await this.body.aimAlong(yawTo(at, state), 35);
            await settle(this.ctx);
            for (let i = 0; i < 4; i++) await this.ctx.nextState();
            to = free();
        }
        if (to) await this.stepTo(to);
    }

    /** The nearest place around them from which a throw would reach them, by what was seen, and one where that is sure before others. */
    _spot(state, barred, only_sure) {
        const { at } = this.track;
        const spots = [];
        for (let i = 0; i < ROUND; i++) {
            for (const away of [2.7, 2.1]) {
                const angle = i / ROUND * 2 * Math.PI;
                const [x, z] = [at.x + Math.cos(angle) * away, at.z + Math.sin(angle) * away].map(v => Math.floor(v) + 0.5);
                const y = groundAt(this.world, x, at.y, z);
                if (y === null || Math.abs(y - at.y) > 3 || flatDistance({ x, z }, at) < NEAREST || barred.some(spot => flatDistance(spot, { x, z }) < 0.9)) continue;
                const plan = planToss(this.world, { x, y, z, eye: y + 1.62 }, at);
                if (plan && (plan.sure || !only_sure)) spots.push({ x, y, z, sure: plan.sure });
            }
        }
        return spots.sort((a, b) => b.sure - a.sure || distance(a, state) - distance(b, state))[0] ?? null;
    }

    /** Those of some entities that are items of these names near them. */
    lying(entities, names) {
        return entities.filter(entity => entity.type === 'item' && names.includes(entity.item) && flatDistance(entity, this.track.at) < LIES);
    }
}

/** Task: give items to a player. Params: player_name, items as {name: count}. */
export async function givePlayer(ctx, { player_name, items }) {
    if (player_name.toLowerCase() === ctx.body.player?.toLowerCase()) return ctx.fail('That is you.');
    const before = await itemCounts(ctx);
    const wanted = entries(items).map(([name, count]) => ({ name, asked: count, count: Math.min(count, before[name] ?? 0) }));
    for (const { name, count } of wanted) if (!count) ctx.fail(`You have no ${name} to give.`);
    const some = wanted.filter(({ count }) => count);
    if (!some.length) return;
    const found = await findSomebody(ctx, { player: player_name }, FAR);
    if (!found) return;
    const giver = new Giver(ctx, found);
    const names = some.map(({ name }) => name);
    const thrown = {}; // by what is gone from the inventory
    const count = async () => {
        const now = await itemCounts(ctx);
        for (const { name } of some) thrown[name] = Math.max(0, before[name] - (now[name] ?? 0));
    };
    let problem = null, others = new Set();
    try {
        for (let tries = 0; tries < TRIES; tries++) {
            const left = some.map(({ name, count: all }) => [name, all - (thrown[name] ?? 0)]).filter(([, rest]) => rest > 0);
            if (!left.length) break;
            problem = await giver.reach();
            if (problem) break;
            if (!tries) others = new Set(ctx.body.memory.entities.map(({ id }) => id));
            const stood = await giver.ctx.nextState();
            await throwOut(giver.ctx, left, () => giver._ready(stood));
            await count();
        }
    } catch (error) {
        // the owner took over in the middle of it, or the screen closed
        const now = await ctx.body.inventory().catch(() => null);
        if (now) {
            const has = (name) => now.items.filter(item => item.name === name).reduce((sum, item) => sum + item.count, 0);
            const gone = Object.fromEntries(names.map(name => [name, Math.max(0, before[name] - has(name))]));
            if (listed(gone)) ctx.log(`You threw ${listed(gone)} to ${found.name} before it ended.`);
        }
        throw error;
    }
    if (listed(thrown)) await report(ctx, giver, { some, thrown, before, count, others });
    if (problem) ctx.fail(`${listed(thrown) ? 'The rest you still have' : `You gave ${giver.track.name} nothing, and still have it all`}: ${problem.replace(/\.$/, '')}.`);
    for (const { name, asked, count: all } of some) if (all < asked && thrown[name] === all) ctx.fail(`That was all the ${name} you had, of the ${asked} asked for.`);
}

/** Watches for a moment what becomes of the items, without going near them, and tells it. */
async function report(ctx, giver, { some, thrown, before, count, others }) {
    const names = some.map(({ name }) => name);
    const { track } = giver;
    const fresh = (entities) => giver.lying(entities, names).filter(({ id }) => !others.has(id));
    for (let i = 0; i < PICKED_UP_AFTER + 10; i++) await giver.ctx.nextState();
    const seen = fresh(ctx.body.memory.entities).length > 0;
    const lie = fresh((await ctx.body.view()).entities);
    ctx.check();
    const threw = listed(thrown);
    await count();
    const rest = names.map(name => `${before[name] - thrown[name]} ${name}`).join(', ');
    if (listed(thrown) !== threw) ctx.fail(`You threw ${threw}, and some of it came back to you.`);
    if (!listed(thrown)) return;
    const what = lie.length ? `They lie at (${[lie[0].x, lie[0].y, lie[0].z].map(Math.floor).join(', ')}), ${flatDistance(lie[0], track.at).toFixed(1)} blocks from them, and are not picked up yet`
        : seen ? 'They are gone from the ground, so they were most likely picked up' : 'You did not see where they landed';
    ctx.log(`You threw ${listed(thrown)} to ${track.name}. ${what}. You have ${rest} left.`);
}
