import { EASY } from './calm_planner.js';
import { GroundWay, learnInto } from './ground_way.js';

const SEES = 6; // blocks of its way that have to be known, which is what it walks in a second
const AHEAD = 50; // degrees between that way and the view up to which it lies ahead

const wrap = (degrees) => ((degrees + 180) % 360 + 360) % 360 - 180;

/**
 * Keeps the calm planner's map while the walker has the body, and says when the planner could go on from there. Given back wherever
 * the ground was dry, the body came to a halt again within a second in four of five places where the planner's way led over ground nobody
 * had seen: in hills that was eleven times a walk, a second each.
 */
export class Scout {
    /** @param {Blocks} blocks - what is known  @param {{x, y, z, radius}} goal - in the box's own numbers */
    constructor(blocks, goal, settings = EASY) {
        Object.assign(this, { blocks, settings, states: 0, way: new GroundWay(blocks, goal, settings) });
    }

    learn(types, cells, low) {
        learnInto(this.blocks, this.way, types, cells, low);
    }

    /** @param {{x, y, z, yaw}} state - the player's, in the box's own numbers  @returns {boolean} whether the planner knows how to go on */
    after(state) {
        const { way, settings } = this;
        if (way.job || this.states % settings.again === 0) way.plan(state, settings.most);
        this.states++;
        if (!way.floorUnder(state) || way.question(state, SEES)) return false;
        const to = way.next(state), far = Math.hypot(to.x - state.x, to.z - state.z);
        return far < 0.5 || Math.abs(wrap(Math.atan2(state.x - to.x, to.z - state.z) * 180 / Math.PI - state.yaw)) < AHEAD;
    }
}
