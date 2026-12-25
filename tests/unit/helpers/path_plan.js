import { Planning } from '../../../src/body/path/plan.js';

/** The whole plan at once. */
export const planAll = (world, from, goal, options) => new Planning(world, from, goal, options).advance();
