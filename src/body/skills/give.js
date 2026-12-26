import { distance, findSomebody, flatDistance, settle, yawTo } from './look.js';
import { Companion } from './follow.js';
import { PICKED_UP_AFTER, Thrown, entries, listed, throwOut } from './items.js';
import { groundAt, onFoot } from './track.js';
import { OUT_OF_REACH, planToss } from './toss.js';

// Giving things to another player: throwing them so that they land at their feet.

const NEAR = 3; // blocks. What one throws while looking at a face comes down about there
const NEAREST = 1.9; // less than this and it would pick them up itself
const STANDS = 10; // states without a step, before it throws
const TRIES = 6;
const PATIENCE = 60000; // ms for them to stand still
const FAR = 64;
const ROUND = 8; // places around them to throw from
const ABOUT = 16; // blocks around them to look for a way in
const AIMING = 30; // states out of view, after which who stood may still be taken to stand there: the arc over a fence begins far up
const TURNS = 45; // states with only their name tag in view, in which it has turned to them and would see them
const LIES = 3; // blocks from where they stood. What lies further off is something else
const POCKETS = 36; // slots of the hotbar and the inventory. After them come the armour and the off hand
const COMES_BACK = 10; // states
const LOOKS_UP = -12; // degrees. With its head further up than that it does not see the ground near by
const DOWN = 20;

class Giver extends Companion {
    constructor(ctx, found) {
        super(ctx, found);
        const { memory } = this.body;
        this.thrown_to = null; // where they were at the last throw
        this.blocked_at = null; // where they were when it found no way to them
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
            if (!await this._toStanding(until)) {
                if (this._isBlocked()) break;
                return track.in_view ? `${track.name} does not stand still` : this.lostText();
            }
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

    /** The throw to where they were seen last. Their name tag alone is nothing to throw at, but it can tell that they are gone from there. */
    _plan(state) {
        const { at, last } = this.track;
        if (!last || flatDistance(at, last) > 1 + (at.room ?? 0)) return null;
        const gap = flatDistance(state, last);
        return gap >= OUT_OF_REACH && gap <= NEAR + 1.5 ? planToss(this.world, state, last) : null;
    }

    /** Whether what it throws now gets there. */
    _ready(state) {
        const { track } = this;
        const plan = !track.moving && track.unseen < AIMING ? this._plan(state) : null;
        // over a fence it looks so far up that it loses sight of them by that alone
        return !!plan && (track.in_view || plan.sure || this._isBlocked());
    }

    /** Goes after them until they are near and stand. */
    async _toStanding(until) {
        const { track } = this;
        for (let still = 0, hidden = 0; still < STANDS;) {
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
            // from outside of a pen, or from below a ledge, it need not get to them
            const reaches = (now) => track.in_view && !track.moving && now.on_ground && !!this._plan(now)?.sure;
            hidden = track.in_view ? 0 : hidden + 1;
            if (hidden > TURNS && this._isBlocked()) return false; // only their name tag shows, and there is no way to them
            if ((distance(state, track.ground) > NEAR + 1 || !track.in_view) && !this._isBlocked() && !reaches(state)) {
                still = 0;
                if (track.in_view && !track.moving && this._isCutOff(state)) {
                    this.blocked_at = track.ground;
                    continue;
                }
                const { reason } = await this.walk(() => ({ ...track.ground, radius: track.in_view ? NEAR : Math.max(1, track.at.room ?? 0) }),
                    now => Date.now() > until || track.in_view && !!track.comesAt(now, 2.5) || distance(now, track.ground) > NEAR + 1 && reaches(now), 60);
                this.blocked_at = reason ? track.ground : null; // it may still throw something there from here
                continue;
            }
            if (this.isDrowning(state)) {
                await this.breathe();
                still = 0;
                continue;
            }
            await this.rest(state);
            await this.keepInView(state);
            still = track.moving || !track.in_view ? 0 : still + 1; // a name tag is not enough to throw at
        }
        return true;
    }

    /** Whether by the ground it has seen it cannot get to them, but to a place from which it can throw. To look for a way led far off. */
    _isCutOff(state) {
        const { ground } = this.track;
        if (onFoot(this.world, state, ground, ABOUT).has(`${Math.floor(ground.x)},${Math.floor(ground.z)}`)) return false;
        const before = this.blocked_at;
        this.blocked_at = ground;
        const spot = this._spot(state, [], true);
        this.blocked_at = before;
        return !!spot;
    }

    /** Whether it found no way to them, and they are still there. */
    _isBlocked() {
        return !!this.blocked_at && distance(this.blocked_at, this.track.ground) < 1;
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
        // with no way to them, half of the places are on their side of the fence too
        const on_foot = this._isBlocked() ? onFoot(this.world, state, at, ABOUT) : null;
        const spots = [];
        for (let i = 0; i < ROUND; i++) {
            for (const away of on_foot ? [2.7, 2.1, 3.6] : [2.7, 2.1]) {
                const angle = i / ROUND * 2 * Math.PI;
                const [x, z] = [at.x + Math.cos(angle) * away, at.z + Math.sin(angle) * away].map(v => Math.floor(v) + 0.5);
                const y = groundAt(this.world, x, at.y, z);
                if (y === null || on_foot && !on_foot.has(`${Math.floor(x)},${Math.floor(z)}`) || Math.abs(y - at.y) > 3 || flatDistance({ x, z }, at) < NEAREST || barred.some(spot => flatDistance(spot, { x, z }) < 0.9)) continue;
                const plan = planToss(this.world, { x, y, z, eye: y + 1.62 }, at);
                if (plan && (plan.sure || !only_sure)) spots.push({ x, y, z, sure: plan.sure });
            }
        }
        return spots.sort((a, b) => b.sure - a.sure || distance(a, state) - distance(b, state))[0] ?? null;
    }

    /** Those of some entities that are items of these names near where they stood at the throw. They may have walked on since. */
    lying(entities, names) {
        return entities.filter(entity => entity.type === 'item' && names.includes(entity.item) && flatDistance(entity, this.thrown_to) < LIES);
    }
}

/** What can be given, and what cannot since it is worn or in the off hand: {has, worn}, each {name: count}. */
function sorted({ items }) {
    const [has, worn] = [{}, {}];
    for (const { slot, name, count } of items) {
        const counts = slot < POCKETS ? has : worn;
        counts[name] = (counts[name] ?? 0) + count;
    }
    return { has, worn };
}

/** What is to go, what went, and what came in meanwhile. */
class Gift {
    constructor(ctx, player_name, some) {
        this.ctx = ctx;
        this.player_name = player_name;
        this.some = some; // [{name, count}]
        this.tally = new Thrown();
        this.came = {}; // what it got while it threw: picked up, or not let go by the server
        this.start = null; // what it had before the throw that is going on, and what had gone by then
        this.has = null; // what it had when that was last looked at
    }

