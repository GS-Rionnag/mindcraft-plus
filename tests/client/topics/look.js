import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { check, section } from '../lib/checks.js';
import { ask } from '../lib/agent.js';
import { bot, home, server, status, type } from '../lib/game.js';
import { game } from '../lib/places.js';
import { relay } from '../lib/relay.js';

export const about = 'The bot turns to what it is asked to look at, and knows only what it can really see';

export const shows_ore = true; // through the hole at the end. Until then it looks itself

export async function run() {
    const from = relay.from_mod.length;
    section('turning');
    await type('/bot look at the emerald');
    await bot(true);
    await bot(false);
    const states = relay.from_mod.slice(from).filter(({ message }) => message.event === 'state' && message.bot);
    const yaws = states.map(({ message }) => message.yaw);
    const total = yaws.slice(1).reduce((sum, yaw, i) => sum + Math.abs(yaw - yaws[i]), 0);
    // over a fifth of a second, since a slow frame shows as one jump in a single tick
    const fastest = Math.max(...yaws.slice(4).map((yaw, i) => Math.abs(yaw - yaws[i]) * 5));
    check('it turned smoothly', fastest < 450 && total > 60, `${total.toFixed(0)} degrees, at most ${fastest.toFixed(0)} per second, ${(await status()).fps} fps`);
    writeFileSync(path.join(game, 'turn.json'), JSON.stringify(yaws));

    section('what it sees');
    await home();
    ask('look at the wall');
    await bot(true);
    await bot(false);
    ask('find diamonds');
    await bot(true);
    await bot(false);
    const sent = relay.from_mod.slice(from).map(entry => entry.text);
    const everything = sent.join('\n');
    check('the ore behind the wall is in nothing the mod sent', !everything.includes('diamond_ore'), `${sent.length} messages`);
    check('the wall and the emerald behind glass are', everything.includes('stone_bricks') && everything.includes('emerald_block'));
    await server('fill 0 -60 -8 0 -59 -8 air');
    await home();
    ask('find diamonds');
    await bot(true);
    await bot(false);
    check('with a hole in the wall the ore is seen', relay.from_mod.slice(from).some(entry => entry.text.includes('diamond_ore')));
}
