// The computers the tests run on, all asked in the same way: this one directly, others through ssh.

import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Source } from './source.mjs';
import { Windows } from './windows.js';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'source.mjs');
const FOLDER = '~/mindcraft-tests'; // all there is of ours on another computer
const SSH = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=3'];
const AGAIN_MS = 15000;
const ANSWER_MS = 10000;

export class Here {
    constructor(options) {
        this.name = 'here';
        this.label = 'this PC';
        this.problem = null;
        this.source = new Source(options);
        this.windows = new Windows();
    }

    open() {}
    close() { this.windows.close(); }
    scan() { return Promise.resolve(this.source.scan()); }
    now(id) { return this.source.now(id); }

    /** From the window, if there is one, which costs the game nothing and works for every branch. Else from the test. */
    async picture(id, options) {
        const run = this.source.current.get(id);
        const body = run && await this.windows.picture(run.pid, options.width, run.queued ?? run.started);
        return body ? { type: 'image/jpeg', n: null, at: Date.now(), body } : this.source.picture(id, options);
    }
}

/** Another computer, by its ssh alias. The script goes there each time the page is opened, and ends when it is closed. */
export class Far {
    constructor(alias) {
        this.name = alias;
        this.label = alias;
        this.problem = null;
        this.child = null;
        this.asked = new Map();
        this.next = 1;
        this.wanted = false;
        this.tried = 0;
    }

    open() {
        this.wanted = true;
        if (!this.child && Date.now() - this.tried > AGAIN_MS) this._start();
    }

    close() {
        this.wanted = false;
        this.child?.stdin.end(); // which ends the script there
    }

    _start() {
        this.tried = Date.now();
        const copy = spawn('ssh', [...SSH, this.name, `mkdir -p ${FOLDER}/wall && cat > ${FOLDER}/wall/source.mjs`], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
        this.child = copy;
        const wrong = this._listenForTrouble(copy);
        copy.on('exit', code => {
            this.child = null;
            if (code !== 0) this.problem = `cannot be reached${wrong.text ? `: ${wrong.text}` : ''}`;
            else if (this.wanted) this._run();
        });
        copy.stdin.on('error', () => {});
        createReadStream(script).pipe(copy.stdin);
    }

    _listenForTrouble(child) {
        const wrong = { text: '' };
        child.stderr.on('data', data => { wrong.text = data.toString().trim().split('\n').at(-1).slice(0, 200); });
        child.on('error', error => {
            this.child = null;
            this.problem = `cannot be reached: ${error.message}`;
        });
        return wrong;
    }

    _run() {
        const child = spawn('ssh', [...SSH, this.name, `cd ${FOLDER} && MINDCRAFT_TESTS_DIR=$HOME/mindcraft-tests/state/runs CLIENT_SLOT_DIR=$HOME/mindcraft-tests/state/slots exec nice -n 10 node wall/source.mjs --serve`],
            { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        this.child = child;
        const wrong = this._listenForTrouble(child);
        child.stdin.on('error', () => {});
        createInterface({ input: child.stdout }).on('line', line => {
            let answer;
            try { answer = JSON.parse(line); } catch { return; }
            this.problem = null;
            const asked = this.asked.get(answer.id);
            this.asked.delete(answer.id);
            if (!asked) return;
            clearTimeout(asked.timer);
            if (answer.error) asked.reject(new Error(answer.error));
            else asked.resolve(answer.result);
        });
        child.on('exit', () => {
            this.child = null;
            this.running = false;
            if (this.wanted) this.problem = `the connection broke${wrong.text ? `: ${wrong.text}` : ''}`;
            for (const { reject, timer } of this.asked.values()) {
                clearTimeout(timer);
                reject(new Error('the connection broke'));
            }
            this.asked.clear();
        });
        this.running = true;
    }

    _ask(op, params) {
        if (!this.running) return Promise.resolve(null);
        return new Promise((resolve, reject) => {
            const id = this.next++;
            const timer = setTimeout(() => {
                this.asked.delete(id);
                reject(new Error('no answer'));
            }, ANSWER_MS);
            this.asked.set(id, { resolve, reject, timer });
            this.child.stdin.write(JSON.stringify({ id, op, ...params }) + '\n');
        });
    }

    scan() { return this._ask('scan'); }
    now(id) { return this._ask('now', { run: id }); }
    async picture(id, options) {
        const got = await this._ask('picture', { run: id, ...options });
        return got && { ...got, body: Buffer.from(got.body, 'base64') };
    }
}
