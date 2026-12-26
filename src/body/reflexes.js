import { isLit, isThreat, spared } from './skills/foes.js';
import { getAway } from './skills/evade.js';
import { KEYS } from './skills/footwork.js';
import { Fight } from './skills/fight.js';
import { HOTBAR, selectSlot } from './skills/hands.js';
import { distance, flatDistance, settle, yawTo } from './skills/look.js';
import { travelTo } from './skills/walk.js';

// What the bot does without being asked, only while it has control anyway. TaskRunner asks react() in every state a task
// waits for. What that gives is done at once, and then the task goes on where it was, or ends with the reason.
//
// By itself it only gets out of lava, fire and water without air, and away from a creeper that hisses. What to do about any other creature
// is not decided here: it comes in through choose(), and without that the task goes on.

const FRESH_MS = 700;
const HURT_MS = 2500; // for so long after being hurt the one who did it counts as an enemy wherever it stands
const HISSING = 7; // blocks from a lit creeper, which goes out beyond that
const NEAR = 16; // blocks at which an enemy counts for the health to get away at
const TELL_PLAYER_MS = 10_000;
const WATER = 12; // blocks to go to put out a fire. It burns out by itself in the time a longer way takes
const RISES = 0.12; // blocks a tick, of a swimmer with jump held
const SWIMS = 0.09; // blocks a tick to the side
const SPARE_AIR = 40; // ticks
const LEAST_AIR = 100; // of 300. With so little it goes up however near the air seems, since what it remembers over it can be wrong
const OUT_OF_FIRE = 3; // ticks. For a moment the game shows no flames in between
const UNSEEN_ABOVE = 60; // ticks more when what is over the water was not seen: it may be a lid
const LOOKS_FOR_AIR = 100; // ticks more under a lid, when no way out is known
const DOUSES = 14; // ticks water needs to run over the flames around
const OUT = 10; // ticks out of the lava after which it is out. A swimmer bobs
const BREATHES = 200; // of 300. With so much it goes on

