// Pictures of the windows of test games on this PC, taken from outside, so that a test on any branch can be seen and has nothing
// to do for it. window.ps1 takes them, in a process that ends when nobody looks any more.

import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'window.ps1');
const ANSWER_MS = 15000;

export class Windows {
    constructor() {
        this.child = null;
        this.asked = new Map();
        this.next = 1;
    }

    _start() {
        const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
        this.child = child;
        const gone = () => {
            if (this.child === child) this.child = null;
            for (const settle of this.asked.values()) settle(null);
            this.asked.clear();
        };
        child.on('error', gone);
        child.on('exit', gone);
        child.stdin.on('error', () => {});
        createInterface({ input: child.stdout }).on('line', line => {
            const [id, picture] = line.split(' ');
            this.asked.get(id)?.(picture && picture !== '-' ? Buffer.from(picture, 'base64') : null);
        });
    }

    /**
     * A JPEG of the game that belongs to the run with this process, or null when there is no window to see.
     * @param {number} since - when the run wrote itself down. A younger process only has the same number.
     */
    picture(pid, width, since) {
        if (process.platform !== 'win32' || !since) return Promise.resolve(null);
        if (!this.child) this._start();
        return new Promise(resolve => {
            const id = String(this.next++);
            const settle = picture => {
                clearTimeout(timer);
                this.asked.delete(id);
                resolve(picture);
            };
            // one that hangs takes the others with it, so it is started again
            const timer = setTimeout(() => this.child?.kill(), ANSWER_MS);
            this.asked.set(id, settle);
            this.child.stdin.write(`${id} ${pid} ${width} ${Math.round(since)}\n`);
        });
    }

    close() {
        this.child?.stdin.end();
    }
}
