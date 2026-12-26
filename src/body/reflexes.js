import { isLit, isThreat, spared } from './skills/foes.js';
import { getAway } from './skills/evade.js';
import { KEYS, along, step } from './skills/footwork.js';
import { AirSearch, SWIM_STATES, swimLength, wayUp } from './skills/air.js';
import { lineOver } from './skills/ground.js';
import { toAir } from './skills/travel.js';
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
const SPARE_AIR = 40; // ticks
const LEAST_AIR = 100; // of 300. With so little it goes up however near the air seems, since what it remembers over it can be wrong
const OUT_OF_FIRE = 3; // ticks. For a moment the game shows no flames in between
const UNSEEN_ABOVE = 60; // ticks more when what is over the water was not seen: it may be a lid
const LOOKS_FOR_AIR = 100; // ticks more under a lid, when no way out is known
const SEARCHES_FROM = 250; // ticks of air left from which a way out from under a lid is looked for
const SEARCH_MS = 3; // of a state, for that
const DOUSES = 14; // ticks water needs to run over the flames around
const FLAMES_MS = 1000; // for so long after flames hurt it, it stands in them, though their block is not in view
const STEPS_FAR = 6; // blocks it looks for a way out of the flames
const HIT_MS = 5000; // after which a player's blow is no news any more

const MODES = {
    self_preservation: 'Get out of lava and fire, up for air, and away from a creeper that is about to blow up. Interrupts all tasks.',
};
const ON = { self_preservation: true };
const CHOICES = ['kill', 'away', 'ignore', 'hit', 'round']; // the last two are carried out by the job itself, which reads choice

