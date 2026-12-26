import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { check, section, sleep, until } from '../lib/checks.js';
import { driver, server, status } from '../lib/game.js';
import { nod } from '../lib/nod.js';
import { connectApp } from '../lib/outside.js';
import { game } from '../lib/places.js';
import { relay } from '../lib/relay.js';
import { goThere } from './travel.js';

export const about = 'The bot moves its head only when a person would, and does not nod around a walk';

// The head moves only for a reason a person would have. While it walks the eyes rest near the horizon: they go down for ground it has not
// seen, as where it first stands, and up again right after. Where it looks at a thing it stays.

export const order = 59;

const G = -60;
const MOST = 4; // degrees it may go one way and back
const X = 0, Z = 300; // open flat ground nobody has seen

export async function run() {
    section('the head stays still');
    const app = await connectApp();
    await server(`tp @a ${X + 0.5} ${G} ${Z + 0.5} 0 0`);
    await sleep(1500);
    await server(`setblock ${X + 3} ${G + 9} ${Z + 30} gold_block`);
    await server(`setblock ${X + 3} ${G - 1} ${Z + 22} lapis_block`);
    await until('the player to stand', async () => Math.abs((await status()).y - G) < 0.01);
    const from = relay.from_mod.length;
    const states = (since = from) => relay.from_mod.slice(since).filter(({ message }) => message.event === 'state' && message.bot).map(({ message }) => message);
    const said = (list) => `${nod(list.map(s => s.pitch)).toFixed(1)} back and forth, from ${list[0].pitch.toFixed(0)} to ${list.at(-1).pitch.toFixed(0)}, between ${Math.min(...list.map(s => s.pitch)).toFixed(0)} and ${Math.max(...list.map(s => s.pitch)).toFixed(0)}`;
    const still = (what, list) => check(what, list.length > 10 && nod(list.map(s => s.pitch)) <= MOST, said(list));

    let walked = from;
    for (const [x, z] of [[0, 8], [6, 14], [-4, 18], [0, 20]]) {
        if (x === 6) walked = relay.from_mod.length;
        const { answer } = await goThere(app, { block_loc: [X + x, G, Z + z] });
        if (!answer.text.includes('DONE')) check('it got there', false, answer.text.slice(0, 300));
    }
    check('the first look at the ground it stands on takes a moment only', states().filter(s => s.pitch > 20).length <= 45, said(states()));
    still('it does not nod over the walks after that', states(walked));

    for (const [what, target, to] of [
        ['high', [X + 3, G + 9, Z + 30], [0, 28]], ['at its feet', [X, G - 1, Z + 29], [4, 38]], ['high again', [X + 3, G + 9, Z + 30], [-3, 22]],
    ]) {
        const before = relay.from_mod.length;
        await app.call('lookAt', { target: { block_loc: target } });
        const looked = states(before);
        check(`a look at something ${what} goes straight there`, nod(looked.map(s => s.pitch)) <= MOST && nod(looked.map(s => s.yaw)) <= MOST, said(looked));
        const after = relay.from_mod.length;
        await goThere(app, { block_loc: [X + to[0], G, Z + to[1]] });
        still(`nor in a walk right after a look at something ${what}`, states(after));
    }
    const before = relay.from_mod.length;
    await app.call('goTo', { target: { block_type: 'lapis_block' }, closeness: 2 });
    still('nor when it goes to a kind of block', states(before));
    await driver('screenshot', { name: 'head.png' });
    writeFileSync(path.join(game, 'head.json'), JSON.stringify({ states: states() }));
    await app.call('stop');
}
