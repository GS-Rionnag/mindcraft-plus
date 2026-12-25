import { isLit, isThreat, spared } from './skills/foes.js';
import { getAway } from './skills/evade.js';
import { Fight, NOTICE } from './skills/fight.js';
import { HOTBAR, selectSlot } from './skills/hands.js';
import { distance, flatDistance, settle, yawTo } from './skills/look.js';
import { CutShort, cutShort } from './skills/stance.js';
import { travelTo } from './skills/walk.js';

// What the bot does without being asked, only while it has control anyway. TaskRunner asks react() in every state a task
// waits for. What that gives is done at once, and then the task goes on where it was, or ends with the reason.
//
// By itself it only gets out of lava, fire and water without air, and away from a creeper that hisses. What to do about any other creature
// is not decided here: it comes in through choose(), and without that the task goes on.

const FRESH_MS = 700;
const HURT_MS = 2500; // for so long after being hurt the one who did it counts as an enemy wherever it stands
const KNOWN_MS = 3000; // one that was seen then is there yet, when it was chosen what to do about it
const HISSING = 7; // blocks from a lit creeper, which goes out beyond that
const NEAR = 16; // blocks at which an enemy counts for the health to get away at
const TELL_PLAYER_MS = 10_000;
const WATER = 12; // blocks to go to put out a fire. It burns out by itself in the time a longer way takes
const RISES = 0.12; // blocks a tick, of a swimmer with jump held
const SPARE_AIR = 40; // ticks
const BREATHES = 200; // of 300. With so much it goes on

const MODES = {
    self_preservation: 'Get out of lava and fire, up for air, and away from a creeper that is about to blow up. Interrupts all tasks.',
};
const ON = { self_preservation: true };
const CHOICES = ['kill', 'away', 'ignore', 'hit', 'round']; // the last two are carried out by the job itself, which reads choice

/** The modes there are when playing through the owner's client, with the interface of the ModeController in modes.js. */
export class ClientModes {
    constructor(profile = {}) {
        this.behavior_log = '';
        this.on = Object.fromEntries(Object.entries(ON).map(([name, on]) => [name, profile?.[name] ?? on]));
    }
    exists(name) { return Object.hasOwn(MODES, name); }
    isOn(name) { return !!this.on[name]; }
    setOn(name, on) { if (this.exists(name)) this.on[name] = !!on; }
    getList() { return Object.entries(MODES).map(([name, description]) => ({ name, description, on: this.on[name] })); }
    getDocs() { return ['Agent Modes:', ...this.getList().map(({ name, description, on }) => `- ${name}(${on ? 'ON' : 'OFF'}): ${description}`)].join('\n'); }
    getMiniDocs() { return ['Agent Modes:', ...this.getList().map(({ name, on }) => `- ${name}(${on ? 'ON' : 'OFF'})`)].join('\n'); }
    getJson() { return { ...this.on }; }
    unPauseAll() {}
    flushBehaviorLog() {
        const log = this.behavior_log;
        this.behavior_log = '';
        return log;
    }
}

export class Reflexes {
    /** @param {{isOn: function(string): boolean}} modes */
    constructor(body, modes) {
        this.body = body;
        this.modes = modes;
        this.choice = null;
        this.overruled = new Set(); // ids of creepers that the driver has said what to do about when they hiss
        this.rest = {}; // name: until when
        this.hurts = null;
        this.hurt = null; // {at, by, kind}
        this.players = new Map(); // name of one who hit it: when that was told
        this.air = 300;
        body.on('state', state => { this._notice(state); });
    }

    /** What has to be known when it comes to it. */
    _notice(state) {
        const { hurt } = state;
        if (hurt && this.hurts !== null && hurt.count > this.hurts) {
            this.hurt = { at: Date.now(), by: hurt.by, kind: hurt.kind };
            const by = hurt.by === undefined ? undefined : this.body.memory.entity(hurt.by);
            if (by?.player !== undefined || hurt.kind === 'player') this.hit_by = by?.player ?? null;
        }
        this.hurts = hurt?.count ?? null;
        this.sinks = state.in_water && state.air < this.air;
        this.air = state.air;
        if (state.on_ground && !state.in_lava && !state.on_fire) this.safe = { x: state.x, y: state.y, z: state.z };
        if (this.body.has_control && Date.now() > (this.looked ?? 0)) { // into the pockets, now and then
            this.looked = Date.now() + 2000;
            this.body.inventory().then(({ items, selected }) => { this.items = items; this.selected = selected; }).catch(() => {});
        }
    }

