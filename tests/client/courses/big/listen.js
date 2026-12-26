// What the runner of a day takes from the questions and answers: the events of the recording, and the words for the page of running tests.

import { parseCommandBlock, replaceCommands } from '../../../../src/agent/commands/index.js';
import { clientActions, clientQueries, endedByStop } from '../../../../src/body/client_commands.js';
import { useVersion } from '../../../../src/utils/mcdata.js';
import { doing, said, task } from '../../lib/wall.js';

const GAME_DATA = '26.1'; // as in src/body/client_agent.js

/** Makes the bot's own reading of commands work here, with the commands it has in the client. */
export function knowCommands() {
    useVersion(GAME_DATA);
    replaceCommands(endedByStop(clientQueries()), endedByStop(clientActions()));
}

/** The command in an answer, as the bot reads it: a model writes it in more forms than one. @returns {{name: string, params: Object, words: string} | {words: string}} */
export function commandIn(answer) {
    let found = null;
    try {
        found = parseCommandBlock(answer);
    } catch (error) {
        console.error(`An answer was not understood: ${error.message}`); // no reason to end a day
    }
    if (!found) return { words: answer.trim() };
    const words = `${answer.slice(0, found.start)}${answer.slice(found.end)}`.trim();
    // what is wrong with it the bot tells the model
    return found.error ? { words } : { name: found.commandName.replace(/^!/, ''), params: found.params, words };
}

/** The questions, answers, tasks and reports, for tell of serve() in brain.js. state.ended becomes true when the goal has ended. */
export function listen(events, state) {
    return ({ kind, wall, text, data, raw }) => {
        events.push({ wall, kind, text, data });
        // and for the page that shows all tests
        if (kind === 'question') {
            task(null);
            doing('The bot thinks about what to do next');
        }
        if (kind === 'report') said('report', text);
        if (kind !== 'answer') return;
        doing(null);
        if (data.failed) return said('report', text);
        state.last_answer = raw;
        const { name, params, words } = commandIn(raw);
        said('bot', words);
        if (!name) return;
        task(name, params);
        events.push({ wall: wall + 1, kind: 'task', text: `${name}${Object.keys(params).length ? ` ${JSON.stringify(params)}` : ''}`, data: { name, params } });
        if (name === 'endGoal') state.ended = true;
    };
}
