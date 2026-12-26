import { check, section, until } from '../lib/checks.js';
import { ask } from '../lib/agent.js';
import { bot, driver, home, status, type, walking } from '../lib/game.js';
import { relay } from '../lib/relay.js';

export const about = 'The bot walks to a block it sees, and around a pit in the way';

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
    const from = relay.from_mod.length;
    const beyond = await bot(false, 25);
    const lowest = Math.min(...relay.from_mod.slice(from).filter(({ message }) => message.event === 'state').map(({ message }) => message.y));
    check('it goes round it', Math.hypot(beyond.x + 17.5, beyond.z - 0.5) < 2.6 && lowest > -60.1, `x ${beyond.x.toFixed(2)}, lapis at -18, lowest y ${lowest.toFixed(2)}`);
}
