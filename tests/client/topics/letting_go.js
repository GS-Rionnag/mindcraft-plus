// That nothing the bot held goes on in the owner's hands, also where the game does not take a release at once.

import { check, section, sleep, until } from '../lib/checks.js';
import { bot, driver, home, status, type } from '../lib/game.js';
import { command } from '../lib/agent.js';

export const about = 'Nothing the bot held goes on in the owner\'s hands after they take over';
export const tool = true;

export const scene = ['setblock 0 -60 3 oak_log'];
export const rules = [
    { match: 'chop the log', respond: command('collectBlocks', { type: 'wood', num: 1 }) },
    { match: 'run to the redstone', respond: command('goTo', { target: { block_type: 'redstone_block' } }) },
];

const holding = (key) => until(key, async () => (await status()).down.includes(key), 20);
const moveMouse = async () => {
    await driver('move', { x: 500, y: 300 });
    await driver('move', { x: 503, y: 300 });
};
/** What is down at any time in the next second. */
async function downFor(ms = 1000) {
    const down = new Set();
    for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) (await status()).down.forEach(key => down.add(key));
    return [...down].join();
}

export async function run() {
    section('taking over in mid-dig, with everything set to toggle');
    await driver('toggles', { on: true });
    try {
        await type('/bot chop the log');
        await holding('key.attack');
        await sleep(300);
        await moveMouse();
        await bot(false, 2);
        check('nothing stays down', await downFor() === '');

        section('/bot stop while it runs, with everything set to toggle');
        await home();
        await type('/bot run to the redstone');
        await holding('key.sprint');
        await type('/bot stop');
        await bot(false, 2);
        await sleep(200);
        const down = await downFor();
        check('sprint does not come back when chat closes', down === '', down);
    } finally {
        await driver('toggles', { on: false });
    }

    section('taking over while the game loads resource packs');
    await home();
    await type('/bot chop the log');
    await holding('key.attack');
    await driver('reload');
    await until('the game to load', async () => (await status()).overlay, 5);
    await moveMouse();
    const loading = await status();
    check('the owner has control at once', !loading.bot && loading.overlay, `held while it loads: ${loading.down.join() || 'nothing'}`);
    await until('the game to be done', async () => !(await status()).overlay, 30);
    await sleep(200);
    const after = await downFor();
    check('the button is let go when it is done', after === '', after);
}
