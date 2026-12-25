import { actionsList } from '../agent/commands/actions.js';
import { queryList } from '../agent/commands/queries.js';
import { entitiesText, viewText } from './skills/look.js';

// The commands an agent has when it plays through the owner's client: those whose skills are rebuilt on the body, and
// those that need no body. Names and params are the same as with mineflayer, and are taken from there.

const pad = (text) => '\n' + text + '\n';
const from = (list, name) => list.find(command => command.name === name);

/** A mineflayer command with another way of doing it. */
const rebuilt = (list, name, changes) => ({ ...from(list, name), ...changes });

// what the body is not there for: a client that is not connected or not in a world must not break a prompt
const needsWorld = (fn) => async (agent, ...args) => {
    try {
        if (!agent.body.state) return pad('The Minecraft client is not connected, or not in a world.');
        return pad(await fn(agent, ...args));
    } catch (error) {
        return pad(error.message);
    }
};

export function clientQueries() {
    return [
        rebuilt(queryList, '!stats', {
            description: "Get your location, health and hunger.",
            perform: needsWorld((agent) => {
                const { x, y, z, gamemode, health, food, dimension } = agent.body.state;
                const position = Object.entries({ x, y, z }).map(([axis, value]) => `${axis}: ${value.toFixed(2)}`).join(', ');
                return Promise.resolve(`STATS\n- Playing as: ${agent.body.player}\n- Position: ${position}\n- Dimension: ${dimension}\n- Gamemode: ${gamemode}` +
                    `\n- Health: ${Math.round(health)} / 20\n- Hunger: ${food} / 20\n- Current Action: ${agent.isIdle() ? 'Idle' : agent.actions.currentActionLabel}`);
            }),
        }),
        rebuilt(queryList, '!inventory', {
            description: 'Get your inventory.',
            perform: needsWorld(async (agent) => {
                const { items, selected } = await agent.body.inventory();
                const counts = {};
                for (const { name, count } of items) counts[name] = (counts[name] ?? 0) + count;
                const inSlots = (slots) => items.filter(item => slots.includes(item.slot)).map(item => item.name).join(', ') || 'Nothing';
                return 'INVENTORY' + (Object.entries(counts).map(([name, count]) => `\n- ${name}: ${count}`).join('') || ': Nothing') +
                    `\nWEARING: ${inSlots([36, 37, 38, 39])}\nHOLDING: ${inSlots([selected])}\nOFF HAND: ${inSlots([40])}`;
            }),
        }),
        rebuilt(queryList, '!nearbyBlocks', {
            description: 'Get the blocks in view, and where the nearest of each type is. You do not see behind you or behind other blocks: use lookAt to turn.',
            perform: needsWorld(async (agent) => `BLOCKS_IN_VIEW${viewText(await agent.recentView(), agent.body.state)}`),
        }),
        rebuilt(queryList, '!entities', {
            description: 'Get the players and entities in view, with the id of each.',
            perform: needsWorld(async (agent, range) => `ENTITIES_IN_VIEW${entitiesText(await agent.recentView(), agent.body.state, range)}`),
        }),
    ];
}

export function clientActions() {
    const same = ['!stop', '!stfu', '!restart', '!clearChat', '!goal', '!endGoal', '!setTimer'].map(name => from(actionsList, name));
    return [
        ...same,
        {
            name: '!resume',
            operatorOnly: true,
            description: 'Let the bot carry on after you stopped it or played yourself.',
            perform: (agent) => agent.resume(),
        },
        rebuilt(actionsList, '!goTo', {
            description: 'Walk to a target you can see: a player, the nearest entity or block of a type, one entity by its id, or the block at a position. ' +
                'You walk in a straight line and stop at walls, steps up, drops, water and ground you cannot see.',
            perform: (agent, target, closeness, range) => agent.runTask('goTo', { target, closeness, range }),
        }),
        rebuilt(actionsList, '!lookAt', {
            description: 'Look at a target, turning around to find it, and get a list of what is in view there.',
            perform: (agent, target) => agent.runTask('lookAt', { target }),
        }),
    ];
}
