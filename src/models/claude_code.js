import { spawn } from 'child_process';
import { mkdirSync, readdirSync, writeFileSync, rmSync } from 'fs';
import os from 'os';
import path from 'path';
import { strictFormat } from '../utils/text.js';

// Runs requests through the Claude Code CLI in print mode, so they are billed to the Claude plan the
// CLI is signed in to instead of to an API key. Needs Claude Code installed and signed in once with
// `claude auth login`. Use it in a profile with the claude-code prefix:
//
//   "model": "claude-code/sonnet"
//   "model": { "model": "claude-code/opus", "params": { "effort": "low", "cli_path": "C:/path/to/claude.exe" } }
//
// The model is an alias (sonnet, opus, haiku, fable) or a full model name, and the CLI's default when
// left out. params.cli_path is only needed when `claude` is not on the PATH.
//
// Every request starts a fresh CLI process with its tools, settings, CLAUDE.md files and MCP servers
// turned off, so the model only ever answers with text and can't touch this computer. Starting the
// process adds a second or two to each response.

const TIMEOUT_MS = 5 * 60 * 1000;
// an empty folder to run in, so no project files or instructions are picked up
const WORK_DIR = path.join(os.tmpdir(), 'mindcraft-claude-code');

// The CLI adds a description of this computer to the system prompt and the account's email address to
// the message, and has no documented way to leave them out. Told to keep quiet about them, the model
// stopped in the middle of a game to say that it would. So this only says what they are.
const HOST_NOTE = '\n\nThe program that passes these messages on may add a few lines about its own computer and account, such as an email address, which have nothing to do with the game or the people in it, so leave them out of what you say and just go on playing.';

// ---- e-mail addresses ----
// The model is told the address of the account, and a bot talks in the chat of servers, writes signs and is filmed. So whatever looks
// like an address goes out of an answer before anything else gets it. Nobody asks for the address or reads it anywhere. One that somebody
// wrote to the bot in the same conversation goes out as well: that is the safe side.

const NO = '\\s@<>"\'`(),;:!?\\\\\\[\\]{}%'; // is in no address that is written as one
const WORD = '[a-z0-9][\\w+-]{0,63}';
const DOT = '(?:\\.|\\s*[\\[({<]\\s*dot\\s*[\\])}>]\\s*|\\s+dot\\s+)';
const NAME = `(?<![\\w+-])${WORD}(?:${DOT}${WORD}){0,6}`; // from the start of a word and not for ever, or a long answer takes minutes
// where "at" or a lonely @ stands before it, only what cannot be the next word of a sentence
const ENDINGS = '(?:com|org|net|edu|gov|io|ai|dev|app|me|co|uk|de|nl|fr|eu|ch|se|dk|fi|es|pl|ca|au|nz|jp|info|gg|xyz)';
const ADDRESSES = [
    `(?<![^${NO}])([^${NO}]+)(?:@|%40|\\\\u0040|&#64;|\uff20)(?:[^${NO}.]+\\.)+[a-z\u00a1-\uffff][^${NO}.]+`,
    `(${NAME})(?:\\s*@\\s+|\\s*[\\[({<]\\s*at\\s*[\\])}>]\\s*)${WORD}(?:${DOT}${WORD}){0,6}${DOT}[a-z]{2,}\\b`,
    `(${NAME})\\s+(?:at\\s+|@)${WORD}(?:${DOT}${WORD}){0,6}(?:\\.${ENDINGS}|\\s*[\\[({<]\\s*dot\\s*[\\])}>]\\s*[a-z]{2,}|\\s+dot\\s+[a-z]{2,})\\b`,
].map(pattern => new RegExp(pattern, 'gi'));
const SHORTEST = 4; // letters of a name that goes out wherever it stands. Shorter ones are parts of common words

/** Finds a name in any capitals, and however its parts are put together. Null if it is too short for that. */
export function nameFinder(name) {
    const parts = name.split(/[^\p{L}\p{N}]+/u).filter(part => part);
    if (parts.join('').length < SHORTEST) return null;
    return new RegExp(parts.join('(?:[\\s._+-]*|\\s+dot\\s+)'), 'giu');
}

