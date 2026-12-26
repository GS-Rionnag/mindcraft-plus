// The scenes for digging on the way (works.js, and tests/unit/works_scenes.test.js, which asks what it would choose): where each
// ends, and what is in between. It begins at 0 0 0. x is counted from the middle of the scene, y from the feet. about: for the page
// with the running tests. `back`: it has seen all of it from both sides, and begins at the goal. fits: whether the jobs are the right choice.

export const F = -50; // the height of the feet. The flat world's own ground is lower

const fill = (x1, y1, z1, x2, y2, z2, block) => ({ x1, y1: F + y1, z1, x2, y2: F + y2, z2, block });
/** Ground two higher from z 14 on. At the sides, from so far out, one gets up by a step. */
const bank = (half) => [
    fill(-60, 0, 14, 60, 0, 40, 'dirt'), fill(-60, 1, 15, 60, 1, 40, 'grass_block'), fill(-half, 1, 14, half, 1, 14, 'grass_block'),
    fill(-60, 0, 14, -half - 1, 0, 14, 'grass_block'), fill(half + 1, 0, 14, 60, 0, 14, 'grass_block'),
];
/** Uneven, of stone, with a piece of dirt so far to the side. Nearer than 17, that is quicker with an iron pickaxe too, since the inside of the stone cannot be seen. */
const ridge = (aside) => Array.from({ length: 93 }, (_, i) => i - 46).flatMap(x => {
    // 4 high around the middle: over 3 it is quicker to cut a step on top and to go down behind
    const soft = x >= aside - 1 && x <= aside + 1, middle = Math.abs(x) <= 24, thick = soft ? 2 : middle ? 3 + (Math.abs(x) < 3 ? 0 : Math.abs(x % 2)) : 2 + Math.abs(x * 7 % 3), high = middle ? 4 : 3 + Math.abs(x * 5 % 2);
    return [fill(x, 0, 14, x, high - 1, 13 + thick, soft ? 'dirt' : 'stone'), ...(soft ? [fill(x, high - 1, 14, x, high - 1, 13 + thick, 'grass_block')] : [])];
});
const near = (x, from, to) => x >= from && x <= to;
export const SCENES = {
    bank: {
        about: 'A bank of earth is in the way: cutting one step into it is quicker than walking round',
        build: bank(30), goal: [0, 2, 24], hotbar: [], fits: (jobs) => jobs.length === 1 && jobs[0].kind === 'cut',
    },
    ridge_iron: {
        about: 'A ridge of stone is in the way, and the bot has a pickaxe: digging through is quicker than walking round',
        build: ridge(17), goal: [0, 0, 28], back: true, hotbar: ['iron_pickaxe'], fits: (jobs, x) => jobs.length === 1 && jobs[0].kind === 'open' && near(jobs[0].stand[0] - x, -4, 4),
    },
    ridge_hand: {
        about: 'A ridge is in the way, and the bot has no tool: it goes through where the ridge is of earth',
        build: ridge(12), goal: [0, 0, 28], back: true, hotbar: [], fits: (jobs, x) => jobs.length === 1 && jobs[0].kind === 'open' && near(jobs[0].stand[0] - x, 11, 13),
    },
    narrow_bank: {
        about: 'A small bank is in the way: walking round is quicker, so the bot should not dig',
        build: bank(6), goal: [0, 2, 24], hotbar: [], fits: (jobs) => !jobs.length,
    },
    thin_wall: {
        about: 'A straight wall of earth may be somebody\'s work: the bot should leave it alone and walk round',
        build: [fill(-12, 0, 14, 12, 2, 14, 'dirt')], goal: [0, 0, 24], hotbar: [], fits: (jobs) => !jobs.length,
    },
};
