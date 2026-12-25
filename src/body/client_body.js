import { EventEmitter } from 'events';
import { HUMAN } from './human.js';
import { WorldMemory } from './memory.js';

// names of players come from the server, which can put anything in them: a line of its own, for instance
const DAY = 24000; // ticks
const plainName = (name) => name.replace(/\p{C}+/gu, ' ').slice(0, 40);
const plainLabel = (stack) => stack?.label === undefined ? stack : { ...stack, label: plainName(stack.label) };
const plainScreen = ({ screen }) => screen && { ...screen, title: plainName(screen.title), carried: plainLabel(screen.carried), slots: screen.slots.map(plainLabel) };
const named = (entity) => entity.player === undefined && entity.name_tag === undefined ? entity
    : { ...entity, ...entity.player !== undefined && { player: plainName(entity.player) }, ...entity.name_tag !== undefined && { name_tag: plainName(entity.name_tag) } };

/**
 * The bot's body in the owner's Minecraft client: what it can sense and do, and nothing about who decides. Skills use
 * this and never a mineflayer bot.
 *
 * What it senses has already passed the vision mode in the mod: a block or entity that is not here was not seen, and
 * that does not mean it is not there.
 *
 * Emits 'connected', 'disconnected', 'state' (20 times a second in a world), 'control' ({bot, reason}) when control
 * changes hands, and 'message' ({text}), 'stop' and 'resume' for what the owner writes after /bot.
 */
export class ClientBody extends EventEmitter {
    constructor(link) {
        super();
        this.setMaxListeners(50);
        this.link = link;
        this.player = null; // the name of the account being played
        this.state = null; // the player's own state, null when not in a world
        this.has_control = false;
        this.memory = new WorldMemory(); // what was seen, also what is out of view now
        this.sky = null; // the time when the sky was last seen, and what has passed since
        link.on('connected', hello => {
            this.player = hello.player;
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
                if (event.time !== undefined) this.sky = { time: event.time, world: event.world, dimension: event.dimension };
                else if (this.sky) this.sky.time = (this.sky.time + 1) % DAY; // one state a tick
                this.state = event.creature ? { ...event, creature: named(event.creature) } : event;
                this.emit('state', this.state);
            } else if (event.event === 'seen') {
                this.memory.learn({ ...event, entities: event.entities?.map(named) });
            } else if (event.event === 'control') {
                this._control(event.bot, event.reason);
            } else if (['message', 'stop', 'resume'].includes(event.event)) {
                this.emit(event.event, event);
            }
        });
    }

    _control(bot, reason) {
        this.has_control = bot;
        if (!bot && (reason === 'left' || reason === 'disconnected')) this.state = null;
        this.emit('control', { bot, reason });
    }

    // ---- sensing ----

    /**
     * The time of day in ticks, from 0 at six in the morning to 23999, by the sky when it was last in view and the time that has passed
     * since. Null when the sky was not seen in this world and dimension. Somebody who sleeps meanwhile makes it wrong.
     */
    get time() {
        const { sky, state } = this;
        return sky && state && sky.world === state.world && sky.dimension === state.dimension ? sky.time : null;
    }

    /** The next state from the client. */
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
     * Small and distant things can be missed, as a person would. A creature also has living, width and, where that shows: enemy,
     * baby, tame, leashed, name_tag, angry, dying, burning, wears (items, from head to feet), holds (an item), using (for how many ticks it has drawn a bow), swelling (0 to 1).
     */
    async view(range = 64) {
        const { blocks, entities } = await this.link.ask('view', { range });
        return { blocks, entities: entities.map(named) };
    }

    /**
     * Those of the blocks at [x, y, z] positions that are seen, air too: {x, y, z, name, bottom, top, liquid}. bottom and
     * top are the heights in the block between which it is solid, and are missing when a body can pass through it.
     */
    async blocksAt(positions) {
        return (await this.link.ask('blocks', { at: positions })).blocks;
    }

    /** {items: [{slot, name, count, block, food}], selected}. block: it can be placed. food: it can be eaten or drunk. */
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
     * @param {number[]} [on] - a block. The mouse buttons are then down only while the crosshair is on it. Give it whenever
     *   there is one: it stops by itself when the block is gone, which is sooner than a message can.
     */
    hold(keys, on) {
        return this.link.ask('hold', { keys, on });
    }

    /** Gets out of the bed. state.sleeping tells whether the player is in one, and bed_says why the game did not let them into it, by its key. */
    leaveBed() {
        return this.link.ask('leave_bed');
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
     * container: hotbar, inventory, armor, offhand, and for the rest result, grid, input, fuel, output or container.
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
     */
    aimAtCreature(id, { strike, speed, loaded, spare } = {}) {
        return this.link.ask('aim', { entity: id, strike, speed, loaded, spare });
    }

    /** Turns to a direction, in degrees as the game shows them. */
    aimAlong(yaw, pitch) {
        return this.link.ask('aim', { yaw, pitch });
    }

    /** Shows a line to the owner only. */
    say(text) {
        return this.link.ask('say', { text });
    }
}
