import { check, section, sleep, until } from '../lib/checks.js';
import { KEY, bot, driver, server, status, tap, type } from '../lib/game.js';
import { connectApp, first } from '../lib/outside.js';
import { relay } from '../lib/relay.js';

export const about = 'The bot does not drown in open water when it has nothing to do, and the owner can take over';

// The player is not left to drown in open water when nobody has anything left to do, and the owner gets the controls at
// once all the same.

export const order = 61;

const AT = [0, -600]; // the middle of the water, three deep, with no land near enough to swim to
const LABEL = 'Keeping you afloat | sight';

const states = (from) => relay.from_mod.slice(from).map(({ message }) => message).filter(({ event }) => event === 'state');

export async function run() {
    const { call } = await connectApp();
    const [x, z] = AT;
    await server('gamerule max_block_modifications 200000');
    await server(`tp @a ${x + 0.5} -40 ${z + 0.5} 0 0`);
    await server('effect give @a slow_falling 6 0 true');
    await sleep(2000);
    let tries = 0;
    await until('the player to be in the water', async () => {
        // on a busy PC the server may not have loaded the place yet, and refuses
        if (tries++ % 20 === 0) await server(`fill ${x - 48} -63 ${z - 48} ${x + 48} -61 ${z + 48} water`);
        return (await status()).y < -60.5;
    }, 20);

    const stops = {
        'a key': () => tap(KEY.W),
        'the mouse': async () => { await driver('move', { x: 500, y: 300 }); await driver('move', { x: 503, y: 300 }); },
        '/bot stop': () => type('/bot stop'),
    };
    for (const [how, stop] of Object.entries(stops)) {
        section(`afloat in open water, until the owner stops it with ${how}`);
        let answer = await call('goTo', { target: { block_loc: [x, -61, z + 6] }, closeness: 1 });
        while (answer.text.includes('STILL RUNNING')) answer = await call('wait');
        check('it says that it is afloat', answer.text.includes('afloat in deep water'), answer.text.split('\n').slice(1).join(' ').slice(0, 200) || first(answer.text));
        await call('stop');
        await sleep(300);
        const from = relay.from_mod.length;
        const shown = await status();
        if (how === 'a key') await driver('screenshot', { name: 'afloat.png' });
        await sleep(how === 'a key' ? 25000 : 3000); // longer than a breath
        const seen = states(from);
        const air = Math.min(...seen.map(state => state.air)), health = Math.min(...seen.map(state => state.health));
        const turned = Math.max(...seen.map(state => Math.abs(state.yaw - seen[0].yaw) + Math.abs(state.pitch - seen[0].pitch)));
        const { down } = await status();
        check('the label says why', shown.label === LABEL, shown.label);
        check('it is alive and has its air', air > 200 && health === 20, `least air ${air}, health ${health}`);
        check('it holds jump only and does not turn', down.every(key => key === 'key.jump') && turned < 1, `${down.join()}, turned ${turned.toFixed(1)}`);
        await stop();
        const now = await bot(false, 2);
        await sleep(200);
        check('the owner has the controls at once', now.label === 'You have control | sight' && !(await status()).down.includes('key.jump'), now.label);
        await type('/bot resume');
        await sleep(300);
    }

    section('afloat whenever it lets go, up or down in the water');
    const labels = [];
    for (let i = 0; i < 10; i++) {
        await call('lookAt', { target: { block_loc: [x, -61, z + 3] } });
        await sleep(i * 70);
        await call('stop');
        await sleep(300);
        labels.push((await status()).label);
    }
    check('it is kept afloat every time', labels.every(label => label === LABEL), `${labels.filter(label => label === LABEL).length} of ${labels.length}`);

    section('afloat, until it stands on something');
    let answer = await call('goTo', { target: { block_loc: [x, -61, z] }, closeness: 1 });
    while (answer.text.includes('STILL RUNNING')) answer = await call('wait');
    await call('stop');
    await sleep(500);
    const before = await status();
    await server(`tp @a ${x + 0.5} -60 ${z + 55.5}`);
    const after = await bot(false, 3);
    check('the owner has the controls', before.label === LABEL && after.label === 'You have control | sight', `${before.label}, then ${after.label}`);
}
