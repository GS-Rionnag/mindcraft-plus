import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'fs';
import settings from './settings.js';

const PART_TO_SUMMARIZE = 0.75; // of the turns, at once: that asks the model less often, and makes the summary better
const FAILED = /^My brain disconnected/; // what every provider in src/models answers when it fails

export class History {
    constructor(agent) {
        this.agent = agent;
        this.name = agent.name;
        this.memory_fp = `./bots/${this.name}/memory.json`;
        this.full_history_fp = undefined;

        mkdirSync(`./bots/${this.name}/histories`, { recursive: true });

        this.turns = [];

        // Natural language memory as a summary of recent messages + previous memory
        this.memory = '';

        // Length the model is asked to keep its memory summary under
        this.max_memory_chars = settings.max_memory_chars ?? 4000;

        this.retry_at = 0; // how many turns there have to be for another try, after a summary that did not come
        this.goal_began = undefined; // {goal, at, dimension}, see src/body/now.js
    }

    /** How many turns the model gets before the older ones become a summary. A profile can have its own number, as models differ. */
    get max_messages() {
        return this.agent.prompter?.profile?.max_messages ?? settings.max_messages;
    }

    // a turn is kept with the time it was added, for the records. The model gets its role and content only
    getHistory() { // expects an Examples object
        return this.turns.map(({ role, content }) => JSON.parse(JSON.stringify({ role, content })));
    }

    /** @param {function(): boolean} [wanted] - asked when the summary has come. @returns {Promise<boolean>} whether there is a new memory. */
    async summarizeMemories(turns, wanted = () => true) {
        console.log("Storing memories...");
        const new_memory = await this.agent.prompter.promptMemSaving(turns);
        if (!wanted()) return false;
        if (!new_memory || new_memory.trim().length === 0 || FAILED.test(new_memory)) {
            console.warn('No memory summary came back, keeping the old memory.');
            return false;
        }
        this.memory = new_memory;

        // the model is asked for max_memory_chars. models tend to overshoot a little, and cutting right at the
        // limit they were given would lose the end of nearly every summary, which is the newest information
        const cutoff = Math.round(this.max_memory_chars * 1.5);
        if (this.memory.length > cutoff) {
            this.memory = this.memory.slice(0, cutoff);
            this.memory += `...(Memory truncated to ${cutoff} chars. Compress it more next time)`;
        }

        console.log("Memory updated to: ", this.memory);
        return true;
    }

    async appendFullHistory(to_store) {
        if (this.full_history_fp === undefined) {
            const string_timestamp = new Date().toLocaleString().replace(/[/:]/g, '-').replace(/ /g, '').replace(/,/g, '_');
            this.full_history_fp = `./bots/${this.name}/histories/${string_timestamp}.json`;
            writeFileSync(this.full_history_fp, '[]', 'utf8');
        }
        try {
            const data = readFileSync(this.full_history_fp, 'utf8');
            let full_history = JSON.parse(data);
            full_history.push(...to_store);
            writeFileSync(this.full_history_fp, JSON.stringify(full_history, null, 4), 'utf8');
        } catch (err) {
            console.error(`Error reading ${this.name}'s full history file: ${err.message}`);
        }
    }

    async add(name, content) {
        let role = 'assistant';
        if (name === 'system') {
            role = 'system';
        }
        else if (name !== this.name) {
            role = 'user';
            content = `${name}: ${content}`;
        }
        this.turns.push({role, content, time: Date.now()});

        // one compaction at a time: not every caller waits for add, and two at once summarized from the same old
        // memory, so the later one to finish threw the other's away
        this.compacting = (this.compacting ?? Promise.resolve()).then(() => this.compact()).catch(err => console.error('Error compacting history:', err));
        // in the owner's client the game goes on meanwhile. Waiting for it, the bot stood still for 4 s each time
        if (settings.body !== 'client') await this.compacting;
    }

    /** Has the oldest turns summarized. They stay until that has come, so that a question asked meanwhile lacks nothing. */
    async compact() {
        const { max_messages, turns } = this;
        if (turns.length < Math.max(max_messages, this.retry_at)) return;
        let size = Math.floor(max_messages * PART_TO_SUMMARIZE);
        while (turns[size]?.role === 'assistant') size++; // what is left starts with a system/user message
        const chunk = turns.slice(0, size);
        const there = () => this.turns[0] === chunk[0]; // they are gone when the chat was cleared

        const done = await this.summarizeMemories(chunk.map(({ role, content }) => ({ role, content })), there)
            .catch(err => console.error('Error summarizing the history:', err));
        if (!there()) return;
        // beside the game they can wait for another try, but not for ever
        if (!done && settings.body === 'client' && this.turns.length < 2 * max_messages) {
            this.retry_at = this.turns.length + Math.ceil(max_messages / 4);
            return;
        }
        this.retry_at = 0;
        this.turns.splice(0, chunk.length);
        await this.appendFullHistory(chunk);
    }

    async save() {
        try {
            const data = {
                memory: this.memory,
                turns: this.turns,
                goal_began: this.goal_began,
                self_prompting_state: this.agent.self_prompter.state,
                self_prompt: this.agent.self_prompter.isStopped() ? null : this.agent.self_prompter.prompt,
                // the timers that are running, with the time each was set at, so that a restart can start them again
                timers: (this.agent.timers ?? []).map(({ seconds, message, at }) => ({ seconds, message, at }))
            };
            writeFileSync(this.memory_fp, JSON.stringify(data, null, 2));
            console.log('Saved memory to:', this.memory_fp);
        } catch (error) {
            console.error('Failed to save history:', error);
            throw error;
        }
    }

    load() {
        try {
            if (!existsSync(this.memory_fp)) {
                console.log('No memory file found.');
                return null;
            }
            const data = JSON.parse(readFileSync(this.memory_fp, 'utf8'));
            this.memory = data.memory || '';
            this.turns = data.turns || [];
            this.goal_began = data.goal_began;
            console.log('Loaded memory:', this.memory);
            return data;
        } catch (error) {
            console.error('Failed to load history:', error);
            throw error;
        }
    }

    clear() {
        this.turns = [];
        this.memory = '';
    }
}