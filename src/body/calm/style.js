// What makes a walk somebody's own: habits that begin, last some seconds and fade, by chance. It only says what it would like to
// do. Whether that is allowed the planner finds out by playing it ahead (calm_planner.js), and a style knows nothing of danger.
//
// A style is a file with numbers in styles/. All its luck comes from one seed, so that a walk can be played again.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { random } from './luck.js';

const FOLDER = new URL('styles/', import.meta.url);
const MOODS = ['hurry', 'normal', 'playful', 'careful'];

export const styleNames = () => readdirSync(FOLDER).filter(name => name.endsWith('.json')).map(name => name.slice(0, -'.json'.length));

export function readStyle(name) {
    const file = new URL(`${name}.json`, FOLDER);
    if (!/^[\w-]+$/.test(name) || !existsSync(file)) throw new Error(`There is no style "${name}". There are ${styleNames().join(', ')}.`);
    return JSON.parse(readFileSync(file, 'utf8'));
}

/** From 0 to 1, slow at both ends, as a hand moves. */
const soft = (part) => part <= 0 ? 0 : part >= 1 ? 1 : part * part * part * (part * (6 * part - 15) + 10);

export class Style {
    /** @param {Object} style - from readStyle  @param {number} seed  @param {string} [mood] */
    constructor(style, seed, mood = 'normal') {
        this.style = style;
        this.chance = random(seed);
        this.mood = style.moods[MOODS.includes(mood) ? mood : 'normal'];
        this.used = new Map(); // when each habit ended last, in ticks
        this.now = null; // the habit under way: {name, jump, sides: [{degrees, from, turn}], ends}
        this.log = []; // [tick, name, sides, ticks, ticks it really went on, why it ended] of each that began
        this.free = this._rest() / 2; // the tick from which on one may begin
        this.up = this.chance() < 0.7; // whether it is in the mood. That comes and goes, and most walks begin with it
        this.turns = this._spell() * this.chance(); // the tick in which that changes
    }

    _between([low, high]) { return low + (high - low) * this.chance(); }
    _spell() { return this._between(this.style.spells[this.up ? 'on' : 'off']); }
    _rest() { return this._between(this.style.rest) * this.mood.rest; }

    /** The chance of a habit goes down when it was used, and comes back slowly, so that no rhythm shows. */
    _weight(name, t) {
        const { weight, tired, fresh } = this.style.habits[name], ended = this.used.get(name);
        return ended === undefined ? weight : weight * Math.min(1, tired + (1 - tired) * (t - ended) / fresh);
    }

    /** One begins here by chance, or not. @param {number} off - degrees that the view is off the way now */
    begin(t, off) {
        for (; t >= this.turns; this.turns += this._spell()) this.up = !this.up;
        if (this.now || !this.up || t < this.free) return;
        const names = Object.keys(this.style.habits), weights = names.map(name => this._weight(name, t)), all = weights.reduce((a, b) => a + b, 0);
        const most = names.reduce((sum, name) => sum + this.style.habits[name].weight, 0);
        // tired of all of them it waits a little
        if (this.chance() > all / most * this.mood.chance) {
            this.free = t + this._rest() / 2;
            return;
        }
        let at = this.chance() * all, i = 0;
        while (i < names.length - 1 && (at -= weights[i]) > 0) i++;
        const name = names[i], habit = this.style.habits[name], count = Math.round(this._between(habit.sides)), sides = [{ degrees: off, from: t, turn: 1 }];
        let way = this.chance() < 0.5 ? -1 : 1, from = t;
        for (let n = 0; n < count; n++, way = -way) {
            const turn = this._between(habit.turn);
            sides.push({ degrees: way * this._between(habit.degrees) * this.mood.degrees, from, turn });
            from += turn + this._between(habit.hold);
        }
        const turn = this._between(habit.turn); // and back to the way
        sides.push({ degrees: 0, from, turn });
        this.now = { name, jump: habit.jump, sides, ends: from + turn };
        this.log.push([t, name, count, Math.round(this.now.ends - t)]);
    }

    /** Degrees to the right of the way that the habit under way has the view at. */
    at(t) {
        let degrees = this.now.sides[0].degrees;
        for (const side of this.now.sides.slice(1)) degrees += (side.degrees - degrees) * soft((t - side.from) / side.turn);
        return degrees;
    }

    /** It was not allowed from the start, so it was none. */
    cancel(t) {
        this.log.pop();
        this.now = null;
        this.free = t + 10;
    }

    /** It is over when its time is, and at once when it is not allowed any more. */
    end(t, why = 'done') {
        if (!this.now) return;
        this.log.at(-1).push(t - this.log.at(-1)[0], why);
        this.used.set(this.now.name, t);
        this.free = t + this._rest();
        this.now = null;
    }
}
