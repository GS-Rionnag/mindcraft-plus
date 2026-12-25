import { REACTION_TICKS } from './human.js';
import { approachOf, facts } from './skills/danger.js';
import { LEAST, getAway } from './skills/evade.js';
import { Fight, LOW_HEALTH } from './skills/fight.js';
import { isShooter, isThreat } from './skills/foes.js';
import { HOTBAR, selectSlot } from './skills/hands.js';
import { distance, flatDistance, settle, yawTo } from './skills/look.js';
import { travelTo } from './skills/walk.js';

// What the bot does without being asked, only while it has control anyway. TaskRunner asks react() in every state a task
// waits for. What that gives is done at once, and then the task goes on where it was, or ends with the reason.
//
// What to do about an enemy is not for the code to say. The model is told of it early, by notice(), while the task goes on. Until it has
// answered, one that gets to the player is only backed off from. Fighting back or running by itself is a mode the model or the owner sets.

/** What is asked with a danger. answer: how to say that the task is to go on. */
export const decide = (answer) => `Decide what to do about it. Another task ends the one that is going on. ${answer} to leave things as they are. Until then you only back off when one gets to you.`;

const FRESH_MS = 700;
const AT_ONES_THROAT = 3.5; // blocks at which an enemy is dealt with before it has hit
const HURT_MS = 2500; // for so long after being hurt the one who did it matters wherever it stands
const HISSING = 6.5; // blocks from a lit creeper
const TELL_AT = 16; // blocks
const TELL_GAP_MS = 4000;
const TELL_AGAIN = 4; // health lost since it was told of them
const FORGET_MS = 60_000;
const ENOUGH_TO_FIGHT = LOW_HEALTH + 3;
const LET_BE_MS = 20_000; // for one that cannot be got at
const WATER = 12; // blocks to go to put out a fire. It burns out by itself in the time a longer way takes
const BAD_FOOD = /rotten|spider_eye|poison|pufferfish|chorus|suspicious|potion|ominous|raw|^(chicken|beef|porkchop|mutton)$/;

