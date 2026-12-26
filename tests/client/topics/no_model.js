import { check, section, until } from '../lib/checks.js';
import { restartWithoutModel } from '../lib/agent.js';
import { driver, home, status, type } from '../lib/game.js';
import { connectApp, first } from '../lib/outside.js';
import { relay } from '../lib/relay.js';

export const about = 'Without a language model the bot says so, and other agents can still play through it';
export const tool = true;

export const order = 100; // mindcraft has no model after this

export async function run() {
    section('without a model');
    const app = await connectApp();
    await app.call('status');
    relay.said.length = 0;
    await restartWithoutModel();
    await type('/bot say hello');
    const answer = await until('an answer', () => relay.said.find(text => text.includes('no brain')));
    check('/bot says that there is none', answer.includes('/bot cannot answer'), answer);
    await driver('screenshot', { name: '4-no-model.png' });
    await home();
    const alone = await app.to('gold_block');
    check('and the outside agent still plays, through the same connection of its app', alone.text.includes('DONE'), first(alone.text));
    await app.close();
    await until('its controls to go back when its app closes', async () => !(await status()).bot, 5);
    check('closing its app gives the controls back', true);
}
