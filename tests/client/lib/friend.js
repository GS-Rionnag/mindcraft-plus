// A second player in the test world, played by mineflayer. It comes in over loopback, with no account.

import mineflayer from 'mineflayer';
import { until } from './checks.js';
import { driver } from './game.js';
import { WORLD_PORT } from './places.js';

export const FRIEND = 'Friend';
const VERSION = '26.1'; // as mineflayer calls the protocol of 26.1.2
const LIMIT = 30; // seconds for a walk

/** Lets the friend in, or another of that name: {bot, position, go, stop, has, hurt, leave}. */
export async function friendJoins(name = FRIEND) {
    await driver('open', { port: WORLD_PORT });
    const bot = mineflayer.createBot({ host: '127.0.0.1', port: WORLD_PORT, username: name, version: VERSION, auth: 'offline' });
    let gone = null;
    bot.on('kicked', reason => { gone = JSON.stringify(reason); });
    bot.on('error', error => { gone = error.message; });
    let spawned = false;
    bot.once('spawn', () => { spawned = true; });
    await until('the friend to join', () => {
        if (gone) throw new Error(`The friend could not join: ${gone}`);
        return spawned;
    }, 30);
    await bot.waitForChunksToLoad();
    const friend = { bot, hurt: 0 };
    bot.on('entityHurt', entity => { if (entity === bot.entity) friend.hurt++; });
    friend.position = () => ({ x: bot.entity.position.x, y: bot.entity.position.y, z: bot.entity.position.z });
    friend.stop = () => bot.clearControlStates();
    /** Walks through points [x, z], which can end with 'jump' for a jump off there. With jumps it jumps all the way. */
    friend.go = async (points, { sprint = false, jumps = false, sneak = false } = {}) => {
        for (const [x, z, jump] of points) {
            const until_ms = Date.now() + LIMIT * 1000;
            for (;;) {
                const { position } = bot.entity;
                const [dx, dz] = [x - position.x, z - position.z];
                if (Math.hypot(dx, dz) < 0.35) break;
                if (Date.now() > until_ms) throw new Error(`the friend did not get to ${x} ${z}, but to ${position}`);
                await bot.look(Math.atan2(-dx, -dz), 0, true);
                bot.setControlState('forward', true);
                bot.setControlState('sprint', sprint);
                bot.setControlState('sneak', sneak);
                if (jumps) bot.setControlState('jump', true);
                await bot.waitForTicks(1);
            }
            if (jump) {
                bot.setControlState('jump', true);
                await bot.waitForTicks(2);
                bot.setControlState('jump', false);
            }
        }
        friend.stop();
    };
    friend.has = (name) => bot.inventory.items().filter(item => item.name === name).reduce((sum, item) => sum + item.count, 0);
    friend.leave = () => bot.quit();
    return friend;
}
