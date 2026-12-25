import { check, section, until } from '../lib/checks.js';
import { ask } from '../lib/agent.js';
import { bot, driver, home, status, type, walking } from '../lib/game.js';

export async function run() {
    section('walking, and what it looks like');
    await type('/bot walk to the gold');
    await until('walking', walking);
    await until('sprinting', async () => (await status()).down.includes('key.sprint'));
    await driver('screenshot', { name: '2-walking.png' });
    const there = await bot(false, 25);
    check('it walked to the gold block', Math.abs(there.z - 15.5) < 2.6 && there.z < 15, `z ${there.z.toFixed(2)}, gold at 15, ${there.fps} fps`);
    check('no key is held afterwards', there.down.length === 0, there.down.join());

    section('a pit in the way');
    await home();
    ask('walk to the lapis');
    await bot(true);
    const pit = await bot(false, 25);
    check('it stops at the edge', pit.x > -6.4 && pit.x < -2 && pit.y > -60.1, `x ${pit.x.toFixed(2)}, pit from -6`);
}