    /**
     * What is to be done about creatures from now on. The only place where that is said: nothing in here makes a choice.
     * @param {Object | null} choice - null for none.
     * @param {'kill' | 'away' | 'ignore'} choice.do - kill: the task waits for the fight and then goes on. away: it gets clear, and the task
     *   ends. ignore: the task goes on.
     * @param {number} [choice.leave] - the health at which it gets away whatever was chosen. Never if not given.
     * @param {number[]} [choice.ids] - whom it is about. Those with a name or a master only count when they are in here. It may be changed
     *   while it holds, as leave may.
     * @param {string[]} [choice.types] - or all of these kinds. With neither, every enemy. Never a player.
     * @param {boolean} [choice.named] - the owner has named whoever of ids is a player, who counts then as well.
     * @param {{from: number}} [choice.unseen] - it is about one that hit and was not seen, from this yaw.
     * @param {boolean} [choice.low] - whether the health is down to leave. Judged here when not given.
     * @param {number[]} [choice.spare] - those to leave alone, which a fight then does not take in, unless they hit.
     * @param {boolean} [choice.more] - something else comes when there is no way to get away, so the task does not end with that.
     * @param {function()} [choice.begun] - called when it begins to be carried out.
     * @param {function({ok: boolean, why: string})} [choice.done] - called when it was. why: 'killed', 'away', or what was in the way. Only the
     *   first call counts.
     */
    choose(choice) {
        if (choice && !CHOICES.includes(choice.do)) throw new Error(`"${choice.do}" is none of ${CHOICES.join(', ')}.`);
        this.choice = choice;
    }

    /**
     * What to do about the state now, or null. Cheap, since it is asked every tick.
     * @param {Object} state
     * @param {number} [above] - only what matters more than this, the level of what is being done about another thing.
     * @param {boolean | 'chosen'} [fights] - the task deals with creatures itself, or this is a fight that was chosen, which only getting away ends.
     * @returns {{level: number, name: string, run: function(Object): Promise<{text, end}>} | null} run takes a context as a skill does.
     *   text says what happened, and end is true when the task should not go on.
     */
    react(state, above = 0, fights = false) {
        if (state.dead || state.gamemode === 'creative' || state.gamemode === 'spectator') return null;
        const all = [];
        const add = (level, name, run) => { if (level > above && Date.now() > (this.rest[name] ?? 0)) all.push({ level, name, run, chosen: name === 'kill' || name === 'away' }); };
        if (this.modes.isOn('self_preservation')) {
            if (state.in_lava) add(6, 'lava', ctx => this._leaveLava(ctx));
            else if (state.on_fire) add(5, 'fire', ctx => this._putOut(ctx));
            if (this.sinks && state.air <= this._airNeeded(state)) add(6, 'air', ctx => this._breathe(ctx));
            if (!fights && this._around(state).some(entity => isLit(entity) && !this.overruled.has(entity.id) && entity.away < HISSING)) add(3, 'creeper', ctx => this._backOff(ctx));
        }
        const { choice } = this;
        if (choice && (!fights || fights === 'chosen')) {
            const covered = this._covered(state);
            const there = covered.length > 0 || !!choice.unseen || !!choice.ids?.some(id => this._isKnown(id));
            const low = choice.low ?? (choice.leave !== undefined && state.health <= choice.leave && [...covered, ...this._enemies(state)].some(({ away }) => away < NEAR));
            const carryOut = (what) => async (ctx) => {
                try {
                    return await what(ctx);
                } finally {
                    choice.done?.({ ok: true, why: 'cut short' }); // unless it has told how it ended
                }
            };
            if (low || choice.do === 'away' && there) add(2.5, 'away', carryOut(ctx => this._getAway(ctx, low)));
            else if (choice.do === 'kill' && there && !fights) add(2, 'kill', carryOut(ctx => this._kill(ctx)));
        }
        return all.sort((a, b) => b.level - a.level)[0] ?? null;
    }