const names = new Set(); // what stood before the @ of an address: from then on it goes out alone too

/**
 * An answer without e-mail addresses, in any way of writing them. One without any stays as it is.
 * @param {string} told - what the bot itself told the model. A name in it, such as that of a player, stays: the bot needs it.
 */
export function withoutAddresses(text, told = '') {
    let clean = text;
    for (const address of ADDRESSES) {
        clean = clean.replace(address, (_, name) => {
            names.add(name.replace(/\s*[[({<]?\bdot\b[\])}>]?\s*/gi, '.'));
            return '(an address)';
        });
    }
    for (const name of names) {
        const found = nameFinder(name);
        if (found && told.search(found) < 0) clean = clean.replace(found, '(a name)');
    }
    return clean;
}

// The prompts of requests that are going on. They hold what the bot knows, so none may stay behind.
const prompt_files = new Set();
function removePrompt(file) {
    prompt_files.delete(file);
    try {
        rmSync(file, { force: true });
    } catch { /* held by another program: the next start tries again */ }
}
process.on('exit', () => prompt_files.forEach(removePrompt));

/** Deletes the prompts of processes that were killed, which had no time to do it. */
function removeOldPrompts() {
    for (const name of readdirSync(WORK_DIR)) {
        const pid = name.match(/^system-(\d+)-.*\.txt$/)?.[1];
        if (!pid) continue;
        try {
            process.kill(Number(pid), 0); // only asks whether it runs
        } catch (err) {
            if (err.code === 'ESRCH') removePrompt(path.join(WORK_DIR, name));
        }
    }
}

export class ClaudeCode {
    static prefix = 'claude-code';
    constructor(model_name, url, params) {
        this.model_name = model_name;
        this.params = params || {};
        this.cli = this.params.cli_path || 'claude';
        this.times = null; // of the last request that was answered, see timesOf
        this.problem = null; // why the last request failed, and what to do about it, when that is known
        mkdirSync(WORK_DIR, { recursive: true });
        removeOldPrompts();
    }

    async sendRequest(turns, systemMessage) {
        console.log(`Awaiting Claude Code response from ${this.model_name || 'the default model'}...`);
        try {
            const content = flatten(strictFormat(turns));
            const told = [systemMessage, ...content.map(block => block.text)].join('\n');
            const res = withoutAddresses(await this._run(content, systemMessage), told);
            console.log('Received.');
            this.problem = null;
            return res;
        } catch (err) {
            err.message = withoutAddresses(err.message);
            console.log(err.message);
            this.problem = null;
            if (err.code === 'ENOENT') {
                this.problem = `Claude Code was not found at "${this.cli}". Install it, or set params.cli_path in the profile.`;
            } else if (/not logged in|\/login|authenticat|oauth/i.test(err.message)) {
                this.problem = 'Claude Code is not signed in, or its sign-in has expired. Run `claude auth login` in a terminal, then try again.';
            }
            if (this.problem) console.log(this.problem);
            return 'My brain disconnected, try again.';
        }
    }

