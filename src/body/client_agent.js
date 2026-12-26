import { AsyncLocalStorage } from 'async_hooks';
import { EventEmitter } from 'events';
import process from 'process';
import { Agent } from '../agent/agent.js';
import { commandExists, containsLegacyCommand, replaceCommands } from '../agent/commands/index.js';
import { TARGET_FIELDS, convertTarget, targetParam } from '../agent/commands/target.js';
import { serverProxy, sendOutputToServer } from '../agent/mindserver_proxy.js';
import { SelfPrompter } from '../agent/self_prompter.js';
import settings from '../agent/settings.js';
import { speak } from '../agent/speak.js';
import { createModel, selectAPI } from '../models/_model_map.js';
import { isCreature, useVersion } from '../utils/mcdata.js';
import { profileDefaults } from '../utils/profiles.js';
import { handleTranslation } from '../utils/translator.js';
import { getReady } from './calm/calm_walk.js';
import { styleNames } from './calm/style.js';
import { ClientBody } from './client_body.js';
import { clientActions, clientQueries, endedByStop } from './client_commands.js';
import { ClientLink, clientConfig } from './client_link.js';
import { ClientModes, Reflexes } from './reflexes.js';
import { KeptStops } from './kept_stops.js';
import { Meetings } from './meetings.js';
import { Asker } from './question.js';
import { asksToHarm, nameIn, ordersHelp } from './orders.js';
import { Mind, SeeAllFolder, divertConsole } from './minds.js';
import { MAY_ACT, OutsideAgents } from './outside_agents.js';
import { Notebook } from './remember/notebook.js';
import { TOLD_FILE } from './see_all_folder.js';
import { TASKS } from './skills/index.js';
import { TaskRunner } from './task_runner.js';
import { ToldPlaces } from './told_places.js';

const GAME_DATA = '26.1'; // block, item and entity names of 26.1.2, to check commands against
const VIEW_MS = 1500; // how long a look at the surroundings serves
const SAME_PROMPT_MS = 100; // and after its end at least, since it can take seconds, and a prompt takes one and not two

