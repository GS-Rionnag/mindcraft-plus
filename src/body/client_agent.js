import { EventEmitter } from 'events';
import process from 'process';
import { Agent } from '../agent/agent.js';
import { commandExists, parseCommandBlock, replaceCommands } from '../agent/commands/index.js';
import { serverProxy, sendOutputToServer } from '../agent/mindserver_proxy.js';
import settings from '../agent/settings.js';
import { speak } from '../agent/speak.js';
import { useVersion } from '../utils/mcdata.js';
import { profileDefaults } from '../utils/profiles.js';
import { handleTranslation } from '../utils/translator.js';
import { ClientBody } from './client_body.js';
import { clientActions, clientQueries } from './client_commands.js';
import { ClientLink, clientConfig } from './client_link.js';
import { TASKS } from './skills/index.js';
import { TaskRunner } from './task_runner.js';

const GAME_DATA = '26.1'; // block, item and entity names of 26.1.2, to check commands against
const VIEW_MS = 1500; // how long a look at the surroundings serves, so that a prompt takes one and not two

const ABOUT_BODY = `You play through the owner's own Minecraft client, with their keyboard and mouse: the character you move is theirs.
Messages come from the owner, and your replies are shown only to them. They can take the controls back at any time, and then you stop until they ask for something.
You know only what is in view. What is behind you or behind other blocks you have not seen, so never claim to know it.
For now you can only look around and walk to things in sight. If asked for more, say that you cannot do it yet.
`;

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

/** The LLM agent, playing through the owner's Minecraft client and not mineflayer. One driver of a TaskRunner. */
export class ClientAgent extends Agent {
    async start(load_mem = false, init_message = null, note = null) {
        useVersion(GAME_DATA);
        replaceCommands(clientQueries(), clientActions());
        this.turns = 0; // prompts, and commands the owner gave, that are being worked on
        this.stopped_goal = null;
        this.stopped_turn = false;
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
        this.respondFunc = (from, message) => this.hear(from, message);
        if (note) this.bot.modes.behavior_log += note + '\n';

        this.runner.on('stopped', reason => this._stopped(reason));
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
        if (this.turns || this.self_prompter.isActive() || !this.isIdle() || !this.body.has_control) return;
        this.runner.release().catch(err => console.error('Error giving control back:', err));
    }

    /** The owner took the controls back, stopped the bot, or left the world. */
    _stopped(reason) {
        this.bot.interrupt_code = true;
        this.stopped_turn = this.turns > 0;
        if (this.self_prompter.isActive()) {
            this.stopped_goal = this.self_prompter.prompt;
            this.self_prompter.stop(false).catch(err => console.error('Error stopping the goal:', err));
        }
        const why = { input: 'The owner took the controls', disconnected: 'The Minecraft client disconnected', died: 'You died', left: 'The owner left the world' }[reason]
            ?? 'The owner stopped you';
        const task = this.runner.unfinished;
        this.bot.modes.behavior_log += `${why}${task ? ` while you were busy with ${task.name}, which is not finished` : ''}. You stay stopped until asked for something or told to resume.\n`;
        console.log(`Stopped: ${why}${task ? ` (during ${task.name})` : ''}.`);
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
        const task = this.runner.unfinished;
        const goal = this.stopped_goal;
        const had_turn = this.stopped_turn;
        this.runner.allow();
        this.stopped_goal = null;
        this.stopped_turn = false;
        if (!task && !goal && !had_turn) return 'There is nothing to resume.';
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
        this.runner.interrupt();
    }

    /**
     * Runs a task for a command.
     * @returns {Promise<string | undefined>} what came of it. Nothing when it was cut off, which ends the turn.
     */
    async runTask(name, params) {
        let result;
        await this.actions.runAction(`action:${name}`, async () => { result = await this.runner.run(name, params); });
        if (result?.status === 'done' || result?.status === 'failed') return `Action output:\n${result.message}`;
    }

    // ---- talking ----

    /** Something the owner wrote, in the game or on the web page. It is a request, so the bot may act again. */
    hear(from, message) {
        if (!message) return;
        this.shut_up = false;
        this.runner.allow();
        console.log(this.name, 'received message from', from, ':', message);
        Promise.resolve(this.gatherMessage(from, message)).catch(err => console.error('Error handling message:', err));
    }

    handleMessage(source, message, max_responses = null) {
        return this._turn(() => super.handleMessage(source, message, max_responses));
    }

    runUserCommand(source, command, message = null) {
        this.runner.allow();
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
        const kind = !this.isIdle() ? 'acting' : thinking ? 'thinking' : this.runner.stopped ? 'stopped' : 'idle';
        const current = { acting: this.actions.currentActionLabel, thinking: 'Thinking', stopped: 'Stopped by the owner', idle: 'Idle' }[kind];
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
