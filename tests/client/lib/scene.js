// The place every topic starts in: gold on open ground, diamonds behind a wall, an emerald behind glass, lapis across a
// pit and redstone further on, with nothing in between. The player stands at 0 -60 0 and looks south, to the gold.

import { sleep, until } from './checks.js';
import { walkTo, command } from './agent.js';
import { KEY, bot, focus, home, server, status, tap } from './game.js';

const SCENE = [
    // all of a flat world again within 40 blocks, whatever the topic before did to it
    'fill -40 -60 -40 39 -56 39 air', 'fill -40 -55 -40 39 -51 39 air', 'fill -40 -50 -40 39 -46 39 air',
    'fill -40 -61 -40 39 -61 39 grass_block', 'fill -40 -63 -40 39 -62 39 dirt', 'fill -40 -64 -40 39 -64 39 bedrock',
    'kill @e[type=!player]', 'clear @a', 'effect clear @a', 'gamemode survival @a', 'time set noon',
    'setblock 6 -60 26 redstone_block', 'setblock 0 -60 15 gold_block', 'fill -6 -60 -8 6 -54 -8 stone_bricks', 'setblock 0 -60 -11 diamond_ore',
    'setblock 12 -60 0 emerald_block', 'fill 10 -60 -4 10 -57 4 glass', 'fill -10 -63 -8 -7 -61 8 air', 'setblock -18 -60 0 lapis_block',
];

/** What can be asked of the bot in every topic. */
export const SCENE_RULES = [
    { match: 'Write your orders', respond: 'none' }, // for creatures, beside the first job
    { match: 'say hello', respond: 'Hello owner, only you can read this.' },
    { match: 'walk to the gold', respond: 'On my way. ' + walkTo('gold_block') },
    { match: 'walk to the lapis', respond: walkTo('lapis_block') },
    { match: 'look at the emerald', respond: command('lookAt', { target: { block_type: 'emerald_block' } }) },
    { match: 'look at the wall', respond: command('lookAt', { target: { block_type: 'stone_bricks' } }) },
    { match: 'find diamonds', respond: command('lookAt', { target: { block_type: 'diamond_ore' } }) },
    { match: 'Action output|done again', respond: 'That is done.' },
];

/** Puts the world, the player and the controls back, and adds what the topic wants there. */
export async function resetScene(extra = []) {
    await focus();
    if ((await status()).bot) {
        await tap(KEY.W);
        await bot(false);
    }
    await server('tp @a 0.5 -60 0.5 0 0'); // before the ground under the player changes
    for (const line of [...SCENE, ...extra]) await server(line);
    await home();
    await until('the player to stand', async () => { const now = await status(); return Math.abs(now.y + 60) < 0.01; });
    await sleep(700);
}
