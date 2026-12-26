import { check, section, sleep, until } from '../lib/checks.js';
import { ALT, KEY, bot, driver, home, press, release, status, type, walking } from '../lib/game.js';

export const about = 'The owner touches a key or the mouse, and the bot lets go at once';
export const tool = true;

export async function run() {
    section('the owner takes over');
    for (const [name, input, after] of [
        ['a key', () => press(KEY.W), () => release(KEY.W)],
        ['a click', () => driver('button', { button: 2, action: 1 }), () => driver('button', { button: 2, action: 0 })],
        ['the wheel', () => driver('scroll'), () => {}],
        // the first move after the cursor was grabbed may be the grab's own
        ['the mouse', async () => { await driver('move', { x: 500, y: 300 }); await driver('move', { x: 503, y: 300 }); }, () => {}],
    ]) {
        await home();
        await type('/bot walk to the gold');
        await until('walking', walking);
        await sleep(400);
        await input();
        const now = await status();
        // what is held now is only what the owner pressed
        const own = name === 'a key' ? now.down.join() === 'key.forward' : !now.down.some(key => ['key.forward', 'key.sprint'].includes(key));
        check(`${name} takes control at once and lets go of the bot's keys`, !now.bot && own, `held: ${now.down.join() || 'nothing'}`);
        await after();
    }
    const stood = (await status()).z;
    await sleep(1500);
    const still = await status();
    check('it stays stopped', !still.bot && Math.abs(still.z - stood) < 0.5);

    await type('/bot resume');
    await bot(true);
    const resumed = await bot(false, 25);
    check('/bot resume starts the walk again from there', Math.abs(resumed.z - 15.5) < 2.6, `z ${resumed.z.toFixed(2)}`);

    await home();
    await type('/bot walk to the gold');
    await until('walking', walking);
    await type('/bot stop');
    const stopped = await status();
    check('/bot stop stops it', !stopped.bot && stopped.down.length === 0);

    section('switching away and back while it walks');
    await home();
    await type('/bot walk to the gold');
    await until('walking', walking);
    for (const [key, mods] of [[KEY.LEFT_ALT, ALT], [KEY.TAB, ALT], [KEY.LEFT_WINDOWS, 0]]) await press(key, mods);
    await driver('focus_event', { focused: false });
    await driver('move', { x: 10, y: 10 });
    await driver('scroll');
    await sleep(700);
    const away = await status();
    check('Alt, Alt+Tab, the Windows key and losing focus do not stop it', away.bot && away.down.includes('key.forward') && !away.paused, `z ${away.z.toFixed(2)}`);
    for (const [key, mods] of [[KEY.TAB, ALT], [KEY.LEFT_ALT, 0], [KEY.LEFT_WINDOWS, 0]]) await release(key, mods);
    await driver('focus_event', { focused: true });
    await driver('move', { x: 480, y: 270 });
    check('coming back does not stop it', (await status()).bot);
    await driver('move', { x: 483, y: 270 });
    check('the next mouse movement does', !(await status()).bot);
}
