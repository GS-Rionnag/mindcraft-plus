import { actionsList } from '../agent/commands/actions.js';
import { targetParam } from '../agent/commands/target.js';
import { queryList } from '../agent/commands/queries.js';
import { REMEMBERING } from './tools.js';
import { saysName } from './remember/notebook.js';
import { saysPlace } from './remember/places.js';
import { OFFERED, TASKS } from './skills/index.js';
import { craftingPlan } from './skills/craft.js';
import { ordersHelp } from './orders.js';
import { entitiesText, inventoryText, tagsText, viewText, whereSeen } from './skills/look.js';

// The commands an agent has when it plays through the owner's client: those whose skills are rebuilt on the body, and
// those that need no body. Names and params are the same as with mineflayer, and are taken from there.

const pad = (text) => '\n' + text + '\n';
const heading = (agent, what) => `${what} ${whereSeen(agent.body)}`.toUpperCase().replaceAll(' ', '_');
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

const BLOCK = targetParam({ accepts: ['block_loc'], description: 'The block.' });

/** Tells the owner what is remembered from now on, in the words of the notes, and the model too. */
const toldBoth = (change) => async (agent, ...args) => {
    if (!agent.body.state) return pad('The Minecraft client is not connected, or not in a world.');
    const { text, done } = change(agent.body.notes, agent.ownersWords(), ...args);
    if (!done) return pad(text);
    await agent.openChat(text);
    return pad(`${text} The owner was told this.`);
};

/** Does something with a place by its name, which has to be in what the owner just said. Only their words name a place. */
const aboutPlace = (change) => (agent, name) => toldBoth((notes, words) => {
    if (!words) return { done: false, text: 'Only the owner gives places a name. Do it when they have just done so.' };
    if (!agent.ownerDidIt() && !saysPlace(words, name)) return { done: false, text: `The owner did not say "${name}". Use their own word for the place, or ask them what to call it.` };
    return change(notes, name, agent);
})(agent);

/** The place is where the owner was when they said it. */
function rememberPlace(notes, name, agent) {
    const { world, dimension, x, y, z } = agent.ownerWas();
    const now = agent.body.state;
    if (world !== now.world || dimension !== now.dimension) return { done: false, text: 'You are somewhere else by now. Ask the owner to say it again when they are there.' };
    return notes.namePlace(name, [x, y, z].map(Math.floor));
}

/**
 * Lifts a ban. The model may misread what the owner wants, or what somebody wrote on a chest, so the program asks the owner
 * itself, and only when they have then said a clear yes can the model lift it. One answer is for all that was asked. What they pick on the web page needs no question.
 */
async function mayOpenAgain(agent, { block_loc }) {
    if (!agent.body.state) return pad('The Minecraft client is not connected, or not in a world.');
    const { notes } = agent.body;
    const words = agent.latestWords();
    const block = String(block_loc);
    if (!words) return pad('Only the owner decides that. Do it when they have just said so.');
    if (agent.ownerDidIt() || agent.lift.answered.has(block)) {
        const { text, done } = notes.permit(block_loc, words);
        if (!done) return pad(text);
        agent.lift.answered.delete(block);
        await agent.openChat(text);
        return pad(`${text} The owner was told this.`);
    }
    const { text, done } = notes.askToLift(block_loc);
    if (!done) return pad(text);
    if (!agent.lift.asked.has(block)) {
        agent.lift.asked.add(block);
        await agent.openChat(text);
    }
    return pad(`It stays shut for now. The owner was asked: ${text} Say nothing more about it and wait. Only when their next message says yes, use mayOpenAgain again, for each block that was asked about.`);
}

const NO_PLAYERS = ' It does not attack players.';
const BY_NAME = 'A player is attacked only when the owner asked for it by the player\'s name.';
const FOUGHT = targetParam({ accepts: ['entity_type', 'entity_id'], bare: ['entity_type'], description: 'What to attack.' });
const AVOIDED = targetParam({ accepts: ['entity_type', 'entity_id', 'player'], optional: true, bare: ['entity_type'], description: 'Whom to keep away from.' });
const NUM = { type: 'int', domain: [1, 64, '[]'], optional: true };
const SECONDS = { type: 'int', domain: [1, 60, '[]'], optional: true };
const MIN_HEALTH = { type: 'int', domain: [0, 19, '[]'], description: TASKS.attack.params.min_health.description };
const playerOf = (agent, target) => target.player ?? (target.entity_id !== undefined ? agent.body.memory.entity(target.entity_id)?.player : undefined);

