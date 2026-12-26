import { check, section, sleep, until } from '../lib/checks.js';
import { ask, connections } from '../lib/agent.js';
import { status, walking } from '../lib/game.js';
import { relay } from '../lib/relay.js';

export const about = 'When the connection to the bot breaks, it lets go of every key, and comes back by itself';
export const tool = true;

export async function run() {
    section('losing the connection');
    const before = connections();
    ask('walk to the gold');
    await until('walking', walking);
    relay.sockets.forEach(socket => socket.terminate());
    await sleep(150);
    const cut = await status();
    check('it lets go and gives control back', !cut.bot && cut.down.length === 0);
    await until('the mod to connect again', () => connections() > before);
    check('and connects again by itself', true);
}
