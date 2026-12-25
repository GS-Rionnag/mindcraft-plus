import { EventEmitter } from 'events';
import process from 'process';
import { Agent } from '../agent/agent.js';
import { commandExists, containsLegacyCommand, replaceCommands } from '../agent/commands/index.js';
import { TARGET_FIELDS, convertTarget, targetParam } from '../agent/commands/target.js';
import { serverProxy, sendOutputToServer } from '../agent/mindserver_proxy.js';
import settings from '../agent/settings.js';
import { speak } from '../agent/speak.js';
import { createModel, selectAPI } from '../models/_model_map.js';
import { useVersion } from '../utils/mcdata.js';
import { profileDefaults } from '../utils/profiles.js';
import { handleTranslation } from '../utils/translator.js';
import { ClientBody } from './client_body.js';
import { clientActions, clientQueries } from './client_commands.js';
import { ClientLink, clientConfig } from './client_link.js';
import { MAY_ACT, OutsideAgents } from './outside_agents.js';
import { TASKS } from './skills/index.js';
import { TaskRunner } from './task_runner.js';

const GAME_DATA = '26.1'; // block, item and entity names of 26.1.2, to check commands against
const VIEW_MS = 1500; // how long a look at the surroundings serves, so that a prompt takes one and not two

const ABOUT_BODY = `You play through the owner's own Minecraft client, with their keyboard and mouse: the character you move is theirs.
Messages come from the owner, and your replies are shown only to them. They can take the controls back at any time, and then you stop until they ask for something.
You know only what is in view. What is behind you or behind other blocks you have not seen, so never claim to know it.
For now you can only look around and walk to things in sight. If asked for more, say that you cannot do it yet.
`;

const BRAIN_FAILED = 'My brain disconnected, try again.'; // what every provider in src/models answers when it fails
const ANY_TARGET = targetParam({ accepts: TARGET_FIELDS, description: '' });

/** Why no model can be made from a profile, or null when one can. */
export function modelProblem({ model }) {
    if (!model || model === 'none') return 'No model is set up for it.';
    try {
        createModel(selectAPI(typeof model === 'string' ? model : { ...model }));
        return null;
    } catch (error) {
        return `Its model cannot be used: ${error.message}`; // such as the name of a missing API key
    }
}

// what the shared agent code keeps on a mineflayer bot. It holds no part of the game, and has no modes yet
class AgentRecord extends EventEmitter {
    constructor() {
        super();
        this.output = '';
        this.interrupt_code = false;
        this.modes = {
            behavior_log: '',
            flushBehaviorLog() {
                const log = this.behavior_log;
                this.behavior_log = '';
                return log;
            },
            exists: () => false,
            getList: () => [],
            unPauseAll: () => {},
        };
    }
}

/**
 * The LLM agent, playing through the owner's Minecraft client and not mineflayer. One driver of a TaskRunner: the others
 * are OutsideAgents, which it lets in. Without a model it is there for them only, and says so when the owner talks to it.
 */
export class ClientAgent extends Agent {
    async start(load_mem = false, init_message = null, note = null) {
        useVersion(GAME_DATA);
        replaceCommands(clientQueries(), clientActions());
        this.turns = 0; // prompts, and commands the owner gave, that are being worked on
        this.stopped_goal = null;
        this.stopped_turn = false;
        this.halted = false; // the brain was stopped, and has not been asked for anything since. An outside agent may have been
        this.last_stopped = null; // the driver the owner stopped last
        this.no_brain = modelProblem(settings.profile);
        if (this.no_brain) {
            console.log(`${this.no_brain} Only outside agents can play.`);
            // the shared code cannot do without a model. This one is never asked anything
            Object.assign(settings.profile, { model: { api: 'mock' }, embedding: 'mock', code_model: undefined, vision_model: undefined });
        }
        this._adaptProfile(settings.profile);
        await super.start(load_mem, init_message, note);
    }

