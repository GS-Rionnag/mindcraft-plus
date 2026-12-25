import { lookAt } from './look.js';
import { collectBlocks } from './mine.js';
import { inPassing } from './passing.js';
import { consume, placeHere } from './use.js';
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

/**
 * The tasks a driver can give a TaskRunner. Each one is also a tool for outside agents (tools.js) as it stands here:
 * description is written for a model, params is a JSON schema per param, and those not in optional must be given. A
 * param named target is checked for names the game does not have.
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
        beside: inPassing,
        description: 'Go to a player, the nearest entity or block of a type, one entity by its id, or a position. It can be in view, or something you saw before. ' +
            'You find a way around what is in between: you walk, jump up blocks and over gaps, swim, climb ladders and open wooden doors, and look around for a way where you have not been. ' +
            'You do not dig or build. If you cannot get there you are told why.',
        params: {
            target: TARGET,
            closeness: { type: 'number', minimum: 0, description: 'How close to get to it, in blocks. 3 if not given.' },
            range: { type: 'number', minimum: 10, maximum: 512, description: 'How far to look for the nearest of a type, in blocks. 64 if not given.' },
            watch: { ...TARGET, description: 'Something to look at once on the way past it, without stopping, such as an animal beside the way. Give exactly one of the fields. Only when asked to.' },
            hit: {
                type: 'array', items: { type: 'integer' }, minItems: 1, maxItems: 4,
                description: 'Zombies, husks or drowned, by the ids they are listed with, to hit once each on the way past them with what is in your hand, without stopping. ' +
                    'Only when the owner asked you to hit exactly these.',
            },
        },
        optional: ['closeness', 'range', 'watch', 'hit'],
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
    consume: {
        run: consume,
        description: 'Eat or drink one of an item in your hotbar.',
        params: { item_name: { type: 'string', description: 'The item, such as "bread", or "food" for whatever there is.' } },
        optional: [],
    },
    placeHere: {
        run: placeHere,
        description: 'Place one block from your hotbar on the ground in front of you.',
        params: { type: { type: 'string', description: 'The block or item, such as "dirt" or "torch".' } },
        optional: [],
    },
};
