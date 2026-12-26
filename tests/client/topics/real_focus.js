import { check, section, sleep, until } from '../lib/checks.js';
import { ask } from '../lib/agent.js';
import { bot, driver, home, status, walking } from '../lib/game.js';

export const about = 'The bot plays on while the real focus of this computer comes and goes';
export const tool = true;

export const manual = true; // it takes the focus of this computer for a moment, so it runs only when named
export const window = true;

export async function run() {
    section('with the real focus of this computer, and without it again');
    await driver('take_focus');
    const focused = await until('the real focus', async () => (await status()).really_focused, 5).catch(() => false);
    check('the window has the real focus', focused);
    await home();
    ask('walk to the gold');
    await until('walking', walking);
    await sleep(500);
    check('taking the focus does not stop it', (await status()).bot);
    await driver('minimize'); // the focus really goes to another window
    await until('the focus to be gone', async () => !(await status()).focused, 5);
    const left = await bot(false, 40);
    check('really losing it does not either', Math.abs(left.z - 15.5) < 2.6, `z ${left.z.toFixed(2)}`);
}
