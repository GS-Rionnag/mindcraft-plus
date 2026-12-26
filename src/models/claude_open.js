import { spawn } from 'child_process';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import process from 'process';
import { createInterface } from 'readline';

// Short questions through a Claude Code process that stays open, for the quick_model of a profile:
//
//   "quick_model": { "api": "claude-open", "model": "claude-haiku-5-5", "params": { "effort": "low" } }
//
// claude_code.js starts the CLI anew for each request, which costs a second or two. This one keeps it open and answers in about one second. It
// is for questions that bring all they need: each is a message of its own, and nothing of an earlier one is meant to count. It needs the
// installed Claude Code, signed in by whoever plays, and uses their plan, whose limits it shares with all else they do. It never reads or
// stores that sign-in: the CLI does this by itself.

const WORK_DIR = path.join(os.tmpdir(), 'mindcraft-claude-open'); // empty, so that no project files or instructions are picked up
const QUESTIONS = 30; // to one process, before what it was asked so far makes it slow. The next one is started beside it
const SPARE_AT = 25;
const GIVEN_UP_MS = 20_000; // a process that has not answered for so long is ended
const FAILED_AGAIN_MS = 10_000;

/** A failure that asking again does not mend. until: when it may be over, in ms, or null when somebody has to do something about it. */
export class NotNow extends Error {
    constructor(message, until = null) {
        super(message);
        this.until = until;
    }
}

const NOT_FOUND = (cli) => `Claude Code was not found at "${cli}". Install it, or set params.cli_path of the quick_model in the profile.`;
const SIGNED_OUT = 'Claude Code is not signed in, or its sign-in has expired. Run `claude auth login` in a terminal.';

/** One open process. ask() may only be called when it is not busy. */
class Open {
    constructor(start, limited) {
        this.asked = 0;
        this.waiting = null; // {resolve, reject} of the question it works on
        this.gone = null; // the error it ended with
        this.said = '';
        this.child = start();
        this.child.on('error', err => this._end(err));
        this.child.on('close', code => this._end(new Error(`Claude Code ended (exit code ${code}): ${this.said.slice(-300).trim()}`)));
        this.child.stdin.on('error', () => {}); // 'close' tells of a process that died
        this.child.stderr.on('data', data => { this.said = (this.said + data).slice(-2000); });
        createInterface({ input: this.child.stdout }).on('line', line => {
            let message;
            try { message = JSON.parse(line); } catch { return; }
            if (message.type === 'rate_limit_event') limited(message.rate_limit_info ?? {});
            if (message.type === 'result') this._answered(message);
        });
    }

    get busy() { return !!this.waiting; }

    ask(content) {
        this.asked++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => this.close(new Error('Claude Code gave no answer.')), GIVEN_UP_MS);
            this.waiting = { resolve, reject, timer };
            this.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
        });
    }

    _settle() {
        const { waiting } = this;
        this.waiting = null;
        clearTimeout(waiting?.timer);
        return waiting;
    }

    _answered({ is_error, result, subtype }) {
        const waiting = this._settle();
        if (is_error) waiting?.reject(new Error(result || subtype || 'Claude Code failed.'));
        else waiting?.resolve(result ?? '');
    }

    _end(error) {
        this.gone ??= error;
        this._settle()?.reject(this.gone);
    }

    close(error = new Error('closed')) {
        this._end(error);
        const { child } = this;
        if (process.platform !== 'win32' || !child.pid) return child.kill();
        // there it runs below a shell, and kill() would end only that. A number that is free again could be another's, so not after it ended
        if (child.exitCode !== null || child.signalCode !== null) return;
        const kill = () => { child.kill(); };
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', kill).on('exit', code => { if (code) kill(); });
    }
}

export class ClaudeOpen {
    static get prefix() { return 'claude-open'; }
    constructor(model_name, url, params) {
        this.model_name = model_name || 'claude-haiku-5-5';
        this.params = params || {};
        this.cli = this.params.cli_path || 'claude';
        this.system = null;
        this.open = []; // those that can be asked, the one to use first
        this.limited_until = 0;
        this.failed_at = 0;
    }

    /** @param {string} [systemMessage] - when it is another than the last time, the processes are started anew. */
    async sendRequest(turns, systemMessage = '') {
        const { content } = turns.at(-1);
        if (Date.now() < this.limited_until) throw new NotNow('The Claude plan is at its limit.', this.limited_until);
        if (systemMessage !== this.system) {
            this.close();
            this.system = systemMessage;
        }
        this.open = this.open.filter(one => !one.gone);
        let one = this.open.find(({ busy }) => !busy);
        if (!one) {
            if (Date.now() - this.failed_at < FAILED_AGAIN_MS) throw new Error('Claude Code failed a moment ago.');
            this.open.push(one = this._start());
        }
        try {
            const answer = await one.ask(typeof content === 'string' ? content : content.map(({ text = '' }) => text).join('\n'));
            this._renew(one);
            return answer;
        } catch (err) {
            throw this._explained(err, one);
        }
    }

    /** Uses the next process before this one has heard so much that it gets slow, and starts that one in good time. */
    _renew(one) {
        if (one.asked >= QUESTIONS) {
            this.open = this.open.filter(other => other !== one);
            one.close();
        } else if (one.asked >= SPARE_AT && this.open.length < 2) {
            this.open.push(this._start());
        }
    }

    _explained(err, one) {
        if (one.gone && err.message !== 'closed') this.failed_at = Date.now();
        if (err.code === 'ENOENT' || /is not recognized as an internal|command not found/i.test(err.message)) return new NotNow(NOT_FOUND(this.cli));
        if (/not logged in|\/login|authenticat|oauth/i.test(err.message)) return new NotNow(SIGNED_OUT);
        if (Date.now() < this.limited_until) return new NotNow('The Claude plan is at its limit.', this.limited_until);
        return err;
    }

    /** The CLI tells how the plan stands. */
    _limited({ status, resetsAt }) {
        if (status === 'rejected') this.limited_until = resetsAt ? resetsAt * 1000 : Date.now() + 3_600_000;
    }

    close() {
        for (const one of this.open) one.close();
        this.open = [];
    }

    _start() {
        return new Open(() => this._spawn(), info => this._limited(info));
    }

    _spawn() {
        mkdirSync(WORK_DIR, { recursive: true });
        // in a file, since it has line breaks, which do not get through the shell that an npm install of the CLI needs on Windows
        const prompt_file = path.join(os.tmpdir(), `mindcraft-quick-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
        writeFileSync(prompt_file, this.system);
        const args = ['-p', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json', '--model', this.model_name, '--effort', this.params.effort || 'low',
            '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--disable-slash-commands', '--system-prompt-file', prompt_file];
        // without what a Claude Code around this program has set, and without a key, which would be billed in place of the plan
        const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC)/.test(name) || name === 'CLAUDE_CONFIG_DIR'));
        Object.assign(env, { MAX_THINKING_TOKENS: '0', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
        const options = { cwd: WORK_DIR, env, windowsHide: true };
        const quote = (arg) => /^[\w./:\\-]+$/.test(arg) ? arg : `"${arg}"`;
        const child = this.params.spawn ? this.params.spawn(args, options) // of a test
            : process.platform === 'win32' && !/\.exe$/i.test(this.cli) ? spawn([this.cli, ...args].map(quote).join(' '), { ...options, shell: true })
                : spawn(this.cli, args, options);
        child.on('close', () => { rmSync(prompt_file, { force: true }); });
        return child;
    }
}