/** A command mineflayer has no like of: a task by its own name. The descriptions are the task's. */
function task(name, params) {
    const names = Object.keys(params);
    return {
        name: `!${name}`,
        description: TASKS[name].description,
        params: Object.fromEntries(names.map(param => [param, { ...params[param], description: TASKS[name].params[param].description ?? params[param].description }])),
        perform: (agent, ...args) => agent.runTask(name, Object.fromEntries(names.map((param, i) => [param, args[i]]))),
    };
}

/** The commands, which do nothing for a turn of the model that a stop has ended. Its answer can come long after that. */
export const endedByStop = (commands) => commands.map(command => ({
    ...command,
    perform: (agent, ...args) => agent.mayAct() ? command.perform(agent, ...args) : undefined,
}));

export function clientQueries() {
    return [
        rebuilt(queryList, '!stats', {
            description: "Get your location, health and hunger.",
            perform: needsWorld((agent) => {
                const { x, y, z, gamemode, health, food, dimension } = agent.body.state;
                const position = Object.entries({ x, y, z }).map(([axis, value]) => `${axis}: ${value.toFixed(2)}`).join(', ');
                return Promise.resolve(`STATS\n- Playing as: ${agent.body.player}\n- Position: ${position}\n- Dimension: ${dimension}\n- Gamemode: ${gamemode}` +
                    `\n- Health: ${Math.round(health)} / 20\n- Hunger: ${food} / 20\n- Current Action: ${agent.isIdle() ? 'Idle' : agent.actions.currentActionLabel}` +
                    (agent.meetings ? `\n- Orders for creatures: ${agent.meetings.text(agent.name)?.replaceAll('\n', '\n  ') ?? 'none'}` : '') +
                    (agent.asker ? `\n- Quick questions about creatures: ${agent.asker.text()}` : ''));
            }),
        }),
        rebuilt(queryList, '!inventory', {
            description: 'Get your inventory.',
            perform: needsWorld(async (agent) => inventoryText(await agent.body.inventory())),
        }),
        rebuilt(queryList, '!nearbyBlocks', {
            description: 'Get the blocks in view, and where the nearest of each type is. You do not see behind you or behind other blocks: use lookAt to turn.',
            perform: needsWorld(async (agent) => `${heading(agent, 'BLOCKS')}${viewText(await agent.recentView(), agent.body.state)}`),
        }),
        rebuilt(queryList, '!entities', {
            description: 'Get the players and entities in view, with the id of each, and the name tags on the screen, which also show through walls.',
            perform: needsWorld(async (agent, range) => `${heading(agent, 'ENTITIES')}${entitiesText(await agent.recentView(), agent.body.state, range)}${tagsText(agent.body.memory, agent.body.state, range)}`),
        }),
        from(queryList, '!modes'),
        {
            name: '!recall',
            description: REMEMBERING.recall,
            params: { about: { type: 'string', description: 'An item, such as "iron", or the name of a place. Everything if not given.', optional: true } },
            perform: needsWorld((agent, about) => Promise.resolve(agent.body.notes.recall(agent.body.state, about ?? ''))),
        },
        rebuilt(queryList, '!getCraftingPlan', {
            perform: needsWorld(async (agent, item_name, num) => craftingPlan(await agent.body.inventory(), item_name, num)),
        }),
    ];
}

