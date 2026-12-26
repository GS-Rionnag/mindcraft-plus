import { estimate } from './estimate.js';
import { choiceOf, shuffled } from './orders.js';
import { weaponOf } from './skills/foes.js';

// The quick question about creatures: what a quick model is asked, how its answer is read, and when it may be asked. It tells only what was
// seen, says of the rest that it is not known, and gives no advice. meetings.js asks it and goes by the answer. Without a quick model nobody is asked.

export const RULES = `Decide what a Minecraft player does about creatures. The job goes on meanwhile. Weigh time, health, the owner's wish and what comes after. Choices are in random order. ~ means calculated, for normal difficulty and open, flat ground.
Decide at first sight, as a player in the middle of the game does: write the five lines at once, without weighing it up beforehand. Answer with exactly five lines and nothing else:
why: at most 10 words
do: one choice
else: if that is impossible
leave: health at which to get away, or never
covers: this one, or all of its kind`;

const WARM_UP = 'This is only to see whether you are there. Answer with the five lines, with "do: ignore".';
const LISTED = 6;
const NAMES = { kill: 'kill', away: 'away', ignore: 'ignore', round: 'round', hit: 'hit once in passing' };

const blocks = (number) => `${Math.round(number)} block${Math.round(number) === 1 ? '' : 's'}`;
/** One line of what another person or the game wrote, so that it cannot look like a part of the question. */
const quoted = (text) => JSON.stringify(String(text).replace(/\s+/g, ' ').slice(0, 200));

function seenText(entity) {
    const side = Math.abs(entity.aside) < 1 ? '' : `, ${Math.round(Math.abs(entity.aside))} ${entity.aside > 0 ? 'right' : 'left'} of ${entity.moving ? 'the way' : 'where you look'}`;
    const { is = {} } = entity;
    return [
        `1 ${entity.baby === undefined ? '' : entity.baby ? 'baby ' : ''}${entity.type.replaceAll('_', ' ')}, ${blocks(Math.abs(entity.ahead))} ${entity.ahead < 0 ? 'behind' : 'ahead'}${side}`,
        is.coming === undefined ? 'not known whether it comes nearer' : is.coming ? 'coming nearer' : 'not coming nearer',
        is.hissing && 'hissing', is.drawing && 'drawing its bow', is.hit && 'has hit you', entity.angry && 'angry',
        entity.holds ? `holds ${entity.holds.replaceAll('_', ' ')}` : 'empty hands',
        entity.wears?.length ? `wears ${entity.wears.join(' and ').replaceAll('_', ' ')}` : 'no armour',
        is.burning ? 'burning' : 'not burning',
    ].filter(Boolean).join(', ');
}

/**
 * The question, with the whole scene in it.
 * @param {Object} scene
 * @param {string} scene.job - what the player is at, or '' for nothing.
 * @param {number} [scene.to_go] - blocks.
 * @param {string[]} [scene.said] - what the owner wrote last, in their own words.
 * @param {string} [scene.reason] - a sentence of the main model.
 * @param {{health, food, wears, weapon, uses, uses_left, pace, sprinting, moving}} scene.you
 * @param {Object[]} scene.creatures - as estimate() takes them, with is: what an order can ask about them.
 * @param {boolean} [scene.unseen] - it was hit by one it did not see.
 * @param {boolean} [scene.room] - beside the way.
 * @param {string[]} [scene.earlier] - what came of choices before.
 * @param {string[]} scene.offered - the choices there are.
 * @param {function(): number} [random]
 * @returns {{text: string, costs: Object}} costs: what estimate() gave.
 */
export function question({ job, to_go, said = [], reason, you, creatures, unseen, room, earlier = [], offered }, random = Math.random) {
    const { health, food, wears = [], weapon, uses, uses_left, pace, moving, sprinting } = you;
    const costs = estimate(creatures, { weapon: weaponOf(weapon) ? weapon : undefined, uses_left, wears, moving, pace, to_go });
    const more = creatures.length - LISTED;
    const known = (text) => text ?? 'not known';
    const choice = (name) => {
        const { what, seconds, health: cost, after, gain } = costs[name];
        return `- ${NAMES[name]}${what && `, ${what}`}: ${known(seconds)}; ${known(cost)}; ${known(after)}; ${known(gain)}`;
    };
    const lines = [
        `JOB: ${job || 'none at the moment'}.${to_go === undefined ? '' : ` ${blocks(to_go)} to go.`}${said.length ? ` The owner said: ${said.map(quoted).join(', then ')}` : ''}`,
        reason && `WHY YOU DO IT AS YOU DO: ${quoted(reason)}`,
        `YOU: health ${Math.round(health)} of 20, hunger ${food} of 20, ${wears.length ? `wearing ${wears.join(', ').replaceAll('_', ' ')}` : 'no armour'}, ${weapon ? weapon.replaceAll('_', ' ') : 'no weapon'}${uses_left === undefined ? '' : ` (${uses_left} of ${uses} uses left)`}, ${moving ? sprinting ? 'sprinting' : 'walking' : 'standing'}.`,
        `SEEN: ${[...creatures.slice(0, LISTED).map(seenText), more > 0 && `${more} more`, unseen && 'something you did not see has hit you'].filter(Boolean).join('; ')}.${room === undefined ? '' : room ? ' Room beside the way.' : ' No room beside the way.'}`,
        `NOT KNOWN: ${creatures.length > 1 ? 'their health, their targets' : 'its health, its target'}, time of day${room === undefined ? ', the ground beside the way' : ''}.`,
        earlier.length && `EARLIER: ${earlier.join('. ')}.`,
        `CHOICES (time; health; afterwards; gain)\n${shuffled(offered, random).map(choice).join('\n')}`,
    ];
    return { text: lines.filter(Boolean).join('\n'), costs };
}