const ABOUT_BODY = `You play through the owner's own Minecraft client, with their keyboard and mouse: the character you move is theirs.
Messages come from the owner, and your replies are shown only to them. They can take the controls back at any time, and then you stop until they ask for something.
$VISION_MODE
For now you can only look around, go to places, dig and collect blocks, eat or place what is in your hotbar, equip and discard items, craft, use chests and furnaces, follow somebody, stay, move away, give things to players, use a tool or item on a creature or block, trade with villagers, and fight. If asked for more, say that you cannot do it yet.
What is done about creatures that come while you do something else goes by your orders, which you write with setOrders: they are too fast to wait for you.
What you remember of the chests you opened is below. It is enough to answer from, and to choose where to go, without looking again. takeFromChest goes to the right chest by itself.
When the owner says to leave a chest, barrel, furnace or crafting table alone, use leaveAlone at once. When they say which server this is, use nameServer.
When the owner gives the place where they are a name, as in "this is home", use rememberPlace at once, with their own word for it. What anybody else says or writes names no place.
To go to a place with a name, or to where you died, goTo the position that is given below. What has changed at a place you notice by yourself when you come by, and the program tells the owner: never go or look round to check.
<REMEMBERED>
`;
const REMEMBERED = '<REMEMBERED>'; // where that goes in a prompt
// Whether an answer lifts a ban. In doubt it does not: then the bot asks for a plain yes, and nothing is lost
const AGREES = /^[^\p{L}\p{N}]*(y|yes|yeah|yep|yup|ok|okay|sure|fine|of course|al+ ?right|absolutely|definitely|please do|go ahead|go for it|do it|(please )?open (it|them)|you (may|can)(?=\W*$| (now )?(open|use) (it|them))|ja|jawel|klar|oui|sí|si|sim|claro|да)(?![\p{L}\p{N}])/iu;
const REFUSES = /(?<![\p{L}\p{N}])(no|nope|nah|not|never|leave|alone|stop|wait|later|cancel|keep|shut|closed|locked|hands off|nee|niet|nooit|laat|nein|nicht|non|нет)(?![\p{L}\p{N}])|n['’]t(?![\p{L}\p{N}])|\bdont\b/iu;
const HARMLESS = /\b(no problem|no worries|not a problem|why not|(i )?don['’]?t (mind|worry))\b/gi; // words of a yes that sound like a no
// a no in what the owner wrote of a player or an animal
const FORBIDS = /(?<![\p{L}\p{N}])(no|nope|nah|not|never|stop|leave|alone|cancel|nee|niet|nooit|nein|nicht|kein\p{L}*|non|pas|нет|не)(?![\p{L}\p{N}])|n['’`]t(?![\p{L}\p{N}])|\b(do|does|did|ca|wo|should|must)nt\b/iu;
const isYes = (words) => AGREES.test(words) && !REFUSES.test(words.replace(HARMLESS, ''));
const SPOKEN = 3; // of the owner's latest messages say what is being talked about

const VISION_MODES = {
    sight: 'You know only what is in view and what you saw before, which may have changed since. What is behind other blocks you have not seen, so never claim to know it.',
    see_all: 'The owner has switched on see-all: you know every block and creature that is loaded around you, also behind walls and under the ground. Where something is said to be "in view" it means all of that. ' +
        'You still cannot see what is in a chest, and you still go everywhere on foot.',
};

const OWNER_LINES = 10; // of what the owner wrote last, in which a player to attack has to be named
const ORDERS_ASKED = 2; // times, when the first answer cannot be read
const BRAIN_FAILED = 'My brain disconnected, try again.'; // what every provider in src/models answers when it fails
const ANY_TARGET = targetParam({ accepts: TARGET_FIELDS, description: '' });

const ORDERS_PROMPT = (offered) => `You play Minecraft in survival through somebody's own game. Creatures come while you do a job, too fast for you to be asked each time.
So write down now what is to be done about them. It is yours to weigh: time, health, what the owner wants, and what comes after.
${ordersHelp(offered)}

Answer with the orders and nothing else, or with "none" if you want none.`;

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

// what the shared agent code keeps on a mineflayer bot. It holds no part of the game
class AgentRecord extends EventEmitter {
    constructor(modes, shares) {
        super();
        this.output = '';
        this.interrupt_code = false;
        this.modes = new ClientModes(modes, shares);
    }
}

/**
 * The LLM agent, playing through the owner's Minecraft client and not mineflayer. One driver of a TaskRunner: the others
 * are OutsideAgents, which it lets in. Without a model it is there for them only, and says so when the owner talks to it.
 *
 * One rule decides whether the brain may act. Every stop ends the period it comes in, and only the owner's next request
 * or /bot resume begins another. Whatever is begun, such as a turn, a command, a goal or a timer, belongs to the period it
 * was begun in, and can do nothing once that is over: not when the model answers late, and not when a new period has
 * begun since. So nothing has to be found and ended for a stop to hold.
 *
 * A period also belongs to a mind (minds.js), of which there is another for see-all. What the brain knows is in the mind
 * the asking code was begun in, so nothing carries over when the owner switches the vision mode.
 */
export class ClientAgent extends Agent {
    async start(load_mem = false, init_message = null, note = null) {
        useVersion(GAME_DATA);
        replaceCommands(endedByStop(clientQueries()), endedByStop(clientActions()));
        this.last_stopped = null; // the driver the owner stopped last
        this.load_mem = load_mem;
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
        this.bot = new AgentRecord(this.prompter.getInitModes());
        const link = new ClientLink(clientConfig());
        // not in bots/, where loading an older session deletes what is newer
        this.body = new ClientBody(link, new Notebook(`./memories/${this.name}`, undefined, './memories'));
        this.body.calm = settings.client_walk === 'calm' ? {} : styleNames().includes(settings.client_walk) ? { style: settings.client_walk } : false;
        if (this.body.calm) getReady();
        this.runner = new TaskRunner(this.body, TASKS, new Reflexes(this.body, this.bot.modes));
        this.runner.on('reflex', (text, driver) => {
            if (driver === this.driver) this.bot.modes.behavior_log += text + '\n';
        });
        this.driver = { name: this.name };
        const { quick_model } = this.prompter;
        this.asker = quick_model && new Asker((system, text) => quick_model.sendRequest([{ role: 'user', content: text }], system), {
            per_hour: settings.creature_questions_per_hour ?? 120,
            forget: () => quick_model.close?.(),
            tell: text => {
                console.log(text);
                this.body.say(text).catch(err => console.error('Could not tell the owner about the quick model:', err.message));
            },
        });
        this.meetings = new Meetings(this.runner, {
            asker: this.asker,
            said: () => this._mindNow().owner_wrote ?? [],
            isKind: isCreature,
            spent: words => this.wordSpent(words),
            folder: `./bots/${this.name}`,
            keep: settings.load_memory,
            show: line => {
                if (settings.show_creature_choices) this.body.say(line).catch(err => console.error('Could not show a choice:', err.message));
            },
        });
        this.kept = new KeptStops(`./bots/${this.name}/stopped.json`);
        this.outside = new OutsideAgents(this.runner, target => convertTarget('this tool', 'target', ANY_TARGET, target).error,
            { kept: this.kept, told: new ToldPlaces(`./bots/${this.name}/${TOLD_FILE}`), meetings: this.meetings, ownerSaid: word => this.ownerNamed(word) });
        this._startPeriods();
        this._startMinds(new SeeAllFolder(`./bots/${this.name}`));
        this.start_with = { save_data, init_message };
        this._tellRemembered();
        link.on('agent', socket => this.outside.connect(socket));
        this.respondFunc = (from, message) => this.hear(from, message);
        if (note) this.bot.modes.behavior_log += note + '\n';

        this.body.on('message', ({ text }) => this.hear('owner', text));
        this.body.on('stop', () => this.stopByOwner());
        this.body.on('resume', () => {
            this.resume().then(answer => answer && this.openChat(answer)).catch(err => console.error('Error resuming:', err));
        });
        this.body.on('connected', () => {
            this._announce(`${this.name} is connected to the Minecraft client of ${this.body.player}.`);
            serverProxy.login();
        });
        this.body.on('disconnected', () => this._announce('The Minecraft client disconnected. Waiting for it to come back.'));
        this.body.once('state', () => {
            const { save_data, init_message } = this.start_with;
            this.start_with = null;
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
        if (!this.body.sees_all) { // left by a process that ended in see-all, which is over
            const note = this.see_all?.remove();
            if (note && save_data) await this.history.add('system', note);
        }
        if (this.no_brain) return;
        if (!this.period) { // it was stopped before the restart. What the memory says was going on was ended by that
            this.cut.goal ??= save_data?.self_prompt ?? null;
            if (init_message) this.bot.modes.behavior_log += init_message + '\n';
            console.log('Still stopped from before the restart.');
            return;
        }
        await this._turn(() => this._carryOn(save_data, init_message));
    }

    async _carryOn(save_data, init_message) {
        if (save_data?.self_prompt) {
            if (init_message) await this.history.add('system', init_message);
            if (!this.mayAct()) return;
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
            this._letGo();
            this._tellNews();
            last = now;
        }, 300);
    }

    // ---- what it remembers ----

    /** Has each prompt say what is remembered of what is being talked about. */
    _tellRemembered() {
        const { prompter } = this;
        const fill = prompter.replaceStrings.bind(prompter);
        prompter.replaceStrings = async (prompt, messages, ...rest) => {
            const text = await fill(prompt, messages, ...rest);
            // last, so that nothing in the owner's words is taken for a placeholder
            return text.replace(REMEMBERED, () => this.remembered(messages ?? []));
        };
    }

    remembered(messages) {
        const spoken = messages.filter(({ role }) => role === 'user').slice(-SPOKEN).map(({ content }) => content);
        if (this.self_prompter.isActive()) spoken.push(this.self_prompter.prompt);
        return this.body.notes.lines(this.body.state, spoken.join('\n'));
    }

    /** Says to the owner what the notes have to say, once they are there to read it. */
    _tellNews() {
        const { news } = this.body.notes;
        while (this.body.state && news.length) this.openChat(news.shift()).catch(err => console.error('Error telling the owner:', err));
    }

    /** What the owner said to begin the turn that asks, word for word, or null when they did not begin it. */
    ownersWords() {
        return this.for_goal.getStore()?.words ?? null;
    }

    /** The state of the body when they said it. They may have walked on while the model was thinking. */
    ownerWas() {
        return this.for_goal.getStore()?.from ?? this.body.state;
    }

    /** The same, and in a turn of a goal what they said last: with a goal going on, the turn they began is over after one answer. */
    latestWords() {
        return this.ownersWords() ?? (this.for_goal.getStore()?.goal ? this.last_words : null);
    }

    /** Whether the owner gave the command that runs themselves, typed or picked on the web page, and not the model. */
    ownerDidIt() {
        return this.for_goal.getStore()?.by_hand === true;
    }

    // ---- control ----

    _startPeriods() {
        const stopped = this.kept.get('brain');
        this.period = stopped ? null : this._newPeriod(); // turns: the prompts, and commands the owner gave, being worked on. Null while stopped
        this.begun = new AsyncLocalStorage(); // the period in which the code that asks was begun
        this.heard = []; // what the owner said and was not begun to be answered: {message, from}
        this.last_words = null; // what they said last, for a ban that takes the model a look first
        this.lift = { asked: new Set(), answered: new Set(), told: false }; // the blocks of which the owner was asked whether they may be opened, those their latest message said yes to, and whether they were told that it takes a yes
        this.for_goal = new AsyncLocalStorage(); // {goal, next, words, from}: the SelfPrompter a turn was begun by, null when it was not a goal, the one after it when the turn itself ended the goal, what the owner said when they began it, and the state of the body then
        this.cut = { task: null, goal: null, turn: false, ...stopped }; // what a stop cut off, for /bot resume
        this.runner.on('stopped', (reason, driver) => this._stopped(reason, driver));

        // an answer the model gives too late is dropped as a whole, so that it does not remember doing what it did not
        const { prompter } = this;
        const ask = prompter.promptConvo.bind(prompter);
        prompter.promptConvo = async (messages) => {
            const answer = this.mayAct() ? await ask(messages) : '';
            return this.mayAct() ? answer : '';
        };
    }

    /**
     * Whether the code that asks was begun in the period that is going on, and if a goal began it, for the goal there is now.
     * Timers too count from where they were set.
     */
    mayAct() {
        const period = this.begun.getStore() ?? this.period;
        return period !== null && period === this.period && this._goalGoesOn();
    }

    /** Without this a turn of an old goal went on beside the new one, and the two cut off each other's tasks. */
    _goalGoesOn() {
        const { goal, next } = this.for_goal.getStore() ?? {};
        if (!goal || goal === this.self_prompter) return true;
        // a model that ends its own goal can still say so, until there is another goal or the owner ends it too
        return next === this.self_prompter && !next.isActive();
    }

    _newPeriod() {
        return { turns: 0, mind: this._mindNow() };
    }

    /** What the brain could go on with after a stop, for a restart. What see-all knows of that stays in its folder. */
    _keepStop(stop) {
        (this.mind.kept ?? this.kept).set('brain', stop);
    }

    /** The owner asked the brain for something, so it may act again. @returns {Object} the period that is for. */
    _open() {
        this.period ??= this._newPeriod();
        this._keepStop(null);
        this.runner.allow();
        return this.period;
    }

    /** Works on something for a period, or not at all when that is over. */
    async _turn(work, period = this.begun.getStore() ?? this.period) {
        if (!period || period !== this.period) return false;
        period.turns++;
        try {
            return await this.begun.run(period, work);
        } finally {
            period.turns--;
            this._letGo();
        }
    }

    /** Gives the controls back when there is nothing more to do. Between the actions of one turn or goal they are kept. */
    _letGo() {
        if (this.period?.turns || this.self_prompter.isActive() || !this.isIdle() || this.runner.driver !== this.driver) return;
        this.runner.release(this.driver).catch(err => console.error('Error giving control back:', err));
    }

    /** The owner took the controls back, stopped the bot, or left the world. */
    _stopped(reason, driver) {
        this.last_stopped = driver;
        this.bot.interrupt_code = true;
        if (this.period) this._endPeriod();
        const why = { input: 'The owner took the controls', disconnected: 'The Minecraft client disconnected', died: 'You died', left: 'The owner left the world' }[reason]
            ?? 'The owner stopped you';
        if (driver && driver !== this.driver) return console.log(`Stopped ${driver.name}: ${reason}.`);
        const { task } = this.cut;
        this.bot.modes.behavior_log += `${why}${task ? ` while you were busy with ${task.name}, which is not finished` : ''}. You stay stopped until asked for something or told to resume.\n`;
        console.log(`Stopped: ${why}${task ? ` (during ${task.name})` : ''}.`);
    }

    _endPeriod() {
        const { unfinished } = this.runner;
        const goal = this.self_prompter.isActive() ? this.self_prompter.prompt : this.cut.goal;
        this.cut = { task: unfinished?.driver === this.driver ? unfinished : null, goal, turn: this.period.turns > 0 };
        this.period = null;
        this._keepStop({ goal, turn: this.cut.turn || !!this.cut.task });

        // none of these could act any more. They are ended so that they do not ask the model for nothing, or take the
        // place of new ones
        if (this.self_prompter.isActive()) this._dropGoal(false);
        clearTimeout(this.player_message_timer);
        this.player_message_timer = null;
        this.player_messages = [];
        this.heard = [];
        for (const timer of this.timers) clearTimeout(timer.handle);
        if (this.timers.length) this.bot.modes.behavior_log += `The timers you had set are gone: ${this.timers.map(({ message }) => `"${message}"`).join(', ')}.\n`;
        this.timers = [];
    }

    // ---- the vision mode ----

    /** The mind of the code that asks, or for code nobody began, such as a request of the web page, the one that is on. */
    _mindNow() {
        return this.begun?.getStore()?.mind ?? (this.mind ??= new Mind());
    }

    /** Has the shared code, which knows nothing of minds, keep to them. */
    _startMinds(folder) {
        this.see_all = folder;
        this.sight_mind = this.mind;
        this.mind.tie(this.history, this);
        this.body.on('vision', ({ see_all, id }) => this._visionChanged(see_all, id));
        this.runner.on('ran', (name, by) => { if (this.body.sees_all && by !== 'vision') this.see_all.ran(name); });

        divertConsole(() => this._mindNow(), folder);
        process.on('uncaughtException', error => { // Node would print it, wherever it came from
            console.error(error);
            if (this._mindNow().see_all) process.stderr.write(`The agent crashed while see-all was on. What happened is in ${folder.path}/output.log until that ends.\n`);
            process.exit(1);
        });

        const { prompter } = this;
        const { conversing } = prompter.profile;
        Object.defineProperty(prompter.profile, 'conversing', { enumerable: true, get: () => conversing.replace('$VISION_MODE', this._mindNow().see_all ? VISION_MODES.see_all : VISION_MODES.sight) });
        Object.defineProperty(prompter, 'last_system_prompt', { get: () => this._mindNow().system_prompt, set: prompt => { this._mindNow().system_prompt = prompt; } });
        const { chat_model } = prompter;
        const send = chat_model.sendRequest.bind(chat_model);
        chat_model.sendRequest = (...args) => this._mindNow().gone ? Promise.resolve('') : send(...args);
        const saveLog = prompter._saveLog.bind(prompter);
        prompter._saveLog = (...args) => this._mindNow().see_all ? Promise.resolve() : saveLog(...args); // its files would outlast see-all
    }

    /** The owner switched the mode. The runner has ended the task by now, and the mod has given back the controls. */
    _visionChanged(see_all, id) {
        const goes_on = this.period !== null;
        // what this begins and ends later is still the business of the mind that is left
        this.begun.run({ turns: 0, mind: this.mind }, () => this._leaveMind());
        if (see_all) this._enterSeeAll(id, goes_on);
        else this._backToSight(goes_on);
    }

    /** Ends what the brain is doing, and keeps what sight will go on with. */
    _leaveMind() {
        const { mind } = this;
        if (mind.see_all && this.runner.current) this.see_all.ran(this.runner.current.name);
        const { save_data } = this.start_with ?? {};
        const on = mind.self_prompter.isActive();
        // what the owner said just now and nobody has answered is part of the conversation all the same
        for (const { source, message } of mind.player_messages) mind.history.add(source, message).catch(err => console.error('Error adding a message:', err));
        clearTimeout(mind.player_message_timer);
        mind.player_message_timer = null;
        mind.player_messages = [];
        mind.last_view = null;
        for (const timer of mind.timers) clearTimeout(timer.handle);
        mind.parked = {
            goal: on ? mind.self_prompter.prompt : save_data?.self_prompt ?? null,
            goes_on: on || !!save_data?.self_prompt && save_data.self_prompting_state === 1,
            timers: save_data?.timers ?? mind.timers.map(({ seconds, message, at }) => ({ seconds, message, at })),
            stopped: this.period === null,
            turn: this.period?.turns > 0,
        };
        mind.timers = [];
        if (on) this._dropGoal(false);
        this.period = null;
        mind.history.save().catch(err => console.error('Error saving the memory:', err));
        if (mind.see_all) mind.kept.close();
    }

    _enterSeeAll(id, goes_on) {
        const old = this.mind.see_all ? this.mind : null; // of a game that was started anew
        const { mind, known } = this.see_all.open(id, this, this.load_mem || !this.start_with);
        if (old) old.gone = true;
        this.mind = mind;
        mind.bot = new AgentRecord(undefined, this.sight_mind.bot.modes); // one switch: the reflexes know of no minds
        const stopped = mind.kept.get('brain');
        mind.cut = { task: null, goal: null, turn: false, ...stopped };
        this.period = goes_on && !stopped ? this._newPeriod() : null;
        const save_data = known ? mind.history.load() : null;
        if (this.start_with) this.start_with.save_data = save_data;
        if (!known) mind.bot.modes.behavior_log += 'The owner has just switched on see-all, and this conversation begins with it.\n';
        this._announce(`The owner has see-all on. Until that ends, what happens is written to ${this.see_all.path}/output.log and not here.`);
    }

    _backToSight(goes_on) {
        const { mind: left, sight_mind: mind } = this;
        left.gone = true;
        this.mind = mind; // first, so that the owner reads it when something could not be deleted
        const note = this.see_all.remove();
        const { goal, goes_on: goal_goes_on, timers, stopped, turn } = mind.parked;
        mind.parked = null;
        if (this.start_with) { // no world was entered yet, and what is in there to go on with is see-all's
            this.start_with.save_data = null;
            if (stopped) mind.cut.goal ??= goal;
        }
        if (note) mind.history.add('system', note + (turn ? ' What you were doing for the owner before that was cut off by it, and is not finished.' : '')).catch(err => console.error('Error adding a note:', err));
        if (!stopped) mind.cut = { task: null, goal: null, turn };
        if (goes_on && !stopped) {
            this.period = this._newPeriod();
            this.begun.run(this.period, () => {
                if (timers.length) this.restoreTimers(timers);
                if (goal_goes_on) this.setGoal(goal);
            });
        } else if (!stopped) { // the owner stopped the bot since. That holds here too
            mind.cut.goal = goal_goes_on ? goal : null;
            this._keepStop({ goal: mind.cut.goal, turn });
            if (timers.length) mind.bot.modes.behavior_log += `The timers you had set are gone: ${timers.map(({ message }) => `"${message}"`).join(', ')}.\n`;
        }
        mind.history.save().catch(err => console.error('Error saving the memory:', err));
        console.log('Back to sight.');
    }

    /** Prints a line in the window in either mode. Only for what tells nothing of the world. */
    _announce(text) {
        this.begun.run({ turns: 0, mind: this.sight_mind }, () => console.log(text));
    }

    /** The owner wants sight again, on the web page. Nothing here can switch the other way. */
    async switchToSight() {
        await this.body.backToSight();
    }

    // ---- the goal ----

    /** Stops the goal. Its loop ends only when the model has answered, and so the next goal gets a loop of its own. */
    _dropGoal(stop_action) {
        const dropped = this.self_prompter;
        this.self_prompter = new SelfPrompter(this);
        dropped.stop(stop_action).catch(err => console.error('Error stopping the goal:', err));
    }

    setGoal(prompt) {
        this.cut.goal = null; // this one takes the place of the one that was stopped
        this.self_prompter.start(prompt);
    }

    /** Ends the goal for good, also one that was stopped and waits for /bot resume. */
    endGoal() {
        // what was cut off with it was done for it
        if (this.cut.goal) this.cut = { task: null, goal: null, turn: false };
        this._dropGoal(true);
        const turn = this.for_goal.getStore();
        if (turn?.goal) turn.next = this.self_prompter;
        this._saveWithoutGoal();
        return 'Self-prompting stopped.';
    }

    shutUp() {
        super.shutUp();
        this._dropGoal(false);
        this._saveWithoutGoal();
    }

    /** So that the goal does not come back if the process crashes before the memory is saved again. */
    _saveWithoutGoal() {
        this.history.save().catch(err => console.error('Error saving the memory:', err));
    }

    /** The outside agent that has the body, if one has. */
    outsideDriver() {
        const { driver } = this.runner;
        return driver === this.driver ? null : driver;
    }

    stopByOwner() {
        this.runner.stop('command');
    }

    /**
     * Carries on after a stop: the action that was cut off starts again, then the goal or the conversation goes on.
     * @returns {Promise<string | undefined>} what to tell the owner, if there is something.
     */
    async resume() {
        if (this.outside.stopped && this.last_stopped && this.last_stopped !== this.driver) return this.outside.resumeByOwner();
        const outside_may_act = this.outside.allow();
        const { task, goal, turn } = this.cut;
        const period = this._open();
        this.cut = { task: null, goal, turn: false }; // the goal stays until it goes on
        if (!task && !goal && !turn) return outside_may_act ? MAY_ACT : 'There is nothing to resume.';
        await this._turn(async () => {
            let result = '';
            if (task) {
                result = await this.runTask(task.name, task.params);
                if (result === undefined) return; // cut off again
            }
            const news = `The owner let you carry on.${task ? ` ${task.name} was done again from the start.\n${result}` : ''}`;
            if (goal) {
                await this.history.add('system', news);
                // it may have been ended, or given another in its place, while the task was done again
                if (this.mayAct() && this.cut.goal === goal) this.setGoal(goal);
            } else {
                await this.handleMessage('system', news);
            }
        }, period);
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
            if (!this.mayAct()) return;
            this.cut.task = null; // it does something else now
            this._askForOrders(name, params);
            result = await this.runner.run(name, params, this.driver);
            // following somebody is over when something else is wanted, and not after the usual 10 minutes
        }, TASKS[name]?.lasts ? { timeout: -1 } : {});
        if (result?.status === 'interrupted' && result.by === 'owner' && result.message) this.bot.modes.behavior_log += `What ${name} did until then: ${result.message}\n`;
        if (result?.status === 'done' || result?.status === 'failed') return `Action output:\n${result.message}`;
    }

    // ---- orders for creatures ----

    /** @returns {string} what to tell whoever wrote them. */
    writeOrders(text) {
        return this.meetings.write(this.name, text, word => this.ownerNamed(word)).text;
    }

    /** Asks the model once for its orders, beside what it does, which does not wait for that. Until it has answered there are none. */
    _askForOrders(name, params) {
        const { meetings, period } = this;
        if (!meetings?.mayAsk(this.name) || this.no_brain) return;
        meetings.asked(this.name);
        const again = () => meetings.asked(this.name, false); // no answer came of it, so the next task asks
        this._ordersOf(`${name} ${JSON.stringify(params)}`, period).then(answered => answered || again()).catch(err => {
            console.error('Error asking for orders:', err.message);
            again();
        });
    }

    /** @returns {Promise<boolean>} false when the question got no answer that counts. */
    async _ordersOf(job, period) {
        const { meetings } = this;
        const { items } = await this.body.inventory();
        const { health, food } = this.body.state;
        const has = (slots) => items.filter(({ slot }) => slots(slot)).map(({ name, count }) => count > 1 ? `${count} ${name}` : name).join(', ') || 'nothing';
        const before = meetings.book.orders.get(this.name);
        let question = `You have just begun with: ${job}. It goes on while you answer.\n${this.self_prompter?.isActive?.() ? `Your goal: "${this.self_prompter.prompt}".\n` : ''}` +
            `The owner wrote last: ${(this._mindNow().owner_wrote ?? []).slice(-3).map(line => JSON.stringify(line)).join(', ') || 'nothing'}.\n` +
            `You have ${Math.round(health)} of 20 health and ${food} of 20 hunger. You wear: ${has(slot => slot >= 36 && slot < 40)}. In your off hand: ${has(slot => slot === 40)}. In your hotbar: ${has(slot => slot < 9)}.\n` +
            'Write your orders.';
        for (let i = 0; i < ORDERS_ASKED; i++) {
            const answer = await this.prompter.promptBeside(ORDERS_PROMPT(meetings.offered), question, 'orders');
            if (!answer || answer === BRAIN_FAILED || this.period !== period) return false;
            if (meetings.book.orders.get(this.name) !== before) return true; // it has written some itself meanwhile
            const { ok, text } = meetings.write(this.name, answer, word => this.ownerNamed(word));
            console.log(`Orders for creatures from the model:\n${answer}\n${text}`);
            if (ok) {
                this.bot.modes.behavior_log += `${text}\n`;
                return true;
            }
            question += `\n\nYou wrote:\n${answer}\n\n${text}\nWrite all of them again.`;
        }
        this.bot.modes.behavior_log += 'The orders for creatures you wrote could not be read, so there are none. Write them with setOrders.\n';
        return true;
    }

    // ---- talking ----

    /** Something the owner wrote, in the game or on the web page. It is a request, so the bot may act again. */
    hear(from, message) {
        if (!message) return;
        this.shut_up = false;
        console.log(this.name, 'received message from', from, ':', message);
        this.owner_wrote = [...this.owner_wrote ?? [], message].slice(-OWNER_LINES);
        const mind = this._mindNow();
        mind.owner_wrote = [...mind.owner_wrote ?? [], message].slice(-OWNER_LINES); // for what is quoted, which stays in the mode it was written in
        if (containsLegacyCommand(message) === '!stop') {
            this.runUserCommand(from, { commandName: '!stop' }).catch(err => console.error('Error stopping:', err));
            return;
        }
        this.heard.push({ message, from: this.body.state });
        Promise.resolve(this.begun.run(this._open(), () => this.gatherMessage(from, message))).catch(err => console.error('Error handling message:', err));
    }

    /** An order the owner gave their word for was for one job, and that is over: for another they have to say it again. */
    wordSpent(words) {
        this.owner_wrote = (this.owner_wrote ?? []).filter(line => !words.some(word => nameIn(word).test(line)));
    }

    /**
     * Whether the owner asked lately for an attack on a player, or on another they have to decide about, and wrote no line with a no in it then
     * or since. "Go to Steve" asks for none, and "don't hit my pets" for the opposite. The model alone does not decide to attack somebody:
     * what it reads from other players could talk it into that.
     */
    ownerNamed(player) {
        if (!/[\p{L}\p{N}]/u.test(player)) return false;
        const lines = this.owner_wrote ?? [];
        return lines.slice(lines.findLastIndex(line => FORBIDS.test(line.replace(HARMLESS, ''))) + 1).some(line => asksToHarm(line, player));
    }

    handleMessage(source, message, max_responses = null) {
        // commands such as !stop need no model
        if (this.no_brain && (source === 'system' || !containsLegacyCommand(message))) return this._sayNoBrain();
        // several that came at once are answered together
        const last = source === 'system' ? -1 : this.heard.findLastIndex(heard => heard.message === message);
        const heard = last < 0 ? [] : this.heard.splice(0, last + 1);
        const words = last < 0 ? null : heard.map(({ message }) => message).join(' ');
        if (words !== null) {
            this.last_words = words;
            this._hearAnswer(heard.map(({ message }) => message));
        }
        // only the goal's loop asks without a limit
        return this.for_goal.run({ goal: max_responses === -1 ? this.self_prompter : null, next: null, words, from: heard.at(-1)?.from }, () => this._turn(() => super.handleMessage(source, message, max_responses)));
    }

    /** Whether what the owner wrote lifts the bans they were asked about. If it is no clear yes they are told once what is. */
    _hearAnswer(heard) {
        const { asked, told } = this.lift;
        const yes = heard.some(isYes) && !heard.some(words => REFUSES.test(words.replace(HARMLESS, '')));
        const tell = !yes && !told && asked.size > 0;
        // the question stands for one message more when they are told
        this.lift = { asked: tell ? asked : new Set(), answered: yes ? asked : new Set(), told: tell };
        if (tell) this.openChat('It stays shut. Say "yes" if I may open it.').catch(err => console.error('Error telling the owner:', err));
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
        const given = this.for_goal.getStore();
        const by_hand = message === null || !!given?.words; // what the owner typed comes by handleMessage, and has their words
        const period = this._open();
        const result = await this.for_goal.run({ goal: null, next: null, ...given, words: given?.words ?? (by_hand ? 'picked on the web page' : null), by_hand },
            () => this._turn(() => super.runUserCommand(source, command, message), period));
        return period.mind === this.mind ? result : 'The vision mode was switched in the meantime.';
    }

    /** Replies go to the owner's own screen and the web page. Nothing the agent says is sent to the server. */
    async openChat(message, untranslated = '') {
        const mind = this._mindNow();
        const text = [(await handleTranslation(message)).trim(), untranslated].filter(s => s).join(' ').replaceAll('\n', ' ');
        if (mind !== this.mind) return; // what was thought in the other vision mode is not said in this one
        if (settings.speak) speak(message, this.prompter.profile.speak_model);
        if (settings.chat_ingame && this.body.link.connected) {
            const limit = settings.max_ingame_chat_chars;
            const shown = text.length > limit && limit > 0 ? text.substring(0, limit - 3) + '...' : text;
            this.body.say(`[${this.name}] ${shown}`).catch(err => console.error('Could not show a reply:', err.message));
        }
        sendOutputToServer(this.name, text, !mind.see_all);
    }

    // ---- for prompts and the web page ----

    /** What is in view, from the last moment. */
    recentView() {
        const { at, ended } = this.last_view ?? { at: 0, ended: 0 };
        // while one is under way there is no second. An owner who asked for something waited twice as long for the bot
        if (Date.now() > Math.max(at + VIEW_MS, ended + SAME_PROMPT_MS)) {
            const look = this.last_view = { at: Date.now(), ended: Infinity, view: this.body.view() };
            const end = () => { look.ended = Date.now(); };
            look.view.then(end, end);
        }
        return this.last_view.view;
    }

    getFullState() {
        const state = this.body.state;
        if (!state) return null;
        const thinking = this.prompting > 0;
        const outside = this.outsideDriver();
        const kind = !this.isIdle() || outside ? 'acting' : thinking ? 'thinking' : this.period ? 'idle' : 'stopped';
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
            modes: { summary: '', list: this.bot.modes.getList() },
            vision: this.body.sees_all ? 'see-all' : 'sight',
        };
    }

    async cleanKill(msg = 'Killing agent process...', code = 1) {
        this.mind.history.add('system', msg).catch(() => {});
        await this.mind.history.save();
        await this.body?.notes.saved();
        process.exit(code); // the mod lets go of everything when the connection drops
    }
}

// The shared code has these as fields of the agent. Here each is that of a mind
for (const part of ['history', 'self_prompter', 'timers', 'bot', 'cut', 'last_view', 'player_messages', 'player_message_timer', 'shut_up']) {
    Object.defineProperty(ClientAgent.prototype, part, {
        get() { return this._mindNow()[part]; },
        set(value) { this._mindNow()[part] = value; },
    });
}