    /** A line for the driver about a player who hit the bot, or null. Nothing is done about it: it may be a mistake or a game. */
    note() {
        const { hit_by } = this;
        this.hit_by = undefined;
        if (this.choice?.named && this.choice.do !== 'ignore') return null; // the owner has said what to do about it
        if (hit_by === undefined || Date.now() - (this.players.get(hit_by) ?? 0) < TELL_PLAYER_MS) return null;
        this.players.set(hit_by, Date.now());
        return `${hit_by === null ? 'A player you did not see' : `The player ${hit_by}`} hit you. You did nothing about it. Tell the owner who it was.`;
    }

    _around(state) {
        const now = Date.now();
        return this.body.memory.entities.filter(({ living, dying, seen_at }) => living && !dying && now - seen_at <= FRESH_MS).map(entity => ({ ...entity, away: distance(entity, state) }));
    }

    _enemies(state) {
        const by = this.hurt && Date.now() - this.hurt.at < HURT_MS ? this.hurt.by : undefined;
        return this._around(state).filter(entity => entity.away < 24 && isThreat(entity, entity.away, by));
    }

    /** Whether the choice is about a creature. */
    _isCovered(entity, state) {
        const { ids, types, named } = this.choice ?? {};
        if (entity.player !== undefined && !named) return false;
        if (ids) return ids.includes(entity.id);
        if (spared(entity)) return false;
        return types ? types.includes(entity.type) : isThreat(entity, flatDistance(entity, state), this.hurt?.by);
    }

    _covered(state) {
        return this._around(state).filter(entity => entity.away < 24 && this._isCovered(entity, state));
    }

    _isKnown(id) {
        const entity = this.body.memory.entity(id);
        return !!entity?.living && !entity.dying && Date.now() - entity.seen_at < KNOWN_MS;
    }

    // ---- what was chosen ----

    async _kill(ctx) {
        const { choice } = this;
        const meant = new Set(); // one that falls over is no threat any more, and is still one of them
        const wanted = (entity) => {
            const is_it = this._isCovered(entity, this.body.state) || !!choice.unseen && isThreat(entity, flatDistance(entity, this.body.state), this.hurt?.by);
            if (this.choice === choice && is_it) meant.add(entity.id);
            return this.choice === choice && meant.has(entity.id);
        };
        choice.begun?.();
        // the health to leave at can change with whoever comes, and the choice as well
        const own = cutShort(ctx, () => {
            fight.low = choice.leave ?? 0;
            return this.choice !== choice;
        });
        // one that is out of view is looked for where it was
        const start = await ctx.nextState();
        const hidden = !this._covered(start).length && choice.ids?.find(id => this._isKnown(id));
        const fight = new Fight(own, wanted, {
            low: choice.leave ?? 0,
            hurt_from: choice.unseen?.from ?? (typeof hidden === 'number' ? yawTo(start, this.body.memory.entity(hidden)) : undefined),
            also: choice.spare && ((entity, away) => away < NOTICE && isThreat(entity, away, fight.hurt_by) && (!choice.spare.includes(entity.id) || entity.id === fight.hurt_by)),
        });
        let ended, name;
        try {
            ({ ended, name } = await fight.run(Math.max(this._covered(await ctx.nextState()).length, 1)));
        } catch (error) {
            if (!(error instanceof CutShort)) throw error;
            choice.done?.({ ok: true, why: 'changed' });
            return { text: `${fight.killed.length ? `You killed ${tell(fight.killed)}. ` : ''}You stopped fighting, because something else was to be done now.` };
        }
        if (ended === 'hurt') return this._getAway(ctx, true, fight);
        // what cannot be got at, or was lost sight of, would be begun with again and again
        if (ended !== 'killed' || choice.ids) this._done(choice, { ok: ended === 'killed', why: ended });
        const killed = fight.killed.length ? `You killed ${tell(fight.killed)} on the way.` : '';
        const left = ended === 'killed' ? '' : ended === 'gone' ? `The ${name} was out of view then.` : `You did not get the ${name}${fight.why ? `: ${fight.why}` : ''}.`;
        return { text: `${[killed, left].filter(Boolean).join(' ')} ${healthOf(await ctx.nextState())}` };
    }