    /** Leaves out the examples of commands there are none of, and tells the model what it plays through. */
    _adaptProfile(profile) {
        const base = profileDefaults(settings.base_profile);
        const offered = (turn) => {
            const command = turn.role === 'assistant' && turn.content.match(/```command\s*\{\s*"name"\s*:\s*"(\w+)"/);
            return !command || commandExists(command[1]);
        };
        profile.conversation_examples = (profile.conversation_examples ?? base.conversation_examples ?? []).filter(example => example.every(offered));
        profile.conversing = (profile.conversing ?? base.conversing).replace('$COMMAND_DOCS', ABOUT_BODY + '$COMMAND_DOCS');
    }

    async startBody(save_data, init_message, note) {
        this.bot = new AgentRecord();
        const link = new ClientLink(clientConfig());
        this.body = new ClientBody(link);
        this.runner = new TaskRunner(this.body, TASKS);
        this.driver = { name: this.name };
        this.outside = new OutsideAgents(this.runner, target => convertTarget('this tool', 'target', ANY_TARGET, target).error,
            { stop_file: `./bots/${this.name}/outside_stop.json` });
        link.on('agent', socket => this.outside.connect(socket));
        this.respondFunc = (from, message) => this.hear(from, message);
        if (note) this.bot.modes.behavior_log += note + '\n';

        this.runner.on('stopped', (reason, driver) => this._stopped(reason, driver));
        this.body.on('message', ({ text }) => this.hear('owner', text));
        this.body.on('stop', () => this.stopByOwner());
        this.body.on('resume', () => {
            this.resume().then(answer => answer && this.openChat(answer)).catch(err => console.error('Error resuming:', err));
        });
        this.body.on('connected', () => {
            console.log(`${this.name} is connected to the Minecraft client of ${this.body.player}.`);
            serverProxy.login();
        });
        this.body.on('disconnected', () => console.log('The Minecraft client disconnected. Waiting for it to come back.'));
        this.body.once('state', () => {
            this._begin(save_data, init_message).catch(err => console.error('Error starting the agent:', err));
        });

        try {
            await link.listen();
        } catch (error) {
            console.error(error.code === 'EADDRINUSE' ? `Port ${link.port} is in use. Is another bot with body "client" running? Only one can.` : error);
            process.exit(1);
        }
        console.log(`Waiting for the Minecraft client on 127.0.0.1:${link.port}...`);
        this._startUpdates();
    }

    async _begin(save_data, init_message) {
        if (this.no_brain) return;
        if (save_data?.self_prompt) {
            if (init_message) await this.history.add('system', init_message);
            await this.self_prompter.handleLoad(save_data.self_prompt, save_data.self_prompting_state);
        }
        if (save_data?.timers?.length) this.restoreTimers(save_data.timers);
        if (init_message) await this.handleMessage('system', init_message, 2);
    }

    _startUpdates() {
        let last = Date.now();
        setInterval(() => {
            const now = Date.now();
            this.self_prompter.update(now - last);
            if (!this.turns) this._letGo();
            last = now;
        }, 300);
    }

    // ---- control ----

    /** Gives the controls back when there is nothing more to do. Between the actions of one turn or goal they are kept. */
    _letGo() {
        if (this.turns || this.self_prompter.isActive() || !this.isIdle() || this.runner.driver !== this.driver) return;
        this.runner.release(this.driver).catch(err => console.error('Error giving control back:', err));
    }

    /** The owner took the controls back, stopped the bot, or left the world. */
    _stopped(reason, driver) {
        this.last_stopped = driver;
        this.halted = true;
        this.bot.interrupt_code = true;
        this.stopped_turn = this.turns > 0;
        if (this.self_prompter.isActive()) {
            this.stopped_goal = this.self_prompter.prompt;
            this.self_prompter.stop(false).catch(err => console.error('Error stopping the goal:', err));
        }
        const why = { input: 'The owner took the controls', disconnected: 'The Minecraft client disconnected', died: 'You died', left: 'The owner left the world' }[reason]
            ?? 'The owner stopped you';
        if (driver && driver !== this.driver) return console.log(`Stopped ${driver.name}: ${reason}.`);
        const task = this.runner.unfinished;
        this.bot.modes.behavior_log += `${why}${task ? ` while you were busy with ${task.name}, which is not finished` : ''}. You stay stopped until asked for something or told to resume.\n`;
        console.log(`Stopped: ${why}${task ? ` (during ${task.name})` : ''}.`);
    }

    /** The outside agent that has the body, if one has. */
    outsideDriver() {
        const { driver } = this.runner;
        return driver === this.driver ? null : driver;
    }

    stopByOwner() {
        // what the owner wrote just before, and has not been read yet, is stopped too
        clearTimeout(this.player_message_timer);
        this.player_message_timer = null;
        this.player_messages = [];
        this.runner.stop('command');
    }

    /**
     * Carries on after a stop: the action that was cut off starts again, then the goal or the conversation goes on.
     * @returns {Promise<string | undefined>} what to tell the owner, if there is something.
     */
    async resume() {
        if (this.outside.stopped && this.last_stopped && this.last_stopped !== this.driver) return this.outside.resumeByOwner();
        const outside_may_act = this.outside.allow();
        const task = this.runner.unfinished?.driver === this.driver ? this.runner.unfinished : null;
        const goal = this.stopped_goal;
        const had_turn = this.stopped_turn;
        this._allow();
        this.stopped_goal = null;
        this.stopped_turn = false;
        if (!task && !goal && !had_turn) return outside_may_act ? MAY_ACT : 'There is nothing to resume.';
        await this._turn(async () => {
            let result = '';
            if (task) {
                result = await this.runTask(task.name, task.params);
                if (result === undefined) { // stopped again
                    this.stopped_goal ??= goal;
                    return;
                }
            }
            const news = `The owner let you carry on.${task ? ` ${task.name} was done again from the start.\n${result}` : ''}`;
            if (goal) {
                await this.history.add('system', news);
                this.self_prompter.start(goal);
            } else {
                await this.handleMessage('system', news);
            }
        });
    }

    /** The owner asked the brain for something, so it may act again. */
    _allow() {
        this.halted = false;
        this.runner.allow();
    }

    async _turn(work) {
        this.turns++;
        try {
            return await work();
        } finally {
            this.turns--;
            this._letGo();
        }
    }

    requestInterrupt() {
        this.bot.interrupt_code = true;
        this.runner.interrupt(this.driver);
    }

    /**
     * Runs a task for a command.
     * @returns {Promise<string | undefined>} what came of it. Nothing when it was cut off, which ends the turn.
     */
    async runTask(name, params) {
        let result;
        await this.actions.runAction(`action:${name}`, async () => {
            if (!this.halted) result = await this.runner.run(name, params, this.driver);
        });
        if (result?.status === 'done' || result?.status === 'failed') return `Action output:\n${result.message}`;
    }

    // ---- talking ----

    /** Something the owner wrote, in the game or on the web page. It is a request, so the bot may act again. */
    hear(from, message) {
        if (!message) return;
        this.shut_up = false;
        console.log(this.name, 'received message from', from, ':', message);
        if (containsLegacyCommand(message) === '!stop') {
            this.runUserCommand(from, { commandName: '!stop' }).catch(err => console.error('Error stopping:', err));
            return;
        }
        this._allow();
        Promise.resolve(this.gatherMessage(from, message)).catch(err => console.error('Error handling message:', err));
    }

    handleMessage(source, message, max_responses = null) {
        // commands such as !stop need no model
        if (this.no_brain && (source === 'system' || !containsLegacyCommand(message))) return this._sayNoBrain();
        return this._turn(() => super.handleMessage(source, message, max_responses));
    }

    async _sayNoBrain() {
        if (this.self_prompter.isActive()) await this.self_prompter.stop(false);
        await this.openChat(`I have no brain of my own, so /bot cannot answer. ${this.no_brain} Talk to an agent you connected, such as Claude, in its own app, or set a model in the profile.`);
        return false;
    }

    /** Says what is wrong when the model failed, and what to do about it if that is known. */
    routeResponse(to_player, message, command = null) {
        if (message === BRAIN_FAILED) message = this.prompter.chat_model.problem ?? 'My model gave an error. The window mindcraft runs in shows it.';
        return super.routeResponse(to_player, message, command);
    }

    async runUserCommand(source, command, message = null) {
        // given by the owner it is the same as /bot stop. The model has it too, to end what it is doing itself
        if (command.commandName === '!stop' && !command.error) {
            this.stopByOwner();
            const answer = 'Stopped. /bot resume lets me carry on.';
            await this.openChat(answer);
            return answer;
        }
        this._allow();
        return this._turn(() => super.runUserCommand(source, command, message));
    }

    /** Replies go to the owner's own screen and the web page. Nothing the agent says is sent to the server. */
    async openChat(message, untranslated = '') {
        const text = [(await handleTranslation(message)).trim(), untranslated].filter(s => s).join(' ').replaceAll('\n', ' ');
        if (settings.speak) speak(message, this.prompter.profile.speak_model);
        if (settings.chat_ingame && this.body.link.connected) {
            const limit = settings.max_ingame_chat_chars;
            const shown = text.length > limit && limit > 0 ? text.substring(0, limit - 3) + '...' : text;
            this.body.say(`[${this.name}] ${shown}`).catch(err => console.error('Could not show a reply:', err.message));
        }
        sendOutputToServer(this.name, text);
    }

    // ---- for prompts and the web page ----

    /** What is in view, from the last moment. */
    recentView() {
        if (!this.last_view || Date.now() - this.last_view.at > VIEW_MS) this.last_view = { at: Date.now(), view: this.body.view() };
        return this.last_view.view;
    }

    getFullState() {
        const state = this.body.state;
        if (!state) return null;
        const thinking = this.prompting > 0;
        const outside = this.outsideDriver();
        const kind = !this.isIdle() || outside ? 'acting' : thinking ? 'thinking' : this.runner.stopped ? 'stopped' : 'idle';
        const current = { acting: outside ? `${outside.name}: ${this.runner.current?.name ?? 'thinking'}` : this.actions.currentActionLabel, thinking: 'Thinking', stopped: 'Stopped by the owner', idle: 'Idle' }[kind];
        return {
            name: this.name,
            gameplay: {
                position: { x: state.x, y: state.y, z: state.z },
                dimension: state.dimension,
                gamemode: state.gamemode,
                health: Math.round(state.health),
                hunger: state.food,
            },
            action: { current, kind, thinking, isIdle: this.isIdle() },
            modes: { summary: '', list: [] },
        };
    }

    async cleanKill(msg = 'Killing agent process...', code = 1) {
        this.history.add('system', msg).catch(() => {});
        await this.history.save();
        process.exit(code); // the mod lets go of everything when the connection drops
    }
}
