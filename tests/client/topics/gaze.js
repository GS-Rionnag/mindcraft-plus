// Whether the view rests on what the bot looks at: how much yaw and pitch still change over five seconds.

import { check, section, sleep, until } from '../lib/checks.js';
import { driver, home, server, status } from '../lib/game.js';
import { connectApp } from '../lib/outside.js';
import { relay } from '../lib/relay.js';

export const about = 'When the bot looks at something, its view rests there and does not tremble';

export const scene = ['setblock 2 -59 5 emerald_block'];

const TICK = 50;

/** The states of the next five seconds, in numbers: ticks with movement, changes of direction, and how wide it went. */
async function watch(meanwhile = () => sleep(5000)) {
    const from = relay.from_mod.length;
    await meanwhile();
    const states = relay.from_mod.slice(from).map(({ message }) => message).filter(({ event }) => event === 'state');
    let moved = 0;
    let turns = 0;
    const range = {};
    for (const axis of ['yaw', 'pitch']) {
        const values = states.map(state => state[axis]);
        range[axis] = Math.max(...values) - Math.min(...values);
        let last = 0;
        values.slice(1).forEach((value, i) => {
            const step = Math.sign(value - values[i]);
            if (!step) return;
            if (last === -step) turns++;
            last = step;
        });
    }
    states.slice(1).forEach((state, i) => { if (state.yaw !== states[i].yaw || state.pitch !== states[i].pitch) moved++; });
    return { moved, turns, held: states.every(({ bot }) => bot),
        text: `the view moved in ${moved} of ${states.length} ticks, changed direction ${turns} times, over ${range.yaw.toFixed(2)} by ${range.pitch.toFixed(2)} degrees` };
}

export async function run() {
    const app = await connectApp();
    const look = async (target) => {
        await app.call('lookAt', { target });
        await driver('focus_event', { focused: false }); // the real mouse passing over the window would stop it
        await sleep(700);
    };
    section('looking at something');
    await look({ block_type: 'emerald_block' });
    const block = await watch();
    check('the view rests on a block', block.held && block.moved === 0, block.text);

    await server('summon cow 3.5 -60 7.5 {NoAI:1b,Silent:1b}');
    await sleep(500);
    await look({ entity_type: 'cow' });
    const cow = await watch();
    check('and on a cow that stands', cow.held && cow.moved === 0, cow.text);

    // it walks past, two blocks a second, and the aim follows where it was last seen, as a skill does
    const seen = () => relay.from_mod.findLast(({ message }) => message.event === 'seen' && message.entities?.some(({ type }) => type === 'cow'))
        ?.message.entities.find(({ type }) => type === 'cow');
    const walk = async () => {
        for (let i = 0; i < 5000 / TICK; i++) {
            await server('execute as @e[type=cow] at @s run tp @s ~-0.1 ~ ~');
            const at = seen();
            if (at) relay.sockets[0].send(JSON.stringify({ id: -7, op: 'aim', x: at.x, y: at.y + at.height * 0.8, z: at.z }));
            await sleep(TICK);
        }
    };
    await until('the cow in view', seen, 5);
    const walking = await watch(walk);
    check('it follows one that walks without going back and forth', walking.held && walking.turns <= 5, walking.text);
    const { yaw, x, z } = await status();
    const at = seen();
    const off = Math.abs(((Math.atan2(x - at.x, at.z - z) * 180 / Math.PI - yaw + 540) % 360) - 180);
    check('and is still on it', off < 6, `${off.toFixed(1)} degrees off`);
    await app.call('stop');
    await home();
}
