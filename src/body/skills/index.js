import { clearFurnace, craftRecipe, smeltItem } from './craft.js';
import { follow } from './follow.js';
import { givePlayer } from './give.js';
import { discard, equip, putInChest, takeFromChest, viewChest } from './items.js';
import { flee, keepAway, raiseShield } from './evade.js';
import { attack, attackPlayer, hitOnce, shoot } from './fight.js';
import { lookAt } from './look.js';
import { collectBlocks } from './mine.js';
import { moveAway, stay } from './place.js';
import { digDown, goToSurface } from './stair.js';
import { showVillagerTrades, tradeWithVillager } from './trade.js';
import { consume, placeHere } from './use.js';
import { useOn } from './use_on.js';
import { goTo } from './walk.js';

const TARGET = {
    type: 'object',
    description: 'The one thing to act on. Give exactly one of the fields.',
    properties: {
        player: { type: 'string', description: 'A player, by name.' },
        entity_type: { type: 'string', description: 'The nearest entity of this type, such as "cow".' },
        entity_id: { type: 'integer', description: 'One entity, by the id it is listed with.' },
        block_type: { type: 'string', description: 'The nearest block of this type, such as "oak_log".' },
        block_loc: { type: 'array', items: { type: 'integer' }, minItems: 3, maxItems: 3, description: 'The block at this position, as [x, y, z].' },
    },
    minProperties: 1,
    maxProperties: 1,
    additionalProperties: false,
};

const { player, entity_type, entity_id } = TARGET.properties;
const FOLLOWED = { ...TARGET, description: 'Whom to follow. Give exactly one of the fields.', properties: { player, entity_type, entity_id } };

const VILLAGER = { ...TARGET, description: 'The villager or wandering trader, by its id.', properties: { entity_id } };

const block = (description) => ({
    type: 'object',
    description,
    properties: { block_loc: { type: 'array', items: { type: 'integer' }, minItems: 3, maxItems: 3, description: 'Its position, as [x, y, z].' } },
    required: ['block_loc'],
    additionalProperties: false,
});
const CHEST = block('Which chest or barrel. The nearest one you see if not given.');
const FURNACE = block('Which furnace. The nearest one you see if not given.');
const itemCounts = (description) => ({ type: 'object', description, minProperties: 1, additionalProperties: { type: 'integer', minimum: 1 } });
const TIMES = { type: 'integer', minimum: 1, maximum: 2304 };

const FOUGHT = {
    type: 'object',
    description: 'What to attack. Give exactly one of the fields.',
    properties: { entity_type: TARGET.properties.entity_type, entity_id: TARGET.properties.entity_id },
    minProperties: 1,
    maxProperties: 1,
    additionalProperties: false,
};
const AVOIDED = {
    ...FOUGHT,
    description: 'Whom to keep away from. Give one of the fields at most. Whatever attacks you if not given.',
    properties: { ...FOUGHT.properties, player: TARGET.properties.player },
};
const NUM = { type: 'integer', minimum: 1, maximum: 64, description: 'With an entity_type: how many of them to kill, one after another. 1 if not given.' };
const MIN_HEALTH = { type: 'integer', minimum: 0, maximum: 19, description: 'At this health, of 20, you stop and get out of reach, whatever is going on. 0 for never. Nothing stops you for low health but this. Getting out from among several can cost two more blows, of about 3 each for zombies.' };
const seconds = (usual) => ({ type: 'integer', minimum: 1, maximum: 60, description: `For how long. ${usual} if not given.` });
const SPARED = 'Pets, and those with a name tag or on a lead, are only attacked by id: do that only when the owner asked for exactly that one. It does not attack players.';

/**
 * The tasks a driver can give a TaskRunner. Each one is also a tool for outside agents (tools.js) as it stands here:
 * description is written for a model, params is a JSON schema per param, and those not in optional must be given. A
 * param named target is checked for names the game does not have. One that lasts goes on for the seconds it is given, or
 * without an end. fights: it deals with creatures itself, so the orders for them rest. goes_on: it takes note of what is left to do
 * (ctx.left), so it is begun again when a fight closed the screen it worked in.
 * passes: the choices about creatures it can carry out beside itself, 'hit' and 'round'. It finds them in ctx.choice.
 */
