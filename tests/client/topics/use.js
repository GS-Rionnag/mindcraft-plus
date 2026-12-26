// Clicking on creatures and blocks with a tool, and trading. Set USE_TIMES to do each scene that many times, and USE_SCENES
// to some of their names, as in USE_SCENES=shears,trade.

import process from 'node:process';
import { check, section, sleep, until } from '../lib/checks.js';
import { driver, focus, home, server, status } from '../lib/game.js';
import { connectApp, first } from '../lib/outside.js';
import { doing } from '../lib/wall.js';

export const about = 'The bot uses things on animals and blocks, and buys from a villager without a trade too many';

const times = Number(process.env.USE_TIMES ?? 1);
const only = process.env.USE_SCENES?.split(',');

let app = null;

const flat = (text) => text.replaceAll('\n', ' ').slice(0, 400);

/** Gives a task as an outside agent, and waits for its end. Unfocused, or the real mouse passing over the window stops it. */
async function task(name, params) {
    const started = app.call(name, params);
    await until('the task to start or end', async () => (await status()).bot, 5).catch(() => {});
    await driver('focus_event', { focused: false });
    let result = await started;
    while (result.text.includes('STILL RUNNING')) result = await app.call('wait');
    return { ...result, done: result.text.includes('is DONE') };
}

/** What the server says there is: {own, ground, ...}, each {name: count}. */
const items = () => driver('items');
const own = async (...names) => {
    const { own: has } = await items();
    return names.map(name => has[name] ?? 0).join();
};
const isBlock = async (at, block) => (await driver('console', { command: `execute if block ${at} ${block}` })).text.includes('passed');

/** The id of the only creature of a type in view. On a busy computer it takes a while until one that was just made is there. */
async function idOf(type) {
    let id = null, saw = '';
    await until(`a ${type} in view`, async () => {
        saw = (await app.call('view')).text;
        id = saw.match(new RegExp(`${type}, id (\\d+)`))?.[1];
        return id !== undefined;
    }, 10).catch(async (error) => {
        const { text } = await driver('console', { command: `data get entity @e[type=${type},limit=1] Pos` });
        throw new Error(`${error.message}. The server says: ${text}. The bot, looking ${Math.round((await status()).yaw)}, saw: ${flat(saw)}`);
    });
    return Number(id);
}

const recipe = (buy, count, sell, gets, more = '', uses = 0) => `{buy:{id:"${buy}",count:${count}},sell:{id:"${sell}",count:${gets}},maxUses:12,uses:${uses},rewardExp:0b,xp:0,priceMultiplier:0f${more}}`;
const OFFERS = [recipe('wheat', 20, 'emerald', 1), recipe('emerald', 1, 'bread', 6), recipe('emerald', 2, 'cake', 1, ',buyB:{id:"bread",count:3}'), recipe('emerald', 1, 'apple', 4, '', 12)];
const MANY = [...OFFERS, ...['cookie', 'melon_slice', 'pumpkin_pie', 'golden_carrot', 'clock', 'compass'].map(name => recipe('emerald', 1, name, 2))];
// slower than others, which are behind the bot before it has looked
const villager = (offers) => `summon villager 1.5 -60 6.5 {VillagerData:{profession:"farmer",level:3,type:"plains"},Xp:80,attributes:[{id:"minecraft:movement_speed",base:0.2}],Offers:{Recipes:[${offers.join()}]}}`;

const uses = (tool_name, target, right) => async () => {
    const { done, text } = await task('useOn', { tool_name, target });
    await sleep(300);
    return done && await right(text) ? null : `${await own(tool_name)} ${tool_name} left: ${flat(text)}`;
};

const trades = (index, num, right) => async () => {
    const { done, text } = await task('tradeWithVillager', { villager: { entity_id: await idOf('villager') }, index, num });
    return right(done, text, (await items()).own) ? null : `${JSON.stringify((await items()).own)}: ${flat(text)}`;
};

