import { EventEmitter } from 'events';

// names of players come from the server, which can put anything in them: a line of its own, for instance
const plainName = (name) => name.replace(/\p{C}+/gu, ' ').slice(0, 40);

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
                this.state = event;
                this.emit('state', event);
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
     * Small and distant things can be missed, as a person would.
     */
    async view(range = 64) {
        const { blocks, entities } = await this.link.ask('view', { range });
        return { blocks, entities: entities.map(e => e.player === undefined ? e : { ...e, player: plainName(e.player) }) };
    }

    /**
     * Those of the blocks at [x, y, z] positions that are seen, air too: {x, y, z, name, bottom, top, liquid}. bottom and
     * top are the heights in the block between which it is solid, and are missing when a body can pass through it.
     */
    async blocksAt(positions) {
        return (await this.link.ask('blocks', { at: positions })).blocks;
    }

    /** {items: [{slot, name, count}], selected} */
    inventory() {
        return this.link.ask('inventory');
    }

    // ---- acting ----

    /** @param {string} driver - who plays now, which the owner sees on screen. */
    takeControl(driver = 'bot') {
        return this.link.ask('take', { driver });
    }

    /** Gives the owner control, with every key let go. */
    releaseControl() {
        return this.link.ask('release');
    }

    /** Holds exactly these keys until told otherwise: forward, back, left, right, jump, sneak, sprint. */
    hold(keys) {
        return this.link.ask('hold', { keys });
    }

    /** Turns to a point and stays on it. state.aimed tells when it is there. */
    aimAt({ x, y, z }) {
        return this.link.ask('aim', { x, y, z });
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