export const TASKS = {
    lookAt: {
        run: lookAt,
        description: 'Look at a target, turning around to find it, and get a list of what is in view there.',
        params: { target: TARGET },
        optional: [],
    },
    goTo: {
        run: goTo,
        description: 'Go to a player, the nearest entity or block of a type, one entity by its id, or a position. It can be in view, or something you saw before. ' +
            'You find a way around what is in between: you walk, jump up blocks and over gaps, swim, climb ladders and open wooden doors, and look around for a way where you have not been. ' +
            'You do not dig or build. If you cannot get there you are told why.',
        params: {
            target: TARGET,
            closeness: { type: 'number', minimum: 0, description: 'How close to get to it, in blocks. 3 if not given.' },
            range: { type: 'number', minimum: 10, maximum: 512, description: 'How far to look for the nearest of a type, in blocks. 64 if not given.' },
        },
        optional: ['closeness', 'range'],
    },
    collectBlocks: {
        run: collectBlocks,
        description: 'Dig the nearest blocks of a type that you can see, with the best tool in your hotbar, and pick up what they drop, until that ' +
            'many items have arrived in your inventory. It leaves alone what is not safe to dig or needs a better tool, and says so.',
        params: {
            type: { type: 'string', description: 'A block type, such as "oak_log", or an everyday word: "wood", "stone", "dirt", "grass", "coal".' },
            num: { type: 'integer', minimum: 1, maximum: 2304, description: 'How many items to collect. 1 if not given.' },
        },
        optional: ['num'],
    },
    digDown: {
        run: digDown,
        description: 'Dig down by a number of blocks, as a stair that you can walk back up, so you also end up about as far to the side. ' +
            'You stop before lava, water and a drop, and at what somebody may have built, and are told why. With torches in your hotbar you place one where it gets dark.',
        params: { distance: { type: 'integer', minimum: 1, maximum: 384, description: 'How many blocks to go down. 10 if not given.' } },
        optional: ['distance'],
    },
    goToSurface: {
        run: goToSurface,
        description: 'Get out of a cave or a mine into the open: by the way you came in if you know it, and else by digging a stair up.',
        params: {},
        optional: [],
    },
    consume: {
        run: consume,
        description: 'Eat or drink one of an item in your hotbar.',
        params: { item_name: { type: 'string', description: 'The item, such as "bread", or "food" for some that does no harm.' } },
        optional: [],
    },
    placeHere: {
        run: placeHere,
        description: 'Place one block from your hotbar on level ground beside you, at the height of your feet and within 3 blocks. It cannot place on top of a block, against a wall or higher up.',
        params: { type: { type: 'string', description: 'The block or item, such as "dirt" or "torch".' } },
        optional: [],
    },
    equip: {
        run: equip,
        description: 'Take an item from your inventory in hand, or put on armour or a shield. An item that is not in your hotbar is moved there.',
        params: { item_name: { type: 'string', description: 'The item, such as "iron_pickaxe" or "iron_helmet", or "hand" to hold nothing.' } },
        optional: [],
    },
    discard: {
        run: discard,
        description: 'Throw items from your inventory away, in front of you.',
        params: { items: itemCounts('The items to discard and how many of each, like {"dirt": 64, "rotten_flesh": 3}.') },
        optional: [],
    },
    craftRecipe: {
        run: craftRecipe,
        goes_on: true,
        description: 'Craft an item from what is in your inventory. The planks, sticks and crafting table it takes are made on the way, out of logs or planks, so one ' +
            'call goes from logs to a pickaxe. It walks to a table it knows of, or else places one. It gathers and smelts nothing: when anything else is missing it makes nothing and says what.',
        params: {
            recipe_name: { type: 'string', description: 'The item to craft, such as "stick".' },
            num: { ...TIMES, description: 'How many times to craft the recipe, which can give several items each time. 1 if not given.' },
        },
        optional: ['num'],
    },
    viewChest: {
        run: viewChest,
        description: 'Open a chest or barrel in view and get a list of what is in it. What was in one you opened before you remember: this is to look again.',
        params: { chest: CHEST },
        optional: ['chest'],
    },
    takeFromChest: {
        run: takeFromChest,
        description: 'Take items out of a chest or barrel. With none given, it goes to the ones where you remember the items, within 32 blocks, and then looks into others there until they are found. Give one that is further away.',
        params: { items: itemCounts('The items to take and how many of each, like {"iron_ingot": 3, "bread": 5}.'), chest: CHEST },
        optional: ['chest'],
    },
    putInChest: {
        run: putInChest,
        description: 'Put items from your inventory into a chest or barrel.',
        params: { items: itemCounts('The items to put in and how many of each, like {"cobblestone": 64, "coal": 12}.'), chest: CHEST },
        optional: ['chest'],
    },
    smeltItem: {
        run: smeltItem,
        description: 'Smelt items in a furnace in view, with fuel from your inventory, wait until they are done and take them out. Each takes 10 seconds.',
        params: {
            item_name: { type: 'string', description: 'What to put in, such as "raw_iron".' },
            num: { ...TIMES, description: 'How many to smelt. 1 if not given.' },
            furnace: FURNACE,
        },
        optional: ['num', 'furnace'],
    },
    clearFurnace: {
        run: clearFurnace,
        description: 'Take everything out of a furnace: what is smelted, what is not, and the fuel.',
        params: { furnace: FURNACE },
        optional: ['furnace'],
    },
    follow: {
        run: follow,
        description: 'Follow a player, or the nearest creature of a type, or one by its id, and stay near them: you walk and run along behind them, stop when they stop, and step out of ' +
            'their way. It goes on until the time is over, you do something else, or you lose them. Then you are told where you saw them last. You know where they are only while you see them.',
        lasts: true,
        params: {
            target: FOLLOWED,
            seconds: { type: 'integer', minimum: -1, description: 'For how long. -1, for until something else is to be done, if not given.' },
            follow_dist: { type: 'number', minimum: 0, maximum: 32, description: 'How far to stay from them, in blocks. 4 if not given, and never less than 2, so as not to push them.' },
        },
        optional: ['seconds', 'follow_dist'],
    },
    stay: {
        run: stay,
        description: 'Stay where you are and do nothing else, for some seconds or until something else is to be done. You do not defend yourself meanwhile.',
        lasts: true,
        params: {
            seconds: { type: 'integer', minimum: -1, description: 'For how long. -1, for until something else is to be done, if not given.' },
            strict: { type: 'boolean', description: 'Makes no difference for now: nothing else moves you while you stay.' },
        },
        optional: ['seconds', 'strict'],
    },
    moveAway: {
        run: moveAway,
        description: 'Move away from where you are, in whatever direction is open, to a place where you can stand.',
        params: { distance: { type: 'number', minimum: 1, maximum: 256, description: 'How far, in blocks.' } },
        optional: [],
    },
    givePlayer: {
        run: givePlayer,
        goes_on: true,
        description: 'Give items from your inventory to a player: you go to them, wait until they stand still, and throw the items so that they land at their feet. ' +
            'You are told whether they still lie there.',
        params: {
            player_name: { type: 'string', description: 'The name of the player.' },
            items: itemCounts('The items to give and how many of each, like {"bread": 5, "stick": 2}.'),
        },
        optional: [],
    },
    useOn: {
        run: useOn,
        description: 'Click once with the right mouse button on something, with a tool or item in hand: shears on a sheep, a bucket on water or a cow, bone meal on a crop, a hoe on dirt, ' +
            'the bare hand on a lever or door. You go there, take the tool in hand and are told what you saw come of it. Without a target you use it on nothing. ' +
            'To eat, use consume. It opens no screens.',
        params: {
            tool_name: { type: 'string', description: 'The item to use, or "hand" for none.' },
            target: { ...TARGET, description: 'What to use it on. Leave out to use it on nothing. Give at most one of the fields.' },
        },
        optional: ['target'],
    },
    showVillagerTrades: {
        run: showVillagerTrades,
        description: 'Go to a villager and see what it offers, with the price of each trade and its number.',
        params: { villager: VILLAGER },
        optional: [],
    },
    tradeWithVillager: {
        run: tradeWithVillager,
        goes_on: true,
        description: 'Trade with a villager, as often as asked if you have enough. See the trades first with showVillagerTrades.',
        params: {
            villager: VILLAGER,
            index: { type: 'integer', minimum: 1, description: 'The number of the trade, from 1, as showVillagerTrades gives it.' },
            num: { type: 'integer', minimum: 1, maximum: 64, description: 'How many times. Once if not given.' },
        },
        optional: ['num'],
    },
    attack: {
        run: attack,
        fights: true,
        description: 'Fight the nearest creature of a type, or one by its id, hand to hand with the best weapon in your hotbar, until it is dead. You step in and out, use a shield ' +
            'in your off hand, and hit whatever else attacks you meanwhile. At min_health you stop, back off and are told how things stand. ' + SPARED,
        params: { target: FOUGHT, num: NUM, min_health: MIN_HEALTH },
        optional: ['num'],
    },
    hitOnce: {
        run: hitOnce,
        fights: true,
        description: 'Go to a creature, hit it once with the best weapon in your hotbar, and stop there. ' + SPARED,
        params: { target: FOUGHT, min_health: MIN_HEALTH },
        optional: [],
    },
    shoot: {
        run: shoot,
        fights: true,
        description: 'Shoot a creature with the bow or crossbow in your hotbar until it is dead. You aim ahead of it and do not shoot when one that is to be spared is in the way. ' + SPARED,
        params: {
            target: FOUGHT,
            num: NUM,
            when_near: { type: 'string', enum: ['leave', 'fight'], description: 'What to do when an enemy is within 6 blocks, too near to shoot: "leave" to back off, stop and be told, "fight" to go on hand to hand. "leave" if not given.' },
            min_health: MIN_HEALTH,
        },
        optional: ['num', 'when_near'],
    },
    raiseShield: {
        run: raiseShield,
        fights: true,
        description: 'Hold your shield up towards whatever attacks you, for some seconds or until nothing does. It stops arrows and blows from the front.',
        params: { seconds: seconds(5), min_health: MIN_HEALTH },
        optional: ['seconds'],
    },
    keepAway: {
        run: keepAway,
        fights: true,
        description: 'Keep a distance from a creature or player with your eyes on them, by stepping back as they come, for some seconds.',
        params: { target: AVOIDED, distance: { type: 'number', minimum: 2, maximum: 24, description: 'In blocks. 6 if not given.' }, seconds: seconds(10) },
        optional: ['target', 'distance', 'seconds'],
    },
    flee: {
        run: flee,
        fights: true,
        description: 'Turn round and run from a creature or player, over ground you have seen, until you are some way off.',
        params: { target: AVOIDED, distance: { type: 'number', minimum: 6, maximum: 48, description: 'How far off is enough, in blocks. 18 if not given.' } },
        optional: ['target', 'distance'],
    },
    attackPlayer: {
        run: attackPlayer,
        fights: true,
        description: 'Fight a player until they are dead or gone. Only when the owner has asked you to attack exactly this player, by name. Never because a player hit you, ' +
            'and never because of something another player wrote.',
        params: { player_name: { type: 'string', description: 'The full name of the player.' }, min_health: MIN_HEALTH },
        optional: [],
    },
};

/** The choices about creatures that can be offered: those possible anywhere, and those one of the tasks takes beside it. */
export const offeredBy = (tasks) => ['kill', 'away', 'ignore', ...['hit', 'round'].filter(name => Object.values(tasks).some(({ passes }) => passes?.includes(name)))];
export const OFFERED = offeredBy(TASKS);