export function clientActions() {
    const stop = from(actionsList, '!stop'); // looked up now: later the list has the one below in its place
    const same = ['!stfu', '!restart', '!clearChat', '!setTimer', '!setMode'].map(name => from(actionsList, name));
    return [
        rebuilt(actionsList, '!stop', {
            // for the model, and so only for what it does itself. The owner's own !stop does not come here
            perform: (agent) => {
                const other = agent.outsideDriver();
                if (!other) return stop.perform(agent);
                return `You are not playing, ${other.name} is. Only the owner can stop it, with /bot stop.`;
            },
        }),
        ...same,
        rebuilt(actionsList, '!goal', { perform: (agent, prompt) => agent.setGoal(prompt) }),
        rebuilt(actionsList, '!endGoal', { perform: (agent) => agent.endGoal() }),
        {
            name: '!setOrders',
            description: `Write your standing orders for creatures, in the place of all you had. ${ordersHelp(OFFERED)}`,
            params: { orders: { type: 'string', description: 'The orders, one to a line. "none" for none.' } },
            perform: (agent, orders) => agent.writeOrders(orders),
        },
        {
            name: '!resume',
            operatorOnly: true,
            description: 'Let the bot carry on after you stopped it or played yourself.',
            perform: (agent) => agent.resume(),
        },
        {
            name: '!leaveAlone',
            description: REMEMBERING.leaveAlone,
            params: { block: BLOCK },
            // with a goal the turn that the owner began can be over after one look at the block
            perform: (agent, ...args) => toldBoth((notes, words, { block_loc }) => notes.forbid(block_loc, words ?? agent.last_words))(agent, ...args),
        },
        {
            name: '!mayOpenAgain',
            description: REMEMBERING.mayOpenAgain,
            params: { block: BLOCK },
            perform: mayOpenAgain,
        },
        {
            name: '!nameServer',
            description: REMEMBERING.nameServer,
            params: { name: { type: 'string', description: 'What the owner calls it.' } },
            perform: (agent, ...args) => toldBoth((notes, words, name) => words ? notes.nameServer(name, agent.ownerDidIt() || saysName(words, name)) : { done: false, text: 'Only the owner knows that. Do it when they have just said it.' })(agent, ...args),
        },
        {
            name: '!rememberPlace',
            description: REMEMBERING.rememberPlace,
            params: { name: { type: 'string', description: 'The name, in the owner\'s own words, such as "home".' } },
            perform: aboutPlace(rememberPlace),
        },
        {
            name: '!forgetPlace',
            description: REMEMBERING.forgetPlace,
            params: { name: { type: 'string', description: 'The name of the place.' } },
            perform: aboutPlace((notes, name) => notes.forgetPlace(name)),
        },
        rebuilt(actionsList, '!goTo', {
            description: TASKS.goTo.description,
            perform: (agent, target, closeness, range) => agent.runTask('goTo', { target, closeness, range }),
        }),
        rebuilt(actionsList, '!lookAt', {
            description: TASKS.lookAt.description,
            perform: (agent, target) => agent.runTask('lookAt', { target }),
        }),
        // the types are plain strings, so that "wood" and "food" reach the skill, which knows what is meant
        rebuilt(actionsList, '!collectBlocks', {
            description: TASKS.collectBlocks.description,
            params: { ...from(actionsList, '!collectBlocks').params, type: { type: 'string', description: TASKS.collectBlocks.params.type.description } },
            perform: (agent, type, num) => agent.runTask('collectBlocks', { type, num }),
        }),
        rebuilt(actionsList, '!digDown', {
            description: TASKS.digDown.description,
            perform: (agent, distance) => agent.runTask('digDown', { distance }),
        }),
        rebuilt(actionsList, '!goToSurface', {
            description: TASKS.goToSurface.description,
            perform: (agent) => agent.runTask('goToSurface', {}),
        }),
        rebuilt(actionsList, '!consume', {
            description: TASKS.consume.description,
            params: { item_name: { type: 'string', description: TASKS.consume.params.item_name.description } },
            perform: (agent, item_name) => agent.runTask('consume', { item_name }),
        }),
        rebuilt(actionsList, '!placeHere', {
            description: TASKS.placeHere.description,
            perform: (agent, type) => agent.runTask('placeHere', { type }),
        }),
        rebuilt(actionsList, '!equip', {
            description: TASKS.equip.description,
            params: { item_name: { type: 'string', description: TASKS.equip.params.item_name.description } }, // "hand" is no item
            perform: (agent, item_name) => agent.runTask('equip', { item_name }),
        }),
        rebuilt(actionsList, '!discard', {
            description: TASKS.discard.description,
            perform: (agent, items) => agent.runTask('discard', { items }),
        }),
        rebuilt(actionsList, '!craftRecipe', {
            description: TASKS.craftRecipe.description,
            perform: (agent, recipe_name, num) => agent.runTask('craftRecipe', { recipe_name, num }),
        }),
        rebuilt(actionsList, '!viewChest', {
            description: TASKS.viewChest.description,
            perform: (agent, chest) => agent.runTask('viewChest', { chest }),
        }),
        rebuilt(actionsList, '!takeFromChest', {
            description: TASKS.takeFromChest.description,
            perform: (agent, items, chest) => agent.runTask('takeFromChest', { items, chest }),
        }),
        rebuilt(actionsList, '!putInChest', {
            description: TASKS.putInChest.description,
            perform: (agent, items, chest) => agent.runTask('putInChest', { items, chest }),
        }),
        rebuilt(actionsList, '!smeltItem', {
            description: TASKS.smeltItem.description,
            perform: (agent, item_name, num, furnace) => agent.runTask('smeltItem', { item_name, num, furnace }),
        }),
        rebuilt(actionsList, '!clearFurnace', {
            description: TASKS.clearFurnace.description,
            perform: (agent, furnace) => agent.runTask('clearFurnace', { furnace }),
        }),
        rebuilt(actionsList, '!follow', {
            description: TASKS.follow.description,
            perform: (agent, target, seconds, follow_dist) => agent.runTask('follow', { target, seconds, follow_dist }),
        }),
        rebuilt(actionsList, '!stay', {
            description: TASKS.stay.description,
            params: { ...from(actionsList, '!stay').params, strict: { ...from(actionsList, '!stay').params.strict, description: TASKS.stay.params.strict.description } },
            perform: (agent, seconds, strict) => agent.runTask('stay', { seconds, strict }),
        }),
        rebuilt(actionsList, '!moveAway', {
            description: TASKS.moveAway.description,
            perform: (agent, distance) => agent.runTask('moveAway', { distance }),
        }),
        rebuilt(actionsList, '!givePlayer', {
            description: TASKS.givePlayer.description,
            perform: (agent, player_name, items) => agent.runTask('givePlayer', { player_name, items }),
        }),
        rebuilt(actionsList, '!useOn', {
            description: TASKS.useOn.description,
            perform: (agent, tool_name, target) => agent.runTask('useOn', { tool_name, target }),
        }),
        rebuilt(actionsList, '!showVillagerTrades', {
            description: TASKS.showVillagerTrades.description,
            perform: (agent, villager) => agent.runTask('showVillagerTrades', { villager }),
        }),
        rebuilt(actionsList, '!tradeWithVillager', {
            description: TASKS.tradeWithVillager.description,
            perform: (agent, villager, index, num) => agent.runTask('tradeWithVillager', { villager, index, num }),
        }),
        rebuilt(actionsList, '!attack', {
            description: `${TASKS.attack.description.replace(NO_PLAYERS, '')} ${BY_NAME}`,
            params: { target: from(actionsList, '!attack').params.target, num: { ...NUM, description: TASKS.attack.params.num.description }, min_health: MIN_HEALTH },
            perform: (agent, target, num, min_health) => {
                const player = playerOf(agent, target);
                if (player === undefined) return agent.runTask('attack', { target, num, min_health });
                if (!agent.ownerNamed(player)) return `You attack a player only when the owner asks for that. The owner has not asked you to attack ${player}, or has said no since. Ask them. They can write "attack ${player}". Until then do something else.`;
                return agent.runTask('attackPlayer', { player_name: player, min_health });
            },
        }),
        task('hitOnce', { target: FOUGHT, min_health: MIN_HEALTH }),
        task('shoot', { target: FOUGHT, num: NUM, min_health: MIN_HEALTH, when_near: { type: 'string', optional: true } }),
        task('raiseShield', { min_health: MIN_HEALTH, seconds: SECONDS }),
        task('keepAway', { target: AVOIDED, distance: { type: 'float', domain: [2, 24, '[]'], optional: true }, seconds: SECONDS }),
        task('flee', { target: AVOIDED, distance: { type: 'float', domain: [6, 48, '[]'], optional: true } }),
    ];
}