const MODES = {
    self_preservation: 'Get out of lava and fire, get away from a creeper that is about to blow up, from a player who hits you, and out of reach of an enemy until you have said what to do about it, and eat when hungry or hurt. Interrupts all tasks.',
    self_defense: 'Standing order: fight back when an enemy attacks or comes close. Interrupts all tasks.',
    cowardice: 'Standing order: run away from enemies that attack or come close, and do not fight back. Interrupts all tasks.',
};
const ON = { self_preservation: true, self_defense: false, cowardice: false };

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
        this.let_be = new Map(); // id: until when
        this.rest = {}; // name: until when
        this.hurts = null;
        this.hurt = null; // {at, by, kind, player}
        this.told = new Map(); // id of an enemy the driver was told of: {n, at, accepted}
        this.notices = 0;
        this.told_at = 0;
        this.told_health = 20;
        approachOf(body);
        this.food = null; // the slot of something to eat, or null
        body.on('state', state => { this._notice(state); });
    }

    /** What has to be known when it comes to it. */
    _notice(state) {
        const { hurt } = state;
        if (hurt && this.hurts !== null && hurt.count > this.hurts) {
            const by = hurt.by === undefined ? undefined : this.body.memory.entity(hurt.by);
            this.hurt = { at: Date.now(), by: hurt.by, kind: hurt.kind, player: by?.player, health: state.health, is_player: by?.player !== undefined || hurt.kind === 'player' };
        }
        this.hurts = hurt?.count ?? null;
        if (state.on_ground && !state.in_lava && !state.on_fire) this.safe = { x: state.x, y: state.y, z: state.z };
        if (this.body.has_control && Date.now() > (this.looked ?? 0)) { // into the pockets, now and then
            this.looked = Date.now() + 2000;
            this.body.inventory().then(({ items, selected }) => {
                this.items = items;
                this.selected = selected;
                this.food = items.filter(({ slot, food, name }) => food && slot < HOTBAR && !BAD_FOOD.test(name))[0] ?? null;
            }).catch(() => {});
        }
    }

    /**
     * What to do about the state now, or null. Cheap, since it is asked every tick.
     * @param {Object} state
     * @param {number} [above] - only what matters more than this, the level of what is being done about another thing.
     * @param {boolean | 'players'} [fights] - the task is a fight itself, and sees to enemies, or to a player it was asked to fight.
     * @returns {{level: number, name: string, run: function(Object): Promise<{text, end}>} | null} run takes a context as a skill does.
     *   text says what happened, and end is true when the task should not go on.
     */
    react(state, above = 0, fights = false) {
        if (state.dead || state.gamemode === 'creative' || state.gamemode === 'spectator') return null;
        const now = Date.now();
        const all = [];
        const add = (level, name, run) => { if (level > above && now > (this.rest[name] ?? 0)) all.push({ level, name, run }); };
        const recent = this.hurt && now - this.hurt.at < HURT_MS ? this.hurt : null;
        const preserve = this.modes.isOn('self_preservation');
        const enemies = this._enemies(state, now, recent);
        const danger = enemies.filter(({ away, id, swelling }) => away < AT_ONES_THROAT || recent?.by === id || swelling > 0 && away < HISSING);

        if (preserve) {
            if (state.in_lava) add(6, 'lava', ctx => this._leaveLava(ctx));
            else if (state.on_fire) add(5, 'fire', ctx => this._putOut(ctx));
            if (recent?.is_player && fights !== 'players') add(4, 'player', ctx => this._leavePlayer(ctx, recent));
            if (!fights && !this.modes.isOn('self_defense') && enemies.some(({ swelling, away }) => swelling > 0 && away < HISSING)) add(3, 'creeper', ctx => this._backOff(ctx));
        }
        if (!fights && danger.length) {
            if (this.modes.isOn('cowardice')) add(2, 'flee', ctx => this._flee(ctx));
            else if (this.modes.isOn('self_defense') && state.health >= ENOUGH_TO_FIGHT) add(2, 'defend', ctx => this._defend(ctx));
            else if (preserve && danger.some(({ id }) => !this.told.get(id)?.accepted)) add(2, 'least', ctx => this._least(ctx));
        }
        if (preserve && this.food && !enemies.some(({ away }) => away < 10) && !state.in_water && (state.food <= 6 || state.health <= 10 && state.food < 18)) add(1, 'eat', ctx => this._eat(ctx));
        return all.sort((a, b) => b.level - a.level)[0] ?? null;
    }

    /**
     * What the driver has to be told of now, to decide about: an enemy that comes, once, and again when it has cost health since.
     * @param {{name, params}} [task] - what the driver is doing.
     * @param {boolean} [fights] - it deals with enemies already.
     * @returns {{n: number, text: string} | null} n is for accept.
     */
    notice(state, task = null, fights = false) {
        if (state.dead || state.gamemode === 'creative' || state.gamemode === 'spectator' || !this.items) return null;
        const now = Date.now();
        for (const [id, { at }] of this.told) if (now - at > FORGET_MS && now - (this.body.memory.entity(id)?.seen_at ?? 0) > FORGET_MS) this.told.delete(id);
        const recent = this.hurt && now - this.hurt.at < HURT_MS ? this.hurt : null;
        const enemies = this._enemies(state, now, recent).filter(({ away }) => away < TELL_AT);
        const tell = (accepted) => {
            this.told_health = state.health;
            for (const { id } of enemies) this.told.set(id, { n: this.notices, at: now, accepted });
        };
        if (fights) { // it is told of them when that ends
            tell(true);
            return null;
        }
        if (now - this.told_at < TELL_GAP_MS) return null;
        const approach = approachOf(this.body);
        const matters = (entity) => approach.comes(entity.id) || isShooter(entity) && entity.using >= REACTION_TICKS || recent?.by === entity.id || entity.away < AT_ONES_THROAT;
        const worse = this.told_health - state.health >= TELL_AGAIN;
        this.told_health = Math.max(this.told_health, state.health);
        if (!enemies.some(entity => matters(entity) && (worse || !this.told.has(entity.id)))) return null;
        this.notices++;
        this.told_at = now;
        tell(false);
        const doing = task ? ` You are busy with ${task.name} ${JSON.stringify(task.params ?? {})}, which goes on.` : '';
        return { n: this.notices, text: `DANGER. ${facts(this.body, state, this)}${doing}` };
    }

    /** The driver has answered notice n: what it does now is what it wants done about those enemies. */
    accept(n) {
        for (const about of this.told.values()) if (about.n <= n) about.accepted = true;
    }

    _enemies(state, now, recent) {
        const found = [];
        for (const entity of this.body.memory.entities) {
            if (!entity.living || now - entity.seen_at > FRESH_MS || now < (this.let_be.get(entity.id) ?? 0)) continue;
            const away = distance(entity, state);
            if (away < 24 && isThreat(entity, away, recent?.by)) found.push({ ...entity, away });
        }
        return found;
    }

    // ---- what it does ----

    /** Fights whatever attacks from near, until none is left that does. */
    async _defend(ctx) {
        const start = await ctx.nextState();
        const by = this.hurt?.by;
        const attacks = (entity) => isThreat(entity, flatDistance(entity, this.body.state), by) && !this.let_be.has(entity.id) &&
            (flatDistance(entity, this.body.state) < 9 || entity.id === by || isShooter(entity) && entity.using > 0);
        const fight = new Fight(ctx, attacks, { also: (entity, away) => isThreat(entity, away, by) && away < 9 });
        const { ended, name } = await fight.run(Infinity);
        const killed = fight.killed.length ? `killed ${tell(fight.killed)}` : '';
        const { health } = await ctx.nextState();
        const now = `Your health is ${Math.round(health)} of 20.`;
        if (ended === 'hurt') {
            const { away } = await getAway(ctx, (entity, at) => fight.fought.has(entity.id) || isThreat(entity, at, by));
            return { end: true, text: `You were attacked${name ? ` by a ${name}` : ''}, fought back${killed && ` and ${killed}`}, and ${away ? 'ran away' : 'tried to run away'} because your health was low. ${now}` };
        }
        if (ended === 'no way' || ended === 'too long') this._letBe(fight.target?.id);
        else this.rest.defend = Date.now() + (killed ? 0 : 3000); // it went off
        if (!killed && health >= start.health) return {};
        return { text: `On the way you were attacked${killed ? ` and ${killed}` : name ? ` by a ${name}, which is not there any more` : ''}. ${now}` };
    }

    /** Out of reach of what got to it, and no more, since nobody has said yet what to do about it. */
    async _least(ctx) {
        const by = this.hurt?.by;
        const names = new Set(this._enemies(await ctx.nextState(), Date.now(), this.hurt).map(({ type }) => type));
        const { away, cornered } = await getAway(ctx, (entity, at) => isThreat(entity, at, by), LEAST);
        if (cornered) return this._defend(ctx); // there is nothing else left
        const { health } = await ctx.nextState();
        this.rest.least = Date.now() + 1000;
        return { end: health <= LOW_HEALTH, text: `A ${[...names].join(' and a ') || 'creature'} got to you before you said what to do about it, so you ${away ? 'backed off' : 'tried to back off'}. Your health is ${Math.round(health)} of 20.` };
    }

    _letBe(id) {
        if (id === undefined) return;
        this.let_be.set(id, Date.now() + LET_BE_MS);
        setTimeout(() => { this.let_be.delete(id); }, LET_BE_MS).unref?.();
    }

    async _flee(ctx) {
        const by = this.hurt?.by;
        const names = new Set(this._enemies(await ctx.nextState(), Date.now(), this.hurt).map(({ type }) => type));
        const { away } = await getAway(ctx, (entity, at) => isThreat(entity, at, by));
        const { health } = await ctx.nextState();
        const text = `You ${away ? 'ran away' : 'tried to run away'} from ${names.size ? `a ${[...names].join(' and a ')}` : 'what attacked you'}. Your health is ${Math.round(health)} of 20.`;
        this.rest.flee = Date.now() + 1000;
        // going on would lead back to it
        return { end: health < ENOUGH_TO_FIGHT || !away, text };
    }

    async _backOff(ctx) {
        const { away } = await getAway(ctx, (entity) => entity.type === 'creeper', { far: 8, states: 60 });
        return { text: `A creeper was about to blow up, and you ${away ? 'got away from it' : 'backed off'}.` };
    }

    /** One does not hit back at a player: it may be a mistake or a game, and the owner is the one who has to live with it. */
    async _leavePlayer(ctx, { player, by }) {
        this.rest.player = Date.now() + 1000;
        const who = player ? `The player ${player}` : 'A player you did not see';
        const { away } = await getAway(ctx, (entity) => entity.player !== undefined && (by === undefined || entity.id === by), { far: 14, states: 200 });
        const { health } = await ctx.nextState();
        return { end: true, text: `${who} hit you. You did not hit back, and ${away ? 'got away' : 'tried to get away'}. Your health is ${Math.round(health)} of 20. Tell the owner who it was.` };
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
        return { text: `You fell into lava and got out. Your health is ${Math.round(state.health)} of 20.`, end: state.health <= LOW_HEALTH };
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

    async _eat(ctx) {
        this.rest.eat = Date.now() + 8000;
        const { slot, name } = this.food;
        await selectSlot(ctx, slot);
        let state = await ctx.nextState();
        // the same button opens and feeds what is under the crosshair
        for (const pitch of [-25, -60, 20]) {
            if (!state.target) break;
            await ctx.body.aimAlong(state.yaw, pitch);
            await settle(ctx, 20);
            state = await ctx.nextState();
        }
        if (state.target) return {};
        const { food } = state;
        await ctx.body.hold(['use']);
        for (let i = 0; i < 45 && state.food <= food; i++) state = await ctx.nextState();
        await ctx.body.hold([]);
        this.looked = 0; // there is one less now
        if (state.food <= food) return {};
        return { text: `You ate 1 ${name}. Your hunger bar is at ${state.food} of 20.` };
    }
}

const HOT = /lava|fire$|magma|campfire|cactus|sweet_berry|wither_rose/;
class Out extends Error {}

const tell = (names) => Object.entries(Object.groupBy(names, name => name)).map(([name, all]) => all.length > 1 ? `${all.length} of ${name}` : `a ${name}`).join(' and ');

async function click(ctx) {
    await ctx.body.hold(['use']);
    await ctx.nextState();
    await ctx.body.hold([]);
    await ctx.nextState();
}