const MODES = {
    self_preservation: 'Get out of lava and fire, up for air, and away from a creeper that is about to blow up. Interrupts all tasks.',
};
const ON = { self_preservation: true };
const CHOICES = ['kill', 'away', 'ignore'];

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
            this.body.inventory().then(({ items }) => { this.items = items; }).catch(() => {});
        }
    }

    /**
     * What is to be done about creatures from now on. The only place where that is said: nothing in here makes a choice.
     * @param {Object | null} choice - null for none.
     * @param {'kill' | 'away' | 'ignore'} choice.do - kill: the task waits for the fight and then goes on. away: it gets clear, and the task
     *   ends. ignore: the task goes on.
     * @param {number} [choice.leave] - the health at which it gets away whatever was chosen. Never if not given.
     * @param {number[]} [choice.ids] - whom it is about. Those with a name or a master only count when they are in here.
     * @param {string[]} [choice.types] - or all of these kinds. With neither, every enemy. Never a player.
     */
    choose(choice) {
        if (choice && !CHOICES.includes(choice.do)) throw new Error(`"${choice.do}" is none of ${CHOICES.join(', ')}.`);
        this.choice = choice;
    }

    /**
     * What to do about the state now, or null. Cheap, since it is asked every tick.
     * @param {Object} state
     * @param {number} [above] - only what matters more than this, the level of what is being done about another thing.
     * @param {boolean} [fights] - the task deals with creatures itself.
     * @returns {{level: number, name: string, run: function(Object): Promise<{text, end}>} | null} run takes a context as a skill does.
     *   text says what happened, and end is true when the task should not go on.
     */
    react(state, above = 0, fights = false) {
        if (state.dead || state.gamemode === 'creative' || state.gamemode === 'spectator') return null;
        const all = [];
        const add = (level, name, run) => { if (level > above && Date.now() > (this.rest[name] ?? 0)) all.push({ level, name, run }); };
        if (this.modes.isOn('self_preservation')) {
            if (state.in_lava) add(6, 'lava', ctx => this._leaveLava(ctx));
            else if (state.on_fire) add(5, 'fire', ctx => this._putOut(ctx));
            if (this.sinks && state.air <= this._airNeeded(state)) add(6, 'air', ctx => this._breathe(ctx));
            if (!fights && this._around(state).some(entity => isLit(entity) && entity.away < HISSING)) add(3, 'creeper', ctx => this._backOff(ctx));
        }
        const { choice } = this;
        if (choice && !fights) {
            const covered = this._covered(state);
            const low = choice.leave !== undefined && state.health <= choice.leave && [...covered, ...this._enemies(state)].some(({ away }) => away < NEAR);
            if (low || choice.do === 'away' && covered.length) add(2, 'away', ctx => this._getAway(ctx, low));
            else if (choice.do === 'kill' && covered.length) add(2, 'kill', ctx => this._kill(ctx));
        }
        return all.sort((a, b) => b.level - a.level)[0] ?? null;
    }

    /** A line for the driver about a player who hit the bot, or null. Nothing is done about it: it may be a mistake or a game. */
    note() {
        const { hit_by } = this;
        this.hit_by = undefined;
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
        const { ids, types } = this.choice ?? {};
        if (entity.player !== undefined) return false;
        if (ids) return ids.includes(entity.id);
        if (spared(entity)) return false;
        return types ? types.includes(entity.type) : isThreat(entity, flatDistance(entity, state), this.hurt?.by);
    }

    _covered(state) {
        return this._around(state).filter(entity => entity.away < 24 && this._isCovered(entity, state));
    }

    // ---- what was chosen ----

    async _kill(ctx) {
        const { choice } = this;
        const meant = new Set(); // one that falls over is no threat any more, and is still one of them
        const wanted = (entity) => {
            if (this.choice === choice && this._isCovered(entity, this.body.state)) meant.add(entity.id);
            return this.choice === choice && meant.has(entity.id);
        };
        const fight = new Fight(ctx, wanted, { low: choice.leave ?? 0 });
        const { ended, name } = await fight.run(this._covered(await ctx.nextState()).length);
        if (ended === 'hurt') return this._getAway(ctx, true, fight);
        // what cannot be got at, or was lost sight of, would be begun with again and again
        if (ended !== 'killed' || choice.ids) this._done(choice);
        const killed = fight.killed.length ? `You killed ${tell(fight.killed)} on the way.` : '';
        const left = ended === 'killed' ? '' : ended === 'gone' ? `The ${name} was out of view then.` : `You did not get the ${name}${fight.why ? `: ${fight.why}` : ''}.`;
        return { text: `${[killed, left].filter(Boolean).join(' ')} ${healthOf(await ctx.nextState())}` };
    }

    async _getAway(ctx, low, fight = null) {
        const { choice } = this;
        const state = await ctx.nextState();
        const names = [...new Set([...this._covered(state), ...this._enemies(state)].map(({ type }) => type))];
        const { away, cornered } = await getAway(ctx, (entity) => fight?.fought.has(entity.id) || this._isCovered(entity, this.body.state) || isThreat(entity, distance(entity, this.body.state), this.hurt?.by));
        this._done(choice);
        const killed = fight?.killed.length ? `You killed ${tell(fight.killed)}. ` : '';
        const why = low ? `Your health was down to ${choice.leave}, so you` : 'You';
        return { end: true, text: `${killed}${why} ${away ? 'got away' : cornered ? 'tried to get away, but know no way out,' : 'ran, but are not clear yet,'} from ${names.length ? `a ${names.join(' and a ')}` : 'what was there'}. ${healthOf(await ctx.nextState())}` };
    }

    /** It is carried out, unless another has come in its place meanwhile. */
    _done(choice) {
        if (this.choice === choice) this.choice = null;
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
        const need = Math.max(LEAST_AIR, up / RISES + SPARE_AIR);
        const over = memory.get(x, y + up, z);
        if (!over) return need + UNSEEN_ABOVE;
        if (over.top === undefined || state.air > need + 12 / SWIMS + LOOKS_FOR_AIR) return need;
        // under a lid
        const to = this._openWater(state);
        return need + (to ? flatDistance(to, state) / SWIMS : LOOKS_FOR_AIR);
    }

    /** Up, or first to where the way up is open. */
    async _breathe(ctx) {
        const { body } = ctx;
        let state = await ctx.nextState();
        for (let i = 0; i < 300 && state.in_water && state.air < BREATHES; i++) {
            const to = this._openWater(state);
            // a hole one block wide lets the body through only when it is under its middle
            const aside = to && flatDistance(to, state) > 0.15;
            if (i % 4 === 0) await body.aimAlong(aside && flatDistance(to, state) > 0.7 ? yawTo(state, to) : state.yaw, to ? -20 : -60);
            await body.hold(aside ? ['jump', ...keysTo(state, to)] : ['jump']);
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
        // every half second costs two hearts, so it keeps to one shore, and goes there with the keys while the view still turns
        let to = null;
        const been = new Set(); // where it was in lava there is no ground, whatever it remembers
        for (let i = 0, out = 0; i < 200 && out < OUT && !(state.on_ground && !state.in_lava); i++) {
            if (state.in_lava) been.add(`${Math.floor(state.x)},${Math.floor(state.z)}`);
            if (!to || !this._stands(to) || been.has(`${Math.floor(to.x)},${Math.floor(to.z)}`)) to = this._shore(state, been) ?? this.safe;
            if (to && i % 4 === 0) await body.aimAlong(yawTo(state, to), Math.min(Math.max(state.pitch, -10), 10));
            await body.hold(to ? ['jump', ...keysTo(state, to)] : ['jump']);
            state = await ctx.nextState();
            out = state.in_lava ? 0 : out + 1;
        }
        await body.hold([]);
        if (state.in_lava) return { end: true, text: 'You are in lava and cannot get out.' };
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
            // taken up at once it leaves the flames around, and there is no way out between them
            for (let i = 0; out && i < DOUSES; i++) state = await ctx.nextState();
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
            let out = 0;
            own.nextState = async () => {
                state = await ctx.nextState();
                out = state.on_fire ? 0 : out + 1;
                if (out >= OUT_OF_FIRE) throw new Out();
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
        return state.on_fire ? { text: `You are on fire, and there is no water near that you know of. ${lost(state)}` } : {};
    }
}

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
