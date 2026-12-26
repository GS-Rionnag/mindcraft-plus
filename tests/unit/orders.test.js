import { test } from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { CHOICES, orderText, ordersHelp, parseOrders } from '../../src/body/orders.js';
import { TASKS, offeredBy } from '../../src/body/skills/index.js';
import { isCreature, useVersion } from '../../src/utils/mcdata.js';

useVersion('26.1');
const ALL = ['kill', 'away', 'ignore', 'hit', 'round'];
const read = (text, options) => parseOrders(text, { isKind: isCreature, ...options });
const one = (text, options) => {
    const { rows, problems } = read(text, options);
    assert.deepEqual(problems, [], text);
    assert.equal(rows.length, 1, text);
    return orderText(rows[0]);
};
const problem = (text, options) => read(text, options).problems.join(' ');

test('orders are read the way a model may write them', () => {
    for (const [text, meant] of [
        ['one zombie: kill, leave at 6', '1 zombie: kill, leave at 6'],
        ['- 2 or more zombies: away, leave at 10', 'at least 2 zombie: away, leave at 10'],
        ['1. Three zombies or husks within 8 blocks: get away, else fight, leave at 4.', '3 zombie or husk, up to 8 blocks away: away, else kill, leave at 4'],
        ['zombies and skeletons, health up to 8: run away, leave never', 'zombie or skeleton, health up to 8: away, leave never'],
        ['creeper, hissing: away, leave at 0 (it blows up: run)', 'creeper, hissing: away, leave at 0 (it blows up: run)'],
        ['If enemy, not coming nearer: leave it alone, leave at 5 "no time, really; none"', 'enemy, not coming nearer: ignore, leave at 5 (no time, really; none)'],
        ['baby zombie more than 10 blocks away: ignore, leave at 8 health', 'baby zombie, more than 10 blocks away: ignore, leave at 8'],
        ['skeleton drawing its bow: kill, leave at 7', 'skeleton, drawing its bow: kill, leave at 7'],
        ['skeleton, drawing its bow, staying here: kill, leave at 7', 'skeleton, drawing its bow, staying here: kill, leave at 7'],
        ['unseen attacker: kill, leave at 9 because it hits again', 'unseen attacker: kill, leave at 9 (it hits again)'],
        ['endermen, not on the way: ignore, leave: never', 'enderman, staying here: ignore, leave never'],
        ['anything else: ignore, never leave', 'enemy: ignore, leave never'],
        ['health below 8: away, leave at 8', 'enemy, health less than 8: away, leave at 8'],
        ['archers, no room: kill, leave at 5', 'archer, no room beside the way: kill, leave at 5'],
        ['wolves that hit you: kill, leave at 5', 'wolf, hit you: kill, leave at 5'],
        ['cave spider, hit you: kill, leave at 5', 'cave_spider, hit you: kill, leave at 5'],
        ['entity 12: ignore, leave never', 'entity 12: ignore, leave never'],
    ]) {
        assert.equal(one(text), meant);
    }
});

test('what was understood reads as the same order again', () => {
    for (const text of ['at least 2 zombie or baby husk, up to 6 blocks away, health more than 10, coming nearer, not burning, room beside the way, on the way: round, else hit, else kill, leave at 6 (time)', 'player Steve: away, leave never', 'named "Old Bob": ignore, leave never']) {
        assert.equal(one(text, { offered: ALL, ownerSaid: () => true }), text);
    }
});

test('an order that cannot be read is refused with the reason, and none is taken', () => {
    assert.match(problem('zombie: kill'), /does not say at which health/);
    assert.match(problem('zombie: hug, leave at 5'), /"hug" is nothing you can choose/);
    assert.match(problem('zombi: kill, leave at 5'), /"zombi" is no creature/);
    assert.match(problem('kill all zombies'), /no colon/);
    assert.match(problem('zombie, health 8: kill, leave at 5'), /needs a word such as/);
    assert.match(problem('zombie: kill, leave at 25'), /0 to 19/);
    assert.match(problem('zombie: round, else kill, leave at 5'), /"round" cannot be done yet/);
    assert.match(problem('zombie: round, else hit, leave at 5', { offered: ALL }), /last choice/);
    assert.match(problem('arrow: kill, leave at 5'), /no creature/);
    assert.equal(read('zombie: kill, leave at 5\nhusk: hug').problems.length, 1);
    assert.deepEqual(read('none'), { rows: [], problems: [] });
});

test('a whole sentence with a colon after it is refused at once, and does not keep the bot busy for minutes', () => {
    const words = 'because my armour is thin I would rather fight single undead but stay clear of bigger groups that come near the oak trees here tonight please'.split(' ');
    const began = process.hrtime.bigint();
    for (const n of [12, 18, words.length]) assert.match(problem(`${words.slice(0, n).join(' ')}: kill, leave at 6`), /is no creature|too long/);
    assert.match(problem(`${'zombie '.repeat(5000)}: kill, leave at 6`), /too long for one condition/);
    assert.ok(process.hrtime.bigint() - began < 1_000_000_000n);
});

test('players, pets, villagers and named creatures need a word of the owner', () => {
    for (const [who, word] of [['player Steve', 'Steve'], ['pets', 'pet'], ['villagers', 'villager'], ['named Bob', 'Bob'], ['wandering trader', 'wandering trader']]) {
        for (const what of ['kill', 'kill, else away', 'hit, else ignore']) {
            const text = `${who}: ${what}, leave at 5`;
            assert.match(problem(text, { offered: ALL }), new RegExp(`owner's own word.*Ask the owner, who can write "attack (the )?${word}"`), text);
            assert.equal(problem(text, { offered: ALL, ownerSaid: said => said === word }), '', text);
        }
        for (const what of ['away', 'ignore']) assert.equal(problem(`${who}: ${what}, leave at 5`), '', 'that hurts nobody');
    }
    assert.match(problem('any player: kill, leave at 5', { ownerSaid: () => true }), /one by one/);
});

test('hit and round are offered once a task takes them', () => {
    assert.deepEqual(offeredBy({ goTo: {} }), ['kill', 'away', 'ignore']);
    assert.deepEqual(offeredBy({ goTo: { passes: ['hit'] }, x: { passes: ['round', 'hit'] } }), ALL);
});

test('the help for the model names every choice in another order each time, and recommends none', () => {
    const orders = new Set(Array.from({ length: 40 }, () => ordersHelp(ALL).match(/^- (kill|away|ignore|hit|round):/gm).join()));
    assert.ok(orders.size > 10, `${orders.size}`);
    const help = ordersHelp(offeredBy(TASKS));
    for (const name of offeredBy(TASKS)) assert.ok(help.includes(`- ${name}: ${CHOICES[name]}`));
    assert.doesNotMatch(help, /\b(should|better|best (choice|to)|recommend|usually|prefer|safest|wise)\b/i);
});