    async _getAway(ctx, low, fight = null) {
        const { choice } = this;
        if (!fight) choice.begun?.();
        const state = await ctx.nextState();
        const names = [...new Set([...this._covered(state), ...this._enemies(state)].map(({ type }) => type))];
        const { away, cornered, caught } = await getAway(ctx, (entity) => fight?.fought.has(entity.id) || this._isCovered(entity, this.body.state) || isThreat(entity, distance(entity, this.body.state), this.hurt?.by));
        this._done(choice, { ok: away, why: away ? 'away' : cornered ? 'you know no way out' : caught ? 'you were hit on the way' : 'they followed' });
        const killed = fight?.killed.length ? `You killed ${tell(fight.killed)}. ` : '';
        const why = low ? `Your health was down to ${choice.leave}, so you` : 'You';
        return { end: away || !choice.more, text: `${killed}${why} ${away ? 'got away' : cornered ? 'tried to get away, but know no way out,' : caught ? 'tried to get away, but were hit on the way and did not get clear,' : 'ran, but are not clear yet,'} from ${names.length ? `a ${names.join(' and a ')}` : 'what was there'}. ${healthOf(await ctx.nextState())}` };
    }

    /** It is carried out, unless another has come in its place meanwhile. */
    _done(choice, result) {
        if (this.choice === choice) this.choice = null;
        choice.done?.(result);
    }

    // ---- what it does by itself ----

    async _backOff(ctx) {
        const { away } = await getAway(ctx, (entity) => entity.type === 'creeper', { far: HISSING + 1, states: 60 });
        return { text: `A creeper was about to blow up, and you ${away ? 'got away from it' : 'backed off'}. ${healthOf(await ctx.nextState())}` };
    }

    /** Ticks of air it takes to get up from here, as far as the water above was seen. */
    _airNeeded(state) {
        const { memory } = this.body;
        const [x, y, z] = [state.x, state.eye, state.z].map(Math.floor);
        let up = 0;
        while (up < 24 && memory.get(x, y + up, z)?.liquid) up++;
        return up / RISES + SPARE_AIR;
    }

    /** Up, or first to where the way up is open. */
    async _breathe(ctx) {
        const { body } = ctx;
        let state = await ctx.nextState();
        for (let i = 0; i < 300 && state.in_water && state.air < BREATHES; i++) {
            const to = this._openWater(state);
            const aside = to && flatDistance(to, state) > 0.7;
            if (aside && i % 4 === 0) await body.aimAlong(yawTo(state, to), -20);
            await body.hold(aside ? ['jump', 'forward'] : ['jump']);
            state = await ctx.nextState();
        }
        await body.hold([]);
        const out = state.air > 0 && (!state.in_water || state.air >= BREATHES);
        return { end: !out, text: `You were running out of air and ${out ? 'came up to breathe' : 'could not get up to breathe'}. ${healthOf(state)}` };
    }

    /** The nearest place to come up: water with nothing over it. */
    _openWater(state) {
        const { memory } = this.body;
        const [x0, y0, z0] = [state.x, state.eye, state.z].map(Math.floor);
        let best = null, least = Infinity;
        for (let x = x0 - 8; x <= x0 + 8; x++) for (let z = z0 - 8; z <= z0 + 8; z++) {
            const away = Math.hypot(x + 0.5 - state.x, z + 0.5 - state.z);
            if (away >= least) continue;
            for (let y = y0; y < y0 + 24; y++) {
                const block = memory.get(x, y, z);
                if (block?.liquid) continue;
                if (block && block.top === undefined && y > y0) [best, least] = [{ x: x + 0.5, y, z: z + 0.5 }, away];
                break;
            }
        }
        return best;
    }

    /** Swims to the nearest solid ground that was seen, or back to where it last stood. */
    async _leaveLava(ctx) {
        const { body } = ctx;
        let state = await ctx.nextState();
        for (let i = 0; i < 200 && (state.in_lava || !state.on_ground && i < 20); i++) {
            const to = this._shore(state) ?? this.safe;
            if (to && i % 4 === 0) await body.aimAlong(yawTo(state, to), Math.min(Math.max(state.pitch, -10), 10));
            await body.hold(to ? ['jump', 'forward'] : ['jump']);
            state = await ctx.nextState();
        }
        await body.hold([]);
        if (state.in_lava) return { end: true, text: 'You are in lava and cannot get out.' };
        return { text: `You fell into lava and got out. Your health is ${Math.round(state.health)} of 20.` };
    }

