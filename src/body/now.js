import { distance, entitiesText } from './skills/look.js';

// How things stand for the player, as the last thing in each question to the model. It is made anew every time and is no part of the
// conversation, so that the model looks nothing up, and never reads an old one. What it may hold is what the bot sees, carries or
// remembers, and nothing more.

const FEW = 12; // seen blocks of a kind, up to which it stands out. It says nothing of which kinds matter: that is for the model
const EYE = 1.62;
const CREATURES = 20;
const OFF_HAND = 40;

const point = ([x, y, z]) => ({ x, y, z });
const place = (at) => `(${at.map(Math.floor).join(',')})`;
const joined = (list, none = 'nothing') => list.join(', ') || none;

function whereText({ x, y, z, health, food, dimension, gamemode = 'survival' }) {
    return `You: health ${Math.round(health)} of 20, hunger ${food} of 20, at ${place([x, y, z])}, ${dimension}${gamemode === 'survival' ? '' : `, in ${gamemode} mode`}.`;
}

function goalText(goal, began, state) {
    if (!began || !state) return `Goal: "${goal}"`;
    // in another dimension the distance means nothing
    const away = (began.dimension ?? state.dimension) === state.dimension ? `${Math.round(distance(point(began.at), state))} away` : `in ${began.dimension}`;
    return `Goal: "${goal}" You began it at ${place(began.at)}, ${away}.`;
}

function carriedText({ items, selected }) {
    const counts = {};
    for (const { name, count } of items) counts[name] = (counts[name] ?? 0) + count;
    const inSlot = (wanted) => items.find(({ slot }) => slot === wanted)?.name;
    const worn = items.filter(({ slot }) => slot >= 36 && slot < OFF_HAND).map(({ name }) => name);
    return `You carry: ${joined(Object.entries(counts).map(([name, count]) => `${count} ${name}`))}. In hand: ${inSlot(selected) ?? 'nothing'}. ` +
        `${inSlot(OFF_HAND) ? `In the off hand: ${inSlot(OFF_HAND)}. ` : ''}Worn: ${joined(worn)}.`;
}

/** Kinds of which there are few come first: a door stood at the end of a long list by distance, and the model built itself another house. */
function blocksText({ blocks }, { x, y, z }) {
    const kinds = Object.entries(blocks).map(([name, { count, nearest: [at] }]) => ({ name, count, at, away: Math.round(distance(point(at.map(n => n + 0.5)), { x, y: y + EYE, z })) }));
    const few = kinds.filter(({ count }) => count <= FEW).sort((a, b) => a.count - b.count || a.away - b.away);
    const many = kinds.filter(({ count }) => count > FEW).sort((a, b) => a.away - b.away);
    return `In view, few of a kind (how many, the nearest, blocks away): ${joined(few.map(({ name, count, at, away }) => `${count} ${name} ${place(at)} ${away}`))}.\n` +
        `In view, many of a kind: ${joined(many.map(({ name, at, away }) => `${name} ${place(at)} ${away}`))}.`;
}

function creaturesText({ entities }, state) {
    const nearest = entities.toSorted((a, b) => distance(a, state) - distance(b, state));
    const list = entitiesText({ entities: nearest.slice(0, CREATURES) }, state).replace(/^\s*(- )?/, '').replaceAll('\n- ', '; ').replace(/\((-?\d+), (-?\d+), (-?\d+)\)/g, '($1,$2,$3)');
    return `Creatures in view: ${list}${nearest.length > CREATURES ? `; and ${nearest.length - CREATURES} more further away` : ''}.`;
}

/**
 * @param {Object} told
 * @param {string} [told.goal] - the one that is on.
 * @param {{at: number[], dimension: string}} [told.began] - where the player stood when it was first asked about the goal.
 * @param {string} [told.notes] - what the model wrote down of the older conversation.
 * @param {Object} [told.state] - of the player, with view and inventory as the body gives them. Without it, problem says why there is none.
 * @param {boolean} [told.next] - whether to ask for the next step. Not when a person waits for an answer, nor without a goal: then a
 *   reply without a command is how a turn ends.
 */
export function nowText({ goal, began, notes, state, view, inventory, problem, next = !!goal }) {
    return [
        'NOW (newer than all above)',
        goal && goalText(goal, began, state),
        notes && `Your notes: ${notes}`,
        ...problem ? [problem] : [whereText(state), carriedText(inventory), blocksText(view, state), creaturesText(view, state)],
        next && 'What next? One short sentence, then the command block.',
    ].filter(line => line).join('\n');
}

/** Where the goal began. It is kept with the conversation, because a stop and /bot resume begin the goal anew, and so does a restart. */
function beganAt(agent, goal, { x, y, z, dimension }) {
    const { history } = agent;
    // one that was stopped and waits for /bot resume is not over
    if (!goal) {
        if (history.goal_began?.goal !== agent.cut?.goal) history.goal_began = undefined;
        return undefined;
    }
    if (history.goal_began?.goal !== goal) history.goal_began = { goal, at: [x, y, z], dimension };
    return history.goal_began;
}

/**
 * For a question to the model, from the agent that plays through the client.
 * @param {boolean} [answers] - a person wrote last, and waits for an answer.
 */
export async function nowOf(agent, answers = false) {
    const { self_prompter, body, history } = agent;
    const goal = self_prompter.isStopped() ? undefined : self_prompter.prompt;
    const told = { goal, notes: history.memory, next: !!goal && !answers };
    try {
        if (!body.state) throw new Error('The Minecraft client is not connected, or not in a world.');
        agent.last_view = null; // a look from before the last step would show the world without it
        const [view, inventory] = await Promise.all([agent.recentView(), body.inventory()]);
        if (!body.state) throw new Error('The Minecraft client is not in a world any more.');
        return nowText({ ...told, state: body.state, began: beganAt(agent, goal, body.state), view, inventory });
    } catch (error) {
        return nowText({ ...told, problem: error.message }); // the goal and the notes stand all the same
    }
}