    /** What went out, as {name: count}. */
    get thrown() {
        return this.tally.counts;
    }

    /** What is still to go, as [[name, count], ...]. */
    get left() {
        return this.some.map(({ name, count }) => [name, count - (this.thrown[name] ?? 0)]).filter(([, count]) => count > 0);
    }

    async begin() {
        this.start = { has: sorted(await this.ctx.body.inventory()).has, thrown: { ...this.thrown } };
        this.ctx.check();
    }

    /** Takes in how the throw since begin() ended. It has to be told even when the task was stopped, so nothing here ends it. */
    async add() {
        const { start } = this;
        if (!start) return;
        this.has = sorted(await this.ctx.body.inventory()).has;
        this.start = null;
        this.tally.settle(this.has);
        for (const { name } of this.some) {
            const out = this.tally.of(name) - (start.thrown[name] ?? 0);
            this.came[name] = (this.came[name] ?? 0) + Math.max(0, (this.has[name] ?? 0) + out - (start.has[name] ?? 0));
        }
        this.ctx.left({ player_name: this.player_name, items: Object.fromEntries(this.left) }); // or /bot resume gives it all again
    }
}

/** Task: give items to a player. Params: player_name, items as {name: count}. */
export async function givePlayer(ctx, { player_name, items }) {
    if (player_name.toLowerCase() === ctx.body.player?.toLowerCase()) return ctx.fail('That is you.');
    if (!entries(items).length) return ctx.log(`You threw it all to ${player_name} already, before you were stopped. Nothing is left to give.`);
    const { has, worn } = sorted(await ctx.body.inventory());
    ctx.check();
    const wanted = entries(items).map(([name, count]) => ({ name, asked: count, count: Math.min(count, has[name] ?? 0) }));
    for (const { name, count } of wanted) {
        if (count) continue;
        ctx.fail(worn[name] ? `You wear the ${name} or have it in your off hand, and can give only what is in your inventory.` : `You have no ${name} to give.`);
    }
    const some = wanted.filter(({ count }) => count);
    if (!some.length) return;
    const found = await findSomebody(ctx, { player: player_name }, FAR);
    if (!found) return;
    const giver = new Giver(ctx, found);
    const gift = new Gift(ctx, player_name, some);
    const { thrown } = gift;
    let problem = null, others = new Set();
    try {
        for (let tries = 0; tries < TRIES && gift.left.length; tries++) {
            problem = await giver.reach();
            if (problem) break;
            if (!tries) others = new Set(ctx.body.memory.entities.map(({ id }) => id));
            const stood = await giver.ctx.nextState();
            giver.thrown_to = giver.track.at;
            await gift.begin();
            await throwOut(giver.ctx, gift.left, () => giver._ready(stood), gift.tally);
            await gift.add();
            ctx.check();
        }
        if (listed(thrown)) await report(ctx, giver, { gift, others });
    } catch (error) {
        // The owner took over in the middle of it, or the screen closed. What was on the cursor then comes back a moment later. While
        // the bot has the controls still, they are not to wait for that
        for (let i = 0; gift.start && !ctx.body.has_control && i < COMES_BACK; i++) await ctx.body.nextState().catch(() => {});
        await gift.add().catch(() => {});
        if (listed(thrown)) ctx.log(`You threw ${listed(thrown)} to ${found.name} before it ended.${gift.left.length ? '' : ' That was all of it.'}`);
        throw error;
    }
    const left = listed(Object.fromEntries(gift.left));
    if (problem) ctx.fail(`${listed(thrown) ? 'The rest you still have' : `You gave ${giver.track.name} nothing, and still have it all`}: ${problem.replace(/\.$/, '')}.`);
    else if (left) ctx.fail(`${left} did not go, and you still have it.`);
    for (const { name, asked, count } of some) {
        if (count < asked && thrown[name] >= count) ctx.fail(`That was all the ${name} you had${worn[name] ? ' in your inventory' : ''}, of the ${asked} asked for.`);
    }
}

/** Watches for a moment what becomes of the items, without going near them, and tells it. */
async function report(ctx, giver, { gift, others }) {
    const { track } = giver;
    const { thrown } = gift;
    const names = gift.some.map(({ name }) => name);
    const fresh = (entities) => giver.lying(entities, names).filter(({ id }) => !others.has(id));
    for (let i = 0; i < PICKED_UP_AFTER + 10; i++) await giver.ctx.nextState();
    const seen = fresh(ctx.body.memory.entities).length > 0;
    // After a throw up a ledge its head is up still. What had fallen down in front of it was then told as picked up
    const { pitch, yaw } = await giver.ctx.nextState();
    if (pitch < LOOKS_UP) {
        await ctx.body.aimAlong(yaw, DOWN);
        await settle(ctx);
        for (let i = 0; i < 4; i++) await giver.ctx.nextState();
    }
    const lie = fresh((await ctx.body.view()).entities);
    const { has } = sorted(await ctx.body.inventory());
    ctx.check();
    const threw = listed(thrown);
    const back = Object.fromEntries(names.map(name => [name, Math.min(thrown[name] ?? 0, Math.max(0, (has[name] ?? 0) - (gift.has[name] ?? 0)))]));
    const rest = names.map(name => `${has[name] ?? 0} ${name}`).join(', ');
    if (listed(back)) {
        ctx.fail(`You threw ${threw}, and ${listed(back)} came back to you.`);
        if (names.every(name => back[name] >= (thrown[name] ?? 0))) return;
    }
    const what = lie.length ? `They lie at (${[lie[0].x, lie[0].y, lie[0].z].map(Math.floor).join(', ')}), ${flatDistance(lie[0], track.at).toFixed(1)} blocks from them, and are not picked up yet`
        // the fence or the ledge that keeps it from them can hide what lies behind it
        : seen && giver._isBlocked() ? 'You do not see them lie there any more: they were picked up, or lie where you cannot see them'
        : seen ? 'They are gone from the ground, so they were most likely picked up' : 'You did not see where they landed';
    ctx.log(`You threw ${listed(Object.fromEntries(names.map(name => [name, (thrown[name] ?? 0) - back[name]])))} to ${track.name}. ${what}.${listed(gift.came) ? ` While you threw, ${listed(gift.came)} came into your inventory.` : ''} You have ${rest} left.`);
}