    _shore(state) {
        const { memory } = this.body;
        const [x0, y0, z0] = [state.x, state.y, state.z].map(Math.floor);
        const free = (x, y, z) => { const block = memory.get(x, y, z); return !!block && block.top === undefined && !HOT.test(block.name); };
        let best = null, least = Infinity;
        for (let x = x0 - 8; x <= x0 + 8; x++) for (let z = z0 - 8; z <= z0 + 8; z++) for (let y = y0 - 1; y <= y0 + 2; y++) {
            const away = Math.hypot(x + 0.5 - state.x, z + 0.5 - state.z) + Math.max(0, y - y0) * 1.5;
            if (away >= least) continue;
            const ground = memory.get(x, y - 1, z);
            if (ground?.top === undefined || HOT.test(ground.name) || !free(x, y, z) || !free(x, y + 1, z)) continue;
            [best, least] = [{ x: x + 0.5, y, z: z + 0.5 }, away];
        }
        return best;
    }

    /** Into water, seen near by or out of a bucket, and at least out of the fire. */
    async _putOut(ctx) {
        const { body } = ctx;
        this.rest.fire = Date.now() + 4000; // what cannot be put out burns out
        let state = await ctx.nextState();
        const lost = (now) => `Your health is ${Math.round(now.health)} of 20.`;
        const put_out = async (states) => {
            for (let i = 0; i < states && state.on_fire; i++) state = await ctx.nextState();
            return !state.on_fire;
        };
        const bucket = this.items?.find(({ name, slot }) => name === 'water_bucket' && slot < HOTBAR);
        if (bucket && !/nether/.test(state.dimension)) {
            await selectSlot(ctx, bucket.slot);
            await body.aimAlong(state.yaw, 88);
            await settle(ctx, 15);
            await click(ctx);
            const out = await put_out(12);
            await click(ctx); // and takes the water up again
            await body.aimAlong(state.yaw, 15);
            if (out) return { text: `You were on fire and put it out with your water bucket. ${lost(state)}` };
        }
        const water = body.memory.nearest('water', state, WATER);
        const lava = body.memory.nearest('lava', state, WATER + 3);
        if (water && !(lava && distance(water, lava) < 3)) {
            const middle = { x: water.x + 0.5, y: water.y, z: water.z + 0.5 };
            // it stops when it is out
            const own = Object.create(ctx);
            own.nextState = async () => {
                state = await ctx.nextState();
                if (!state.on_fire) throw new Out();
                return state;
            };
            try {
                await travelTo(own, { name: 'water', point: middle }, 0.5);
                await put_out(20);
            } catch (error) {
                if (!(error instanceof Out)) throw error;
            }
            await body.hold([]);
            if (!state.on_fire) return { text: `You were on fire and put it out in water. ${lost(state)}` };
        }
        // no water: only out of the flames
        const [x, y, z] = [state.x, state.y, state.z].map(Math.floor);
        if (HOT.test(body.memory.get(x, y, z)?.name ?? '')) {
            const to = this._shore(state);
            if (to) {
                await body.aimAlong(yawTo(state, to), 15);
                await body.hold(['forward']);
                for (let i = 0; i < 25 && flatDistance(to, state) > 0.4; i++) state = await ctx.nextState();
                await body.hold([]);
            }
            return { text: `You stood in fire and stepped out of it. ${lost(state)}` };
        }
        return {};
    }
}

const HOT = /lava|fire$|magma|campfire|cactus|sweet_berry|wither_rose/;
class Out extends Error {}

const healthOf = ({ health }) => `Your health is ${Math.round(health)} of 20.`;
const tell = (names) => Object.entries(Object.groupBy(names, name => name)).map(([name, all]) => all.length > 1 ? `${all.length} of ${name}` : `a ${name}`).join(' and ');

async function click(ctx) {
    await ctx.body.hold(['use']);
    await ctx.nextState();
    await ctx.body.hold([]);
    await ctx.nextState();
}
