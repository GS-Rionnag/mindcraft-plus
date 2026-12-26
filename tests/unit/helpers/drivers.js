import { ActionManager } from '../../../src/agent/action_manager.js';
import { replaceCommands } from '../../../src/agent/commands/index.js';
import { SelfPrompter } from '../../../src/agent/self_prompter.js';
import settings from '../../../src/agent/settings.js';
import { ClientAgent } from '../../../src/body/client_agent.js';
import { clientActions, clientQueries, endedByStop } from '../../../src/body/client_commands.js';
import { KeptStops } from '../../../src/body/kept_stops.js';
import { Meetings } from '../../../src/body/meetings.js';
import { OutsideAgents } from '../../../src/body/outside_agents.js';
import { ClientModes, Reflexes } from '../../../src/body/reflexes.js';
import { TASKS } from '../../../src/body/skills/index.js';
import { TaskRunner } from '../../../src/body/task_runner.js';
import { isCreature, useVersion } from '../../../src/utils/mcdata.js';
import { FakeBody } from './fake_body.js';

useVersion('26.1');
replaceCommands(endedByStop(clientQueries()), endedByStop(clientActions()));
Object.assign(settings, { language: 'en', listen_cooldown: 5, max_commands: -1 });

export const BRAIN = { name: 'andy' };
export const FAR = { target: { block_loc: [0, 64, 40] }, closeness: 1 };
export const NEAR = { target: { block_loc: [0, 64, 6] }, closeness: 1 };

export const until = async (body, done) => { while (!done(await body.nextState())); };
export const sleep = (ms) => new Promise(resolve => { setTimeout(resolve, ms); });

/** Outside agents, one of them Claude, on a body in a small simulated world. orders: with those for creatures, as in t.meetings. */
export async function withOutside(fn, { wait_ms = 5000, hold_ms = 5000, stop_file = null, orders = false } = {}, blocks = {}) {
    const body = new FakeBody({ blocks });
    const runner = new TaskRunner(body, TASKS, orders ? new Reflexes(body, new ClientModes()) : null);
    const meetings = orders ? new Meetings(runner, { isKind: isCreature }) : null;
    const kept = new KeptStops(stop_file);
    const outside = new OutsideAgents(runner, target => target.block_type === 'tree' ? 'Invalid block type: tree.' : undefined, { wait_ms, hold_ms, kept, meetings, ownerSaid: word => t.said?.includes(word) ?? false });
    const join = (name) => {
        const driver = { name, yields: true, timer: null };
        outside.drivers.add(driver);
        return driver;
    };
    const t = { body, runner, meetings, outside, kept, claude: join('Claude'), join, brains: [] };
    try {
        await fn(t);
    } finally {
        // what still plays, or waits for a model, would keep the process of the test alive
        kept.file = null; // this stop is not one to keep
        runner.stop('command');
        for (const agent of t.brains) agent.end();
        while (runner.current || t.brains.some(({ actions }) => actions.executing || actions.waiting)) await body.nextState();
        for (const { timer } of outside.drivers) clearTimeout(timer);
        clearTimeout(kept.retry);
        clearInterval(body.timer);
    }
}

/** What a model answers to use a command. */
export const use = (name, params) => '```command\n' + JSON.stringify({ name, params }) + '\n```';

/**
 * The built-in agent on the runner of the test, with the shared code for turns, actions and goals. The model answers when
 * the test does: asked has every prompt, as {answer: function(string), answered}.
 */
export function brainAgent({ body, runner, meetings, outside, kept, brains }) {
    const agent = Object.assign(Object.create(ClientAgent.prototype), {
        name: 'andy', driver: BRAIN, body, runner, meetings, outside, kept, last_stopped: null, no_brain: null,
        said: [], asked: [], beside: [], told: [], timers: [], player_messages: [], player_message_timer: null,
        bot_messages: [], bot_interrupted_by: {}, prompting: 0, prompts_started: 0, prompts_finished: 0,
        bot: Object.assign(Object.create({ emit() {} }), { output: '', interrupt_code: false, modes: { behavior_log: '', flushBehaviorLog: () => '', unPauseAll() {} } }),
        openChat: text => Promise.resolve(agent.said.push(text)),
        cleanKill: why => { throw new Error(why); },
    });
    agent.history = { add: (name, text) => Promise.resolve(agent.told.push(text)), getHistory: () => [], save: () => Promise.resolve() };
    let ended = false;
    agent.prompter = {
        promptConvo: () => ended ? Promise.resolve('') : new Promise(resolve => {
            const prompt = { answered: false, answer: text => { prompt.answered = true; resolve(text); } };
            agent.asked.push(prompt);
        }),
        // beside the others, and answered by the test as well
        promptBeside: (prompt, question) => ended ? Promise.resolve('') : new Promise(resolve => {
            agent.beside.push({ prompt, question, answer: resolve });
        }),
    };
    agent.actions = new ActionManager(agent);
    agent.self_prompter = new SelfPrompter(agent);
    agent.self_prompter.cooldown = 0;
    agent._startPeriods();
    agent.end = () => {
        ended = true;
        for (const { answer } of [...agent.asked, ...agent.beside]) answer('');
    };
    brains.push(agent);
    return agent;
}
