// Orders for creatures, from the model to what the owner reads: it is asked once, beside its first job, and goes by what it wrote.

import { agent, ask, command } from '../lib/agent.js';
import { check, section, sleep, until } from '../lib/checks.js';
import { bot, driver, home, server, status, type, walking } from '../lib/game.js';
import { relay } from '../lib/relay.js';

export const about = 'The bot asks once what to do about monsters, and then does that while it goes on with its job';

export const rules = [
    { match: 'Write your orders', respond: 'zombie: ignore, leave never (I am only passing)' },
    { match: 'walk past the zombie|walk past it', respond: command('goTo', { target: { block_type: 'redstone_block' } }) },
];

const zombie = () => server('summon zombie 2.5 -60 12 {IsBaby:0b,PersistenceRequired:1b,equipment:{head:{id:"minecraft:leather_helmet",count:1}}}');
const asked = () => agent.child.text.split('Mock model matched /Write your orders/').length - 1;

export async function run() {
    section('orders for creatures');
    await server('difficulty normal');
    try {
        await zombie();
        relay.said.length = 0;
        await type('/bot walk past the zombie');
        await until('walking', walking);
        const line = await until('the line for the owner', () => relay.said.find(text => /zombie.*: ignore \(order\)/.test(text)), 10);
        check('the model wrote orders beside its job, and the owner reads what is done by them', !!line, line);
        await driver('screenshot', { name: 'orders.png' });
        await bot(false, 30);
        check('it arrived', (await status()).z > 22, `z ${(await status()).z.toFixed(1)}`);
        // or in a topic before this one, if it had a job there
        check('the model was asked once', asked() === 1, `${asked()} times`);

        section('other orders, while the bot has no job');
        await server('kill @e[type=zombie]');
        ask('!setOrders("zombie: kill, leave at 6")');
        await until('them to be read', () => relay.said.some(text => /as they were understood/.test(text)), 10);
        await home();
        await server('item replace entity @a hotbar.0 with iron_sword');
        await zombie();
        await sleep(300);
        relay.said.length = 0;
        await type('/bot walk past it');
        await until('the line for the owner', () => relay.said.find(text => /zombie.*: kill \(order\)/.test(text)), 10);
        await bot(false, 40);
        check('it killed it, and arrived', (await status()).z > 22 && !/passed/.test((await driver('console', { command: 'execute if entity @e[type=zombie]' })).text));
        check('the model was not asked again', asked() === 1);
    } finally {
        await server('difficulty peaceful');
    }
}
