import { check, section, until } from '../lib/checks.js';
import { AGENT, restartAgent } from '../lib/agent.js';
import { KEY, driver, home, status, tap, type, walking } from '../lib/game.js';
import { connectApp, first } from '../lib/outside.js';
import { relay } from '../lib/relay.js';

export async function run() {
    section('an outside agent plays');
    const { call, to, heard, tools } = await connectApp();
    console.log(`      tools: ${(await tools()).join(', ')}`);
    const view = await call('view');
    check('it is told what is in view', view.text.includes('gold_block') && !view.error);
    const walk = to('gold_block');
    const during = await until('walking', walking);
    await driver('screenshot', { name: '3-outside.png' });
    check('the label shows who plays', during.label === 'Test App has control | sight', during.label);
    const walked = await walk;
    const at_gold = await status();
    check('it walked to the gold and was told so', walked.text.includes('DONE') && Math.abs(at_gold.z - 15.5) < 2.6, `z ${at_gold.z.toFixed(2)}`);
    await call('stop');
    check('its stop gives the controls back', (await status()).label === 'You have control | sight');

    section('the owner takes over from it');
    await home();
    const cut = to('redstone_block');
    await until('walking', walking);
    await tap(KEY.W);
    const told = await cut;
    check('it is told that the owner stopped it', told.error && told.text.includes('owner took the controls'), first(told.text));
    const retry = await to('gold_block');
    check('trying again is refused', retry.error && !(await status()).bot, first(retry.text));
    await type('/bot resume');
    await until('walking', walking);
    let resumed = await call('wait');
    while (resumed.text.includes('STILL RUNNING')) resumed = await call('wait');
    check('/bot resume lets it finish', resumed.text.includes('DONE') && (await status()).z > 23, first(resumed.text));

    await type('/bot stop');
    await restartAgent();
    const after = await to('gold_block');
    check('a stop outlives a restart of the agent process', after.error && after.text.includes('owner told you to stop'), first(after.text));
    relay.said.length = 0;
    await type('/bot resume');
    await until('the answer', () => relay.said.some(text => text.includes('may act again')));
    const allowed = await to('gold_block');
    check('and /bot resume lifts it', !allowed.text.includes('told you to stop') && !allowed.error, first(allowed.text));

    section('it and the built-in brain');
    await home();
    const mine = to('redstone_block');
    await until('walking', walking);
    await type('/bot look at the emerald');
    const ended = await mine;
    check('/bot takes over from it, and it is told', ended.error && ended.text.includes(AGENT), first(ended.text));
    await until('the brain to be done', async () => !(await status()).bot);
    await type('/bot walk to the gold');
    const brain = await until('walking', walking);
    check('the label shows the brain', brain.label === `${AGENT} has control | sight`, brain.label);
    const refused = await to('redstone_block');
    check('it cannot take over from the brain', refused.error && refused.text.includes('REFUSED'), first(refused.text));
    await until('the brain to be done', async () => !(await status()).bot);

    section('what it is given');
    await home();
    await call('lookAt', { target: { block_type: 'stone_bricks' } });
    const from = relay.from_mod.length;
    const wall = await call('view');
    const hunt = await call('lookAt', { target: { block_type: 'diamond_ore' } });
    check('the ore behind the wall is not found', wall.text.includes('stone_bricks') && hunt.text.includes('FAILED'), first(hunt.text));
    check('nor is it in a result or in what the mod sent', !relay.from_mod.slice(from).some(({ text }) => text.includes('diamond_ore')) &&
        !heard.some(text => /diamond_ore: \d/.test(text)));
    await call('stop');
}