/** The modes there are when playing through the owner's client, with the interface of the ModeController in modes.js. */
export class ClientModes {
    /** @param {ClientModes} [shares] - another with the same switches. The log is not shared: each mind has its own. */
    constructor(profile = {}, shares) {
        this.behavior_log = '';
        this.on = shares?.on ?? Object.fromEntries(Object.entries(ON).map(([name, on]) => [name, profile?.[name] ?? on]));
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
            if (this.body.has_control && (by?.player !== undefined || hurt.kind === 'player')) this.hit_by = { name: by?.player ?? null, at: Date.now() };
            if (hurt.kind === 'inFire' || hurt.kind === 'hotFloor') this.felt = { at: Date.now(), x: state.x, z: state.z };
        }
        this.hurts = hurt?.count ?? null;
        this.sinks = state.in_water && state.air < this.air;
        this.air = state.air;
        if (!state.on_fire) this.told_fire = false;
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
     * @param {Set<string>} [sees_to] - what else it deals with itself: 'air', 'flames'.
     * @returns {{level: number, name: string, run: function(Object): Promise<{text, end}>} | null} run takes a context as a skill does.
     *   text says what happened, and end is true when the task should not go on.
     */
    react(state, above = 0, fights = false, sees_to = NOTHING) {
        if (state.dead || state.gamemode === 'creative' || state.gamemode === 'spectator') return null;
        const all = [];
        const add = (level, name, run) => { if (level > above && Date.now() > (this.rest[name] ?? 0)) all.push({ level, name, run, chosen: name === 'kill' || name === 'away' }); };
        // in the air the keys are what brings it over a gap
        const steady = state.on_ground || state.in_water || state.climbing;
        if (this.modes.isOn('self_preservation')) {
            if (state.in_lava) add(6, 'lava', ctx => this._leaveLava(ctx));
            else if (state.on_fire && steady && above < 5) {
                const work = this._fireWork(state, sees_to);
                if (work) add(5, work.name, ctx => work.run(ctx));
            }
            if (this.sinks && !sees_to.has('air') && state.air <= this._airNeeded(state)) add(6, 'air', ctx => this._breathe(ctx));
            if (!fights && steady && this._around(state).some(entity => isLit(entity) && !this.overruled.has(entity.id) && entity.away < HISSING)) add(3, 'creeper', ctx => this._backOff(ctx));
        }
        const { choice } = this;
        if (choice && (!fights || fights === 'chosen') && steady) {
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

    /**
     * A line for the driver about what nothing is done about, or null: a fire that cannot be put out, or a player who hit the bot, which may
     * be a mistake or a game.
     * @param {boolean} [fights] - the task deals with who hits it, and tells of it.
     */
    note(fights = false) {
        const { hit_by, fire_note } = this;
        this.hit_by = this.fire_note = undefined;
        if (fire_note) return fire_note;
        if (this.choice?.named && (this.choice.do === 'kill' || this.choice.do === 'hit')) return null; // the owner has said what to do about it
        if (fights || !hit_by || Date.now() - hit_by.at > HIT_MS || Date.now() - (this.players.get(hit_by.name) ?? 0) < TELL_PLAYER_MS) return null;
        this.players.set(hit_by.name, Date.now());
        return `${hit_by.name === null ? 'A player you did not see' : `The player ${hit_by.name}`} hit you. You did nothing about it. Tell the owner who it was.`;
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
            const is_it = this._isCovered(entity, this.body.state) || !!choice.unseen && !spared(entity) && isThreat(entity, flatDistance(entity, this.body.state), this.hurt?.by);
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
            also: choice.spare && ((entity, away) => away < NOTICE && !spared(entity) && isThreat(entity, away, fight.hurt_by) && (!choice.spare.includes(entity.id) || entity.id === fight.hurt_by)),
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
        const left = ended === 'killed' ? '' : ended === 'gone' ? `The ${name ?? 'one that hit you'} was out of view then.` : `You did not get the ${name ?? 'one that hit you'}${fight.why ? `: ${fight.why}` : ''}.`;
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

    /** Ticks of air it takes to get to air from here, as far as was seen. */
    _airNeeded(state) {
        const { memory } = this.body;
        const from = [state.x, state.y + 0.2, state.z].map(Math.floor);
        const needs = (length) => Math.max(LEAST_AIR, length * SWIM_STATES + SPARE_AIR);
        const up = wayUp(memory, from);
        if (up) return needs(up.length) + (up.unseen ? UNSEEN_ABOVE : 0);
        // under a lid, round corners. That is looked for a little in each state, and again now and then, since it moves and sees more
        if (state.air > SEARCHES_FROM) return LEAST_AIR;
        if (!this.search || Date.now() > this.search.until) this.search = { until: Date.now() + 1000, way: new AirSearch(memory, from, state.air / SWIM_STATES) };
        const { way } = this.search;
        way.advance(SEARCH_MS);
        return way.way ? needs(swimLength([way.from, ...way.way.cells])) : LEAST_AIR + LOOKS_FOR_AIR;
    }

    /** To the nearest air, as one who walks does it. */
    async _breathe(ctx) {
        const out = await toAir(ctx);
        return { end: !out, text: `You were running out of air and ${out ? 'came up to breathe' : 'could not get up to breathe'}. ${healthOf(ctx.body.state)}` };
    }

    /** Swims to the nearest solid ground that was seen, or back to where it last stood. */
    async _leaveLava(ctx) {
        const { body } = ctx;
        let state = await ctx.nextState();
        // every half second costs two hearts, so it keeps to one shore, and goes there with the keys while the view still turns
        let to = null;
        const been = new Set(); // where it was in lava there is no ground, whatever it remembers
        // out only where it stands: against a bank that is too high it hops out of the lava and falls back in
        const isOut = () => !state.in_lava && (state.on_ground || state.in_water || state.climbing);
        for (let i = 0; i < 200 && !isOut(); i++) {
            if (state.in_lava) been.add(`${Math.floor(state.x)},${Math.floor(state.z)}`);
            if (!to || !this._stands(to) || been.has(`${Math.floor(to.x)},${Math.floor(to.z)}`)) to = this._shore(state, been) ?? this.safe;
            if (to && i % 4 === 0) await body.aimAlong(yawTo(state, to), Math.min(Math.max(state.pitch, -10), 10));
            await body.hold(to ? ['jump', ...keysTo(state, to)] : ['jump']);
            state = await ctx.nextState();
        }
        await body.hold([]);
        if (!isOut()) return { end: true, text: 'You are in lava and cannot get out.' };
        return { text: `You fell into lava and got out. Your health is ${Math.round(state.health)} of 20.` };
    }

    /** Whether one can stand at a place, as far as was seen. */
    _stands(at) {
        const { memory } = this.body;
        const [x, y, z] = [at.x, at.y, at.z].map(Math.floor);
        const free = (up) => { const block = memory.get(x, y + up, z); return !!block && block.top === undefined && !HOT.test(block.name); };
        const ground = memory.get(x, y - 1, z);
        return ground?.top !== undefined && !HOT.test(ground.name) && free(0) && free(1);
    }

    _shore(state, been = new Set()) {
        const [x0, y0, z0] = [state.x, state.y, state.z].map(Math.floor);
        let best = null, least = Infinity;
        for (let x = x0 - 8; x <= x0 + 8; x++) for (let z = z0 - 8; z <= z0 + 8; z++) for (let y = y0 - 1; y <= y0 + 2; y++) {
            const away = Math.hypot(x + 0.5 - state.x, z + 0.5 - state.z) + Math.max(0, y - y0) * 1.5;
            if (away >= least) continue;
            const at = { x: x + 0.5, y, z: z + 0.5 };
            if (!been.has(`${x},${z}`) && this._stands(at)) [best, least] = [at, away];
        }
        return best;
    }

    /** What there is to do about burning: {name, run}, or null. Then nothing is touched, and note() tells why. */
    _fireWork(state, sees_to) {
        const { memory } = this.body;
        if (Date.now() > (this.rest.fire ?? 0)) {
            const bucket = this.items?.find(({ name, slot }) => name === 'water_bucket' && slot < HOTBAR);
            if (bucket && !/nether/.test(state.dimension)) return { name: 'fire', run: ctx => this._pour(ctx, bucket) };
            const water = memory.nearest('water', state, WATER);
            const lava = water && memory.nearest('lava', state, WATER + 3);
            const beside = !!lava && distance(water, lava) < 3;
            if (water && !beside) return { name: 'fire', run: ctx => this._intoWater(ctx, water) };
            this.rest.fire = Date.now() + 1000; // it may come to know some
            if (!this.told_fire) this.fire_note = `You are on fire, and ${beside ? 'the only water near has lava beside it' : 'there is no water near that you know of'}. ${healthOf(state)}`;
            this.told_fire = true;
        }
        return !sees_to.has('flames') && this._inFlames(state) ? { name: 'flames', run: ctx => this._stepOut(ctx) } : null;
    }

    /** Whether flames hurt it a moment ago, where it still is. What burns at the feet is seldom in view, and the memory may say air there. */
    _feels({ x, z }) {
        const { felt } = this;
        return !!felt && Date.now() - felt.at < FLAMES_MS && Math.hypot(x - felt.x, z - felt.z) < 0.5;
    }

    /** Whether it stands in flames, seen or felt. */
    _inFlames(state) {
        const { memory } = this.body;
        return this._feels(state) || [-0.3, 0.3].some(dx => [-0.3, 0.3].some(dz => /fire$/.test(memory.get(...[state.x + dx, state.y + 0.01, state.z + dz].map(Math.floor))?.name ?? '')));
    }

    async _pour(ctx, bucket) {
        const { body } = ctx;
        this.rest.fire = Date.now() + 4000; // what cannot be put out burns out
        let state = await ctx.nextState();
        await selectSlot(ctx, bucket.slot);
        await body.aimAlong(state.yaw, 88);
        await settle(ctx, 15);
        await click(ctx);
        state = await ctx.nextState();
        for (let i = 0; i < 12 && state.on_fire; i++) state = await ctx.nextState();
        const out = !state.on_fire;
        // taken up at once it leaves the flames around, and there is no way out between them
        for (let i = 0; out && i < DOUSES; i++) state = await ctx.nextState();
        await click(ctx); // and takes the water up again
        await body.aimAlong(state.yaw, 15);
        return out ? { text: `You were on fire and put it out with your water bucket. ${healthOf(state)}` } : {};
    }

    async _intoWater(ctx, water) {
        const { body } = ctx;
        this.rest.fire = Date.now() + 4000;
        let state = await ctx.nextState();
        // no way that it plans leads through flames, and with them on all sides it stood in them and looked round for one
        if (this._inFlames(state)) await this._stepOut(ctx);
        state = await ctx.nextState();
        // it stops when it is out
        const own = Object.create(ctx);
        let out = 0, wet = false;
        own.nextState = async () => {
            state = await ctx.nextState();
            wet ||= state.in_water;
            out = state.on_fire ? 0 : out + 1;
            if (out >= OUT_OF_FIRE) throw new Out();
            return state;
        };
        try {
            await travelTo(own, { name: 'water', point: { x: water.x + 0.5, y: water.y, z: water.z + 0.5 } }, 0.5);
            for (let i = 0; i < 20; i++) await own.nextState();
        } catch (error) {
            if (!(error instanceof Out)) throw error;
        }
        await body.hold([]);
        if (state.on_fire) return { text: `You are on fire and did not get to the water you know of. ${healthOf(state)}` };
        return { text: `You were on fire ${wet ? 'and put it out in water' : 'until it burned out'}. ${healthOf(state)}` };
    }

    /** Out of the flames, by steps over ground that was seen to bear and to be safe. Fire counts as free there: it stands in it already. */
    async _stepOut(ctx) {
        const { body } = ctx;
        const memory = { get: (...at) => { const block = body.memory.get(...at); return block && /fire$/.test(block.name) && !/campfire/.test(block.name) ? { ...block, name: 'air', top: undefined, bottom: undefined } : block; } };
        let state = await ctx.nextState();
        let heading, looks = 0;
        for (let i = 0, clear = 0; i < 80; i++) {
            const { to, yaw } = this._nextToFlames(memory, state, heading) ?? {};
            clear = to || this._isBurning(state) || this._feels(state) ? 0 : clear + 1;
            if (clear > 2) break;
            const wish = to && { x: to.x - state.x, z: to.z - state.z };
            const keys = wish && step(memory, state, wish, { look: Math.min(1.6, Math.hypot(wish.x, wish.z) + 0.3) })?.keys;
            heading = keys ? yaw : undefined;
            await body.hold(keys ?? []);
            // the ground around has to be seen, and a person looks where the fire is
            if (!keys && clear === 0 && i % 10 === 0) {
                if (looks > 4) break;
                await body.aimAlong(state.yaw + (looks++ ? 80 : 0), 50);
            }
            state = await ctx.nextState();
        }
        await body.hold([]);
        const out = !this._isBurning(state) && !this._feels(state);
        if (!out) this.rest.flames = Date.now() + 2000;
        return { text: `You stood in fire and ${out ? 'stepped out of it' : 'know no safe way out of it'}. ${healthOf(state)}` };
    }

    /** Whether there are flames where it stands, as far as was seen. */
    _isBurning({ x, y, z }) {
        const names = [-0.35, 0.35].flatMap(dx => [-0.35, 0.35].map(dz => this.body.memory.get(...[x + dx, y + 0.01, z + dz].map(Math.floor))?.name));
        return names.some(name => name === undefined || /fire$/.test(name));
    }

    /** The nearest place beside the flames to which a straight and safe line leads: {to, yaw}. None when it stands in no flames, or knows of none. */
    _nextToFlames(memory, state, heading) {
        if (!this._isBurning(state) && !this._feels(state)) return null;
        let best = null;
        for (let i = 0; i < 16; i++) {
            const yaw = i * 22.5, way = along(yaw);
            const line = lineOver(memory, state, { x: state.x + way.x * STEPS_FAR, z: state.z + way.z * STEPS_FAR }, 0.05);
            for (let away = 0.5; away <= line.length; away += 0.25) {
                const to = { x: state.x + way.x * away, y: state.y, z: state.z + way.z * away };
                if (this._isBurning(to) || this._feels(to)) continue;
                const worth = away + (heading === undefined || heading === yaw ? 0 : 0.5);
                if (!best || worth < best.worth) best = { to, yaw, worth };
                break;
            }
        }
        return best;
    }
}

const NOTHING = new Set();
const HOT = /lava|fire$|magma|campfire|cactus|sweet_berry|wither_rose/;
class Out extends Error {}

/** The keys that lead to a place whichever way one looks. */
const keysTo = (state, to) => KEYS[(Math.round((yawTo(state, to) - state.yaw) / 45) % 8 + 8) % 8];

const healthOf = ({ health }) => `Your health is ${Math.round(health)} of 20.`;
const tell = (names) => Object.entries(Object.groupBy(names, name => name)).map(([name, all]) => all.length > 1 ? `${all.length} of ${name}` : `a ${name}`).join(' and ');

async function click(ctx) {
    await ctx.body.hold(['use']);
    await ctx.nextState();
    await ctx.body.hold([]);
    await ctx.nextState();
}