    async sendVisionRequest(turns, systemMessage, imageBuffer) {
        const imageMessages = [...turns];
        imageMessages.push({
            role: 'user',
            content: [
                { type: 'text', text: systemMessage },
                { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imageBuffer.toString('base64') } }
            ]
        });
        return this.sendRequest(imageMessages, systemMessage);
    }

    async embed(text) {
        throw new Error('Embeddings are not supported by Claude Code.');
    }

    _run(content, systemMessage) {
        // the system prompt goes in a file, it is too long for a Windows command line
        const prompt_file = path.join(WORK_DIR, `system-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
        prompt_files.add(prompt_file);
        writeFileSync(prompt_file, (systemMessage || '') + HOST_NOTE);
        const args = [
            '--print',
            '--input-format', 'stream-json',
            '--output-format', 'stream-json',
            '--verbose', // stream-json output requires it
            '--system-prompt-file', prompt_file,
            '--tools', '',
            '--safe-mode',
            '--strict-mcp-config',
            '--disable-slash-commands',
            '--no-session-persistence',
        ];
        if (this.model_name) args.push('--model', this.model_name);
        if (this.params.effort) args.push('--effort', this.params.effort);

        // with an API key in the environment the CLI would bill that instead of the plan
        const env = { ...process.env };
        delete env.ANTHROPIC_API_KEY;
        delete env.ANTHROPIC_AUTH_TOKEN;
        // none of the CLI's own background requests and extras
        Object.assign(env, {
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
            DISABLE_TELEMETRY: '1',
            DISABLE_AUTOUPDATER: '1',
            CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: '1',
            CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
            CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
            CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1',
            CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1',
            CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: 'false',
            CLAUDE_CODE_ENABLE_AWAY_SUMMARY: '0',
            CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1',
        });

        const began = Date.now();
        return new Promise((resolve, reject) => {
            // an npm install of the CLI is a .cmd file on Windows, which only starts through a shell
            const shell = process.platform === 'win32' && !/\.exe$/i.test(this.cli);
            const quote = (arg) => /^[\w./:\\-]+$/.test(arg) ? arg : `"${arg}"`;
            const child = shell
                ? spawn([this.cli, ...args].map(quote).join(' '), { cwd: WORK_DIR, env, shell: true, windowsHide: true })
                : spawn(this.cli, args, { cwd: WORK_DIR, env, windowsHide: true });

            let stdout = '';
            let stderr = '';
            const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
            const done = (finish) => {
                clearTimeout(timer);
                removePrompt(prompt_file);
                finish();
            };
            child.stdout.on('data', (data) => stdout += data);
            child.stderr.on('data', (data) => stderr += data);
            child.on('error', (err) => done(() => reject(err)));
            child.on('close', (code) => done(() => {
                let result = null;
                for (const line of stdout.split('\n')) {
                    if (!line.includes('"type":"result"')) continue;
                    try { result = JSON.parse(line); } catch { /* not the result line */ }
                }
                if (result && !result.is_error) {
                    this.times = timesOf(result, Date.now() - began);
                    console.log(`Claude Code took ${this.times.all_ms} ms: ${this.times.duration_ms ?? '?'} by its own count, of these ${this.times.duration_api_ms ?? '?'} for the model.`);
                    resolve(result.result || ''); // an empty response is treated as having nothing to say
                } else {
                    const reason = result?.result || result?.subtype || stderr.trim() || stdout.trim().slice(-500);
                    reject(new Error(`Claude Code failed (exit code ${code}): ${reason}`));
                }
            }));
            child.stdin.on('error', () => {}); // the close handler reports a process that died early
            child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
        });
    }
}

/**
 * What a request took, in ms: all_ms from the start of the process to its end, and from the CLI's result line duration_ms, which it counts
 * for the whole turn, and duration_api_ms, for the model alone. So what all_ms has more than duration_ms is about the price of a new process.
 */
const timesOf = ({ duration_ms, duration_api_ms }, all_ms) => ({ all_ms, duration_ms, duration_api_ms });

// Print mode takes one user message and no earlier assistant turns, so a conversation is written out
// inside that one message. Returns the message's content blocks.
function flatten(messages) {
    const blocks = (content) => typeof content === 'string' ? [{ type: 'text', text: content }] : content;
    if (messages.length === 1) return blocks(messages[0].content);

    const merged = [];
    const add = (block) => {
        const last = merged[merged.length - 1];
        if (block.type === 'text' && last?.type === 'text') last.text += block.text;
        else merged.push({ ...block });
    };
    const text = (text) => add({ type: 'text', text });
    text('This is the conversation so far. You are the assistant in it.\n\n');
    for (const msg of messages) {
        text(`<turn role="${msg.role}">\n`);
        blocks(msg.content).forEach(add);
        text('\n</turn>\n');
    }
    text('\nWrite the next assistant turn. Respond with its text only, without the turn tags.');
    return merged;
}