/**
 * Reads an answer by its keys, wherever they stand.
 * @returns {{do: string[], leave: number | null | undefined, why: string, all: boolean} | null} leave: null for never, undefined when no health was
 *   given. null when it does not name a choice there is.
 */
export function readAnswer(text, offered) {
    const said = {};
    for (const line of String(text ?? '').split('\n')) {
        const [, key, value] = line.match(/^[\s*_`>-]*(why|do|else|leave|covers)[\s*_`]*:[\s*_`]*(.*?)[\s*_`.]*$/i) ?? [];
        if (key) said[key.toLowerCase()] ??= value;
    }
    const choice = (words) => {
        const name = words && choiceOf(words.toLowerCase().split(/[,;(]/)[0].trim());
        return offered.includes(name) ? name : null;
    };
    const first = choice(said.do);
    if (!first) return null;
    const last = choice(said.else);
    const leave = /^(?:at |below |health )*(\d+)\b/i.exec(said.leave ?? '')?.[1];
    return {
        do: last && last !== first ? [first, last] : [first],
        leave: leave !== undefined && Number(leave) < 20 ? Number(leave) : /^never\b/i.test(said.leave ?? '') ? null : undefined,
        why: (said.why ?? '').replace(/^"|"$/g, '').slice(0, 120),
        all: /\ball\b/i.test(said.covers ?? ''),
    };
}

// ---- when ----

export const ANSWER_MS = 3000; // after which an answer is of no use
const FAILURES = 3; // in a row
const PAUSE_MS = 60_000;
const HOUR_MS = 3_600_000;
const COLD_MS = 5 * 60_000; // without a question, after which the first one is slow again

/** Asks the quick model, no more often than it may, and not for a while when it fails. */
export class Asker {
    /**
     * @param {function(string, string): Promise<string>} ask - by system prompt and question. An error with until says that asking again is of no
     *   use before then, or at all when that is null.
     * @param {Object} [options]
     * @param {number} [options.per_hour] - at most.
     * @param {function(string)} [options.tell] - tells the owner, once, why it cannot be asked.
     * @param {function()} [options.forget] - has the model forget what it was asked so far.
     */
    constructor(ask, { per_hour = 120, tell = () => {}, forget = () => {} } = {}) {
        this.send = ask;
        this.forget = forget;
        this.cold = true;
        this.per_hour = per_hour;
        this.tell = tell;
        this.asked_at = []; // the times of the last hour
        this.total = 0;
        this.failures = 0;
        this.paused_until = 0; // Infinity: until it is started anew
        this.told = new Set();
    }

    /** Whether one more question may be asked now. */
    get ready() {
        const now = Date.now();
        this.asked_at = this.asked_at.filter(at => now - at < HOUR_MS);
        if (now < this.paused_until) return false;
        if (this.asked_at.length < this.per_hour) return true;
        this._tellOnce(`The quick model was asked ${this.per_hour} times within an hour, which is the limit in the settings. Creatures are dealt with by the standing orders for now.`);
        return false;
    }

    /** @returns {{at: number, answer: string | null, seconds: number, failed: boolean}} filled in when the answer is there. */
    ask(text) {
        const asked = { at: Date.now(), answer: null, seconds: 0, failed: false };
        this.asked_at.push(asked.at);
        this.total++;
        this.cold = false;
        Promise.resolve().then(() => this.send(RULES, text)).then(answer => {
            asked.answer = String(answer ?? '');
            asked.seconds = (Date.now() - asked.at) / 1000;
        }).catch(err => {
            asked.failed = true;
            if (err.until === undefined) return;
            this.paused_until = err.until ?? Infinity;
            this._tellOnce(`${err.message} Creatures are dealt with by the standing orders.`);
        });
        return asked;
    }

    /** A question at the start wakes the model: the first answer takes much longer than the others. */
    warmUp() {
        if ((this.cold || Date.now() - (this.asked_at.at(-1) ?? -Infinity) > COLD_MS) && this.ready) this.ask(WARM_UP);
    }

    /** For when the owner switches the vision mode: no question of the one may be in what the model has heard in the other. */
    beginAnew() {
        this.forget();
        this.cold = true;
    }

    /** What came of the last question. One that nobody waited for any more counts for neither. */
    count(ok) {
        this.failures = ok ? 0 : this.failures + 1;
        if (this.failures < FAILURES) return;
        this.failures = 0;
        this.paused_until = Math.max(this.paused_until, Date.now() + PAUSE_MS);
    }

    _tellOnce(text) {
        if (this.told.has(text)) return;
        this.told.add(text);
        this.tell(text);
    }

    /** For the owner. */
    text() {
        const { asked_at: { length } } = this;
        const now = Date.now();
        return `${length} in the last hour, of at most ${this.per_hour}${this.paused_until === Infinity ? '. It cannot be asked' : now < this.paused_until ? `. Not asked for the next ${Math.ceil((this.paused_until - now) / 1000)} s` : ''}`;
    }
}
