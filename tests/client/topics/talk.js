import { check, section, sleep, until } from '../lib/checks.js';
import { agent } from '../lib/agent.js';
import { KEY, driver, press, status, tap, type, walking } from '../lib/game.js';

export const about = 'The owner talks to the bot in the game, and it answers';

export async function run() {
    section('/bot, with the window focused');
    await type('/bot say hello');
    await until('the reply', () => agent.child.text.includes('full response to owner'));
    await sleep(500);
    check('a reply does not take control', !(await status()).bot);
    await driver('screenshot', { name: '1-reply.png' });

    section('chat');
    await type('/bot walk to the gold');
    await until('walking', walking);
    await tap(KEY.T);
    await until('chat to open', async () => (await status()).screen === 'ChatScreen');
    await driver('type', { text: 'w' });
    await sleep(600);
    const chatting = await status();
    await sleep(600);
    const waited = await status();
    check('while chat is open it waits with no key held', chatting.bot && chatting.down.length === 0 && Math.abs(waited.z - chatting.z) < 0.1);
    await press(KEY.ESCAPE);
    check('it carries on when chat closes', !!await until('walking again', walking));
}