/** What each builds, and what it does: null when it went well, else what went wrong. */
const SCENES = {
    shears: [['summon sheep 2.5 -60 8.5 {Color:0b}', 'give @a stick 1', 'give @a shears 1'], uses('shears', { entity_type: 'sheep' }, async () => ((await items()).ground.white_wool ?? 0) + Number(await own('white_wool')) > 0)],
    'milk a cow': [['summon cow -2.5 -60 7.5', 'give @a bucket 2'], uses('bucket', { entity_type: 'cow' }, async () => await own('bucket', 'milk_bucket') === '1,1')],
    'fill a bucket': [['fill 2 -61 6 3 -61 7 water', 'give @a bucket 1'], uses('bucket', { block_type: 'water' }, async () => await own('bucket', 'water_bucket') === '0,1')],
    'bone meal': [['setblock 1 -61 5 farmland[moisture=7]', 'setblock 1 -60 5 wheat', 'give @a bone_meal 5'],
        uses('bone_meal', { block_type: 'wheat' }, async () => await own('bone_meal') === '4' && !await isBlock('1 -60 5', 'wheat[age=0]'))],
    // with water near, or the game may dry it to dirt again before the test looks
    hoe: [['setblock 1 -61 6 dirt', 'setblock 1 -61 9 water', 'give @a iron_hoe 1'], uses('iron_hoe', { block_type: 'dirt' }, () => isBlock('1 -61 6', 'farmland'))],
    'the bare hand on a lever': [['setblock 0 -60 6 stone', 'setblock 0 -60 5 lever[face=wall,facing=north]', 'give @a stone 5'], uses('hand', { block_type: 'lever' }, () => isBlock('0 -60 5', 'lever[powered=true]'))],
    'show trades': [[villager(OFFERS)], async () => {
        const { done, text } = await task('showVillagerTrades', { villager: { entity_id: await idOf('villager') } });
        return done && text.includes('2. 6 bread for 1 emerald') && text.includes('3. 1 cake for 2 emerald and 3 bread') && /4 apple for 1 emerald \(sold out/.test(text) ? null : flat(text);
    }],
    trade: [[villager(OFFERS), 'give @a stone 64', 'give @a emerald 10'], trades(2, 4, (done, text, has) => done && has.emerald === 6 && has.bread === 24 && has.stone === 64)],
    'trade for two things': [[villager(OFFERS), 'give @a bread 5', 'give @a emerald 5'], trades(3, 1, (done, text, has) => done && has.emerald === 3 && has.bread === 2 && has.cake === 1)],
    // lying in a bed, where a click would throw the pearl
    'a villager asleep': [['setblock 1 -60 6 red_bed[part=foot,facing=south]', 'setblock 1 -60 7 red_bed[part=head,facing=south]',
        'summon villager 1.5 -59.4 7.5 {NoAI:1b,VillagerData:{profession:"farmer",level:3,type:"plains"},Xp:80,sleeping_pos:[I;1,-60,7]}', 'give @a ender_pearl 3'], async () => {
        const { done, text } = await task('showVillagerTrades', { villager: { entity_id: await idOf('villager') } });
        return !done && text.includes('asleep in bed') && await own('ender_pearl') === '3' ? null : `${await own('ender_pearl')} pearls: ${flat(text)}`;
    }],
    // the list has to be moved for it
    'trade far down the list': [[villager(MANY), 'give @a emerald 5'], trades(9, 2, (done, text, has) => done && has.emerald === 3 && has.clock === 4)],
    'trade without enough': [[villager(OFFERS), 'give @a wheat 50'], trades(1, 5, (done, text, has) => !done && text.includes('not enough') && has.emerald === 2 && has.wheat === 10)],
    'the owner stops it trading': [[villager(OFFERS), 'give @a emerald 20'], async () => {
        const villager_id = await idOf('villager');
        const running = app.call('tradeWithVillager', { villager: { entity_id: villager_id }, index: 2, num: 10 });
        await until('the screen', async () => (await status()).screen === 'MerchantScreen', 20);
        await sleep(1500);
        await driver('focus_event', { focused: true });
        await driver('button', { button: 0, action: 1 });
        await driver('button', { button: 0, action: 0 });
        const { text } = await running;
        await sleep(500);
        const now = await status();
        const { own: has, ground } = await items();
        await app.call('resume', { restart_task: false });
        const whole = (has.emerald ?? 0) * 6 + (has.bread ?? 0) === 120 && !ground.emerald && !ground.bread;
        return !now.bot && !now.down.length && now.screen === null && whole && text.includes('owner took the controls') ? null
            : `bot ${now.bot}, held ${now.down}, screen ${now.screen}, ${JSON.stringify({ has, ground })}, ${first(text)}`;
    }],
};

async function build(commands) {
    await focus();
    await app.call('stop');
    await app.call('resume', { restart_task: false });
    await server('tp @a 0.5 -60 0.5 0 0');
    for (const line of ['fill -20 -60 -20 20 -48 20 air', 'fill -20 -61 -20 20 -61 20 grass_block', 'fill -20 -63 -20 20 -62 20 dirt',
        'kill @e[type=!player]', 'clear @a', ...commands]) await server(line);
    await home();
    await sleep(1300); // who was killed for this is still to be seen for a second
}

export async function run() {
    section('using things on creatures and blocks, and trading');
    app = await connectApp();
    for (const [name, [commands, play]] of Object.entries(SCENES)) {
        if (only && !only.includes(name)) continue;
        let good = 0, touched = 0;
        const took = [];
        for (let i = 0; i < times; i++) {
            await build(commands);
            doing(`${name}, time ${i + 1} of ${times}`);
            const from = Date.now();
            const wrong = await play().catch(error => error.message);
            // the real mouse or keyboard was used in the window, which says nothing about the bot
            if (wrong?.includes('owner took the controls') && !name.startsWith('the owner') && ++touched <= 5) {
                console.log(`      ${name}, time ${i + 1}: someone touched the window, once more`);
                i--;
                continue;
            }
            took.push(Math.round((Date.now() - from) / 1000));
            if (wrong === null) {
                good++;
                continue;
            }
            console.log(`      ${name}, time ${i + 1}: ${wrong}`);
            await driver('screenshot', { name: `use-${name.replaceAll(' ', '-')}-${i + 1}.png` });
        }
        check(`${name}, ${good} of ${times}`, good === times, `${took.join(', ')} s`);
    }
    await focus();
}
