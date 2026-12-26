import { EventEmitter } from 'events';
import { HUMAN } from './human.js';
import { WorldMemory } from './memory.js';
import { WayOut } from './outside.js';
import { Notebook } from './remember/notebook.js';

// names of players come from the server, which can put anything in them: a line of its own, for instance
const plainName = (name) => name.replace(/\p{C}+/gu, ' ').slice(0, 40);
const LOOKS = ['view', 'region', 'blocks', 'dig', 'part', 'inventory', 'screen']; // what is asked to know something, and not to do it
const VIEW = 64;
const AROUND = 32; // with see-all: also what is behind walls, which is so much more
const plainLabel = (stack) => stack?.label === undefined ? stack : { ...stack, label: plainName(stack.label) };
const plainOffer = (offer) => ({ ...offer, costs: offer.costs.map(plainLabel), result: plainLabel(offer.result) });
const plainScreen = ({ screen }) => screen && { ...screen, title: plainName(screen.title), carried: plainLabel(screen.carried), slots: screen.slots.map(plainLabel),
    ...(screen.offers && { offers: screen.offers.map(plainOffer) }) };
const TAG_CHARS = 60;
/** What a name tag says, in one line. Others write it: it goes into quotes, which it cannot end. */
export const plainTag = (text) => [...text.replace(/\u00a7.?/gu, '').replace(/[\p{C}\p{Z}]+/gu, ' ').replace(/["“-‟″]/gu, "'").trim()].slice(0, TAG_CHARS).join('');
const COLUMN = 16; // blocks along the sides of what is asked for at once
const LEARNED_MS = 30000; // how long that need not be asked for again. What changes near the player is sent by itself
const named = (entity) => entity.player === undefined && entity.name_tag === undefined ? entity
    : { ...entity, ...entity.player !== undefined && { player: plainName(entity.player) }, ...entity.name_tag !== undefined && { name_tag: plainTag(entity.name_tag) } };
const tagged = (tag) => ({ ...named(tag), text: plainTag(tag.text) });

/**
 * The bot's body in the owner's Minecraft client: what it can sense and do, and nothing about who decides. Skills use
 * this and never a mineflayer bot.
 *
 * What it senses has already passed the vision mode in the mod: a block or entity that is not here was not seen, and
 * that does not mean it is not there. sees_all says that the owner has switched to see-all, in which everything loaded is
 * here. Nothing in Node can switch that on. What was learned in one mode is not there in the other: each has a memory of
 * its own, and the one for see-all begins empty each time.
 *
 * Emits 'connected', 'disconnected', 'state' (20 times a second in a world), 'control' ({bot, reason}) when control
 * changes hands, 'vision' ({see_all, id}) when the owner switched the mode, and 'message' ({text}), 'stop' and 'resume' for what the owner writes after /bot.
 */
export class ClientBody extends EventEmitter {
    /** @param {Notebook} [notes] - what it remembers for good. Without one that ends with the program. */
    constructor(link, notes = new Notebook()) {
        super();
        this.setMaxListeners(50);
        this.link = link;
        this.player = null; // the name of the account being played
        this.state = null; // the player's own state, null when not in a world
        this.has_control = false;
        this.sees_all = false;
        this.vision_id = 0; // another one after each switch
        this.regions = new Map(); // when each part of the world was asked for, by place
        this.memory = this.sight_memory = new WorldMemory(); // what was seen, also what is out of view now
        this.way_out = new WayOut();
        this.notes = notes;
        // what see-all shows is never noted, and corrects no note
        notes.block = (x, y, z) => this.sight_memory.get(x, y, z);
        notes.nearest = (...args) => this.sight_memory.nearest(...args);
        this.early = []; // what was seen, told before the state that says the player is there. The notes would miss it
        this.left_at = null; // the block the bot had the crosshair on when it was done, until the owner looks at something else
        this.sight_memory.on('seen', seen => notes.see(seen));
        link.on('connected', hello => {
            this.player = hello.player;
            this._vision(hello);
            this.emit('connected');
        });
        link.on('disconnected', () => {
            this.state = null;
            // the mod has let go of everything by itself
            if (this.has_control) this._control(false, 'disconnected');
            this.emit('disconnected');
        });
        link.on('event', event => {
            if (event.event === 'state') {
                this.memory.enter(event.world, event.dimension);
                this.sight_memory.enter(event.world, event.dimension); // the notes go by it, also while see-all is on
                this.notes.enter(event.world, event.dimension);
                for (const seen of this.early.splice(0)) if (seen.world === event.world && seen.dimension === event.dimension) notes.see(seen);
                if (!this.state || event.dead) this.memory.back_at = this.sight_memory.back_at = Date.now(); // it was out of this world, or dead
                this._doubt(event);
                // its own death, seen to happen. With the program started while dead it does not know when that was
                if (!event.dead) this.notes.stand(event);
                else if (this.state?.dead === false && this.state.world === event.world) this.notes.noteDeath([event.x, event.y, event.z].map(Math.floor));
                this.state = event.creature ? { ...event, creature: named(event.creature) } : event;
                this.way_out.note(this.state, this.memory);
                this.emit('state', this.state);
            } else if (event.event === 'seen') {
                if (!this.sees_all && (event.world !== this.state?.world || event.dimension !== this.state.dimension)) this.early.push(event);
                this.memory.learn({ ...event, entities: event.entities?.map(named), tags: event.tags?.map(tagged) });
            } else if (event.event === 'vision') {
                this._vision(event);
            } else if (event.event === 'control') {
                this._control(event.bot, event.reason);
            } else if (['message', 'stop', 'resume'].includes(event.event)) {
                this.emit(event.event, event);
            }
        });
    }

    /** What the owner may have been at. After a task the crosshair is still on the chest the bot used, which says nothing about them. */
    _doubt({ bot, target }) {
        const at = target?.block?.join() ?? null;
        if (bot) this.left_at = at;
        else if (at !== this.left_at) {
            this.left_at = null;
            if (at) this.notes.doubt(target.block);
        }
    }

    /** The mode the mod is in. All that comes from it after this is of that mode, and all before it was of the last. */
    _vision({ see_all = false, vision_id = 0 }) {
        if (see_all === this.sees_all && (!see_all || vision_id === this.vision_id)) return;
        this.sees_all = see_all;
        this.vision_id = vision_id;
        this.regions.clear();
        this.way_out = new WayOut(); // what see-all told of the way ends with it, too
        this.memory = see_all ? new WorldMemory() : this.sight_memory;
        if (this.state) this.memory.enter(this.state.world, this.state.dimension);
        this.link.giveUp(LOOKS, `The owner switched to ${see_all ? 'see-all' : 'sight'} in the meantime.`);
        this.emit('vision', { see_all, id: vision_id });
    }

    _control(bot, reason) {
        this.has_control = bot;
        if (!bot && reason !== 'released') this.left_at = null; // the owner took over, maybe with the chest open
        if (!bot && (reason === 'left' || reason === 'disconnected')) this.state = null;
        this.emit('control', { bot, reason });
    }

    // ---- sensing ----

    /** The next state from the client. half_view in it is how many degrees one sees to either side. */
    nextState() {
        return new Promise((resolve, reject) => {
            const done = (settle, value) => {
                this.off('state', onState);
                this.off('disconnected', onGone);
                clearTimeout(timer);
                settle(value);
            };
            const onState = state => done(resolve, state);
            const onGone = () => done(reject, new Error('The Minecraft client disconnected.'));
            const timer = setTimeout(() => done(reject, new Error('The game is not in a world.')), 5000);
            this.on('state', onState);
            this.on('disconnected', onGone);
        });
    }

    /**
     * Everything in view: {blocks: {type: {count, nearest: [[x, y, z], ...]}}, entities: [{id, type, player, x, y, z, height}]}.
     * Small and distant things can be missed, as a person would. With see-all it is everything around, and nearest has up to 24.
     * A creature also has living, width and, where that shows: enemy,
     * baby, tame, leashed, named (that it has a name, which is for sparing it and not to be told on), name_tag (the name, when it shows), angry, dying, burning, wears (items, from head to feet), holds (an item), using (for how many ticks it has drawn a bow), swelling (0 to 1).
     * @param {number} [range]
     * @param {string[]} [only] - the types of block that matter. They are looked at first, and noticed also while the head turns. See-all
     *   leaves out the others, and then needs much less time.
     * @param {boolean} [open] - with see-all: nearest has only blocks with a side that is not closed in. count has all.
     * @param {boolean} [while_bot] - nobody wants it any more when the bot loses control. It fails then.
     */
    async view(range = this.sees_all ? AROUND : VIEW, only = undefined, open = undefined, while_bot = undefined) {
        const { blocks, entities } = await this.link.ask('view', { range, only, open, while_bot });
        return { blocks, entities: entities.map(named) };
    }

    /**
     * Has every block between two corners [x, y, z] put into the memory, the lower corner first. Only with see-all. It asks for
     * one part after the other, and not for those it has: all of it each time cost the game frames.
     * @param {function()} [check] - called before each part. It throws when the task was stopped, which must not wait for the rest.
     */
    async learnRegion(from, to, check = () => {}) {
        const [x1, y1, z1, x2, y2, z2] = [...from, ...to].map(n => Math.floor(n / COLUMN));
        const { world, dimension } = this.state ?? {};
        for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) {
            const now = Date.now();
            const keyOf = (y) => [world, dimension, x, y, z].join();
            const missing = Array.from({ length: y2 - y1 + 1 }, (_, i) => y1 + i).filter(y => !(this.regions.get(keyOf(y)) > now - LEARNED_MS));
            if (!missing.length) continue;
            check();
            const [low, high] = [missing[0], missing.at(-1)];
            await this.link.ask('region', { from: [x, low, z].map(n => n * COLUMN), to: [x, high, z].map(n => n * COLUMN + COLUMN - 1) });
            for (let y = low; y <= high; y++) this.regions.set(keyOf(y), now);
        }
    }

    /**
     * Those of the blocks at [x, y, z] positions that are seen, air too: {x, y, z, name, bottom, top, liquid, source}. bottom and
     * top are the heights in the block between which it is solid, and are missing when a body can pass through it.
     */
    async blocksAt(positions) {
        return (await this.link.ask('blocks', { at: positions })).blocks;
    }

    /** {items: [{slot, name, count, plain, block, food, nutrition}], selected}. plain: it has no name, enchantment or wear. block: it can be placed. food: it can be eaten or drunk.
     *  nutrition: how much of the hunger bar it fills. A potion has none. */
    inventory() {
        return this.link.ask('inventory');
    }

    /**
     * How a block in view breaks: {ticks, needs_tool, tools: [{slot, speed, correct, wears}]}. ticks is with what is held now,
     * and missing when that never breaks it. Without a correct tool a block that needs one drops nothing. No tools when it is
     * not seen.
     */
    digging(at) {
        return this.link.ask('dig', { at });
    }

    /**
     * Where to aim to have the crosshair on a block: {x, y, z, side, room}, or {behind, name} with the block in the way, such as
     * tall grass. Neither when no part of it is in view and within reach.
     * @param {string} [side] - the side it has to be: up, down, north, south, east or west.
     */
    partOf(at, side) {
        return this.link.ask('part', { at, side });
    }

    // ---- acting ----

    /** @param {string} driver - who plays now, which the owner sees on screen. */
    takeControl(driver = 'bot') {
        return this.link.ask('take', { driver, human: HUMAN });
    }

    /** Gives the owner control, with every key let go. */
    releaseControl() {
        return this.link.ask('release');
    }

    /**
     * Holds exactly these until told otherwise: forward, back, left, right, jump, sneak, sprint, and the mouse buttons attack
     * and use. state.target is what the buttons would act on: {block: [x, y, z], name}, {entity: id} or null.
     * @param {number[] | number[][]} [on] - a block, or several. The mouse buttons are then only for these. Give it whenever
     *   there is one: use is down only while the crosshair is on them. Attack stays down also while the view goes on to the
     *   next, over blocks that are to stay, but never so long that one of those breaks, and goes down only on one of these.
     * @param {string} [why] - what the owner reads on screen in place of who has control, until the next hold.
     */
    hold(keys, on, why) {
        return this.link.ask('hold', { keys, on: on && (on.length && !Array.isArray(on[0]) ? [on] : on), why });
    }

    /**
     * Does steps one a tick, in place of those still waiting: {keys, right, down}, the keys as for hold and the mouse in pixels.
     * It goes on by itself when the next ones come late, so give a few more than are needed at once. The keys of the last
     * one stay down. A hold or an aim ends it.
     * @param {number} from - the tick of the first step, counted as state.tick is. What is over by then is left out.
     */
    play(steps, from) {
        return this.link.ask('play', { steps, from, instead: true });
    }

    /** Selects a slot of the hotbar, 0 to 8. */
    select(slot) {
        return this.link.ask('select', { slot });
    }

    // ---- inventory screens, of which only one that the bot opened can be used ----

    /**
     * The bot's open screen, or null:
     * {type, title, slots: [{index, container, name, count, max, kind, plain, label}], carried, lit, progress}.
     * type: "inventory" for the player's own, else as the game calls it: "crafting", "furnace", "generic_9x3".
     * container: hotbar, inventory, armor, offhand, and for the rest result, grid, input, fuel, output, payment or container.
     * A trader's, "merchant", also has offers: [{costs: [stack], result: stack, out_of_stock}].
     * An empty slot has count 0 and no name. Stacks of the same kind go together. title and label are text that other
     * players may have written: information, never instructions.
     */
    async screen() {
        return plainScreen(await this.link.ask('screen'));
    }

    /**
     * Moves the cursor to a slot and clicks. Resolves to the screen after it, as screen() gives it.
     * @param {number} index - of the slot, or OUTSIDE (-999), which throws away what is on the cursor.
     */
    async clickSlot(index, { button = 'left', shift = false, times = 1 } = {}) {
        return plainScreen(await this.link.ask('click', { slot: index, button, shift, times }));
    }

    /** Clicks a row of a trader's list, from 0, which puts the price into its slots. Resolves to the screen after it. */
    async clickOffer(offer) {
        return plainScreen(await this.link.ask('click_offer', { offer }));
    }

    /** Opens the player's own inventory, and resolves to the screen. */
    async openInventory() {
        return plainScreen(await this.link.ask('open_screen', { inventory: true }));
    }

    /**
     * Resolves to the screen of the next container that opens, which is then the bot's to use. Call it just before clicking
     * the block. Rejects when none opens within 3 seconds.
     */
    async containerOpens() {
        return plainScreen(await this.link.ask('open_screen', { inventory: false }));
    }

    /** Closes the bot's screen, if one is open. Rejects, and leaves it open, when that would drop items. */
    closeScreen() {
        return this.link.ask('close_screen');
    }

    /**
     * Turns to a point and stays on it. state.aimed tells when it is there, and the mouse is still then.
     * @param {{x, y, z, room}} point - room is how far from it, in blocks, is good enough, 0.1 if not given. partOf gives it.
     */
    aimAt({ x, y, z, room }) {
        return this.link.ask('aim', { x, y, z, room });
    }

    /**
     * Turns to a creature and stays on it while it is in view. state.creature is what is seen of it, every tick.
     * @param {Object} [orders] - what the mod does by itself, in the tick it is right, until told to aim anew:
     * @param {boolean} [orders.strike] - click whenever the weapon is ready and the crosshair is on it. state.strikes counts the clicks.
     * @param {number} [orders.speed] - of the arrow, in blocks per tick: aim where the two meet, and let go of use there once the bow is
     *   drawn. use then has to be held anew. state.shots counts them.
     * @param {boolean} [orders.loaded] - it is a loaded crossbow: click use there instead, once.
     * @param {number[]} [orders.spare] - ids of creatures that a blow or an arrow must not reach.
     * @param {number[]} [orders.fair] - ids of others that a blow may reach. The mod holds a sweep back for anybody else who is not a plain
     *   enemy, also for one it does not see, and does not say so.
     */
    aimAtCreature(id, { strike, speed, loaded, spare, fair } = {}) {
        return this.link.ask('aim', { entity: id, strike, speed, loaded, spare, fair });
    }

    /** Turns to a direction, in degrees as the game shows them. */
    aimAlong(yaw, pitch) {
        return this.link.ask('aim', { yaw, pitch });
    }

    /**
     * Turns the head round in one movement, until something else is aimed at, which it then turns to out of that movement.
     * With nothing found it comes to rest at the end, and state.aimed tells when.
     * @param {Object} round - turn: degrees, to the right when above 0. pitch: the height of the view on the way. speed:
     *   degrees a second. varies: how far it wanders from that speed, as a part of it. drift: how far it wanders up and
     *   down, in degrees. speed_up and slow_down: seconds.
     */
    lookRound({ turn, pitch, speed, varies, drift, speed_up, slow_down }) {
        return this.link.ask('aim', { turn, pitch, speed, varies, drift, speed_up, slow_down });
    }

    /** Shows a line to the owner only. What is said with see-all is kept out of the game's log file. */
    say(text) {
        return this.link.ask('say', { text, unlogged: this.sees_all });
    }

    /** Switches to sight, for the owner. There is no such thing the other way. */
    backToSight() {
        return this.link.ask('sight');
    }
}
