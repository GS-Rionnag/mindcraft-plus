import { check, section, sleep, until } from '../lib/checks.js';
import { ask } from '../lib/agent.js';
import { bot, driver, home, status, walking, windowless } from '../lib/game.js';

export const about = 'The bot goes on with its work while the game is in the background or minimised';
export const tool = true;

export const order = 80; // it leaves the window minimized, and bringing it back could take the focus of this computer

export async function run() {
    section('in the background, asked from the web page');
    await driver('focus_event', { focused: false });
    await until('the game to pause for the owner', async () => (await status()).paused, 5);
    await home();
    ask('walk to the gold');
    const background = await until('walking', walking);
    // someone may have clicked the window, which only the minimized walk below rules out
    check('it starts from the pause menu, in a window told it has no focus', !background.paused && background.screen === null,
        background.really_focused ? 'but the window had the real focus' : 'and it had none');
    const arrived = await bot(false, 25);
    check('and walks there', Math.abs(arrived.z - 15.5) < 2.6, `z ${arrived.z.toFixed(2)}, ${arrived.fps} fps`);
    if (windowless) return console.log('      a minimized window was not tested: that needs a window, with CLIENT_TEST_WINDOW=1');
    await driver('minimize');
    await home();
    await sleep(500);
    ask('walk to the gold');
    await until('walking', walking);
    const minimized = await bot(false, 40);
    check('also while minimized', minimized.minimized && !minimized.focused && Math.abs(minimized.z - 15.5) < 2.6, `z ${minimized.z.toFixed(2)}, ${minimized.fps} fps`);
}
