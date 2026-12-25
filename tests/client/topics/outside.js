import { check, section, sleep, until } from '../lib/checks.js';
import { AGENT, ask, askCommand, restartAgent } from '../lib/agent.js';
import { KEY, bot, driver, focus, home, status, tap, type, walking } from '../lib/game.js';
import { connectApp, first } from '../lib/outside.js';
import { relay } from '../lib/relay.js';

export const about = 'Another agent, such as Claude or Codex, plays through the bot, and the owner can take over';
export const tool = true;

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

    // the mod knows nothing of this one, so the agent has to give the controls back
    section('!stop on the web page, with the game in the background');
    const PLAYERS = { 'the outside agent': () => to('redstone_block'), 'the brain': () => { ask('walk to the gold'); } };
    const STOPS = { 'as a command': () => askCommand('stop'), 'as a message': () => { ask('!stop'); } };
    for (const [who, begin] of Object.entries(PLAYERS)) {
        for (const [how, stop] of Object.entries(STOPS)) {
            await focus();
            await home();
            await call('resume', { restart_task: false });
            const cut_off = begin();
            await until('walking', walking);
            await driver('focus_event', { focused: false });
            await sleep(800); // the game waits half a second before it pauses
            const before = await status();
            await stop();
            await cut_off;
            const now = await bot(false, 5);
            check(`${how} it stops ${who}, and the owner has the controls`, now.down.length === 0 && now.label === 'You have control | sight', now.label);
            const paused = await until('the game to pause', async () => (await status()).paused, 5).catch(() => false);
            check('and the game, which went on for the bot, pauses again', before.bot && !before.paused && paused);
            const refused = await to('gold_block');
            check('and an outside agent is refused', refused.error && refused.text.includes('told you to stop'), first(refused.text));
        }
    }
    await focus();
    await call('resume', { restart_task: false });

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
