// Orca's command line: who works in which workspace on what, and mail to the Home chat that looks after the project.

import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ORCA = process.env.ORCA_CLI_COMMAND || 'orca';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TITLE = 'Test wall (mail)';

// A page that an agent started must not speak in the agent's name, nor read its mail. In a terminal of Orca's own it is that
// terminal, which nobody else speaks for
const by_agent = !!process.env.ORCA_AGENT_SESSION_ID || /^structworker/.test(process.env.ORCA_TERMINAL_HANDLE ?? '');
const own_terminal = by_agent ? null : process.env.ORCA_TERMINAL_HANDLE || null;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^ORCA_(AGENT_|TERMINAL_|STRUCTURED_|PANE|ENVIRONMENT|PAIRING)/.test(name)));

/** Runs a command and gives its result. Throws with Orca's own words when it fails. */
export function orca(args) {
    return new Promise((resolve, reject) => {
        execFile(ORCA, [...args, '--json'], { cwd: root, env, windowsHide: true, timeout: 30000, maxBuffer: 32 * 1024 * 1024 }, (error, out) => {
            let answer = null;
            try { answer = JSON.parse(out); } catch { /* not even that */ }
            if (answer?.ok) resolve(answer.result);
            else if (error?.killed) reject(Object.assign(new Error('Orca did not answer in time. It may have arrived all the same'), { may_be_there: true }));
            else reject(new Error(answer?.error?.message ?? (error?.code === 'ENOENT' ? 'Orca is not installed here' : error?.message ?? 'Orca gave no answer')));
        });
    });
}

const known_far = new Map(); // what each paired computer said last, for when it does not answer once

/** Who works where: workspaces as {path, name, agents: [{id, does}]}. Also those of the computers this Orca is paired with. */
export async function workspaces() {
    const { environments } = await orca(['environment', 'list']).catch(() => ({ environments: [] }));
    const far = await Promise.all((environments ?? []).map(({ id }) => workspacesOf(['--environment', id]).then(there => {
        known_far.set(id, there);
        return there;
    }, () => known_far.get(id) ?? [])));
    return [...await workspacesOf([]), ...far.flat()];
}

async function workspacesOf(where) {
    const { worktrees } = await orca(['worktree', 'ps', '--limit', '300', ...where]);
    // agents that work outside a workspace, as in the chat of a bot
    const { agents: all } = await orca(['agent', 'list', ...where]).catch(() => ({ agents: [] }));
    const listed = new Set(worktrees.flatMap(({ agents }) => agents ?? []).map(({ orcaSessionId }) => orcaSessionId));
    const others = all.filter(({ orcaSessionId }) => !listed.has(orcaSessionId)).map(({ orcaSessionId, title, state }) => ({
        path: '', name: null, agents: [{ id: orcaSessionId, does: title || null, works: state === 'working' }] }));
    return [...worktrees.map(({ path: folder, displayName, agents }) => ({
        path: folder, name: displayName,
        agents: (agents ?? []).map(agent => ({ id: agent.orcaSessionId, does: agent.taskTitle || agent.displayName || agent.conversationName || null, works: agent.state === 'working' })),
    })), ...others];
}

/**
 * A mailbox of the page's own, since Orca takes mail only from one of its terminals: the one the page was started in, or
 * a small one made for it.
 */
export class Mailbox {
    /**
     * @param {string} file - where it remembers its terminal, since answers go there long after the page was closed.
     * @param {string} title - of a terminal that is made for it and for nothing else, so that a letter can be told by its sender. Without it, that of the page.
     */
    constructor(file, title = null) {
        this.file = file;
        this.title = title;
        let remembered = null;
        try { remembered = JSON.parse(readFileSync(file, 'utf8')).handle; } catch { /* none yet */ }
        this.remembered = remembered;
        this.handle = (title ? null : own_terminal) ?? remembered;
    }

    async _open() {
        if (this.handle) {
            const { terminals } = await orca(['terminal', 'list']);
            if (terminals.some(({ handle }) => handle === this.handle)) return;
            this.handle = null;
        }
        const { terminal } = await orca(['terminal', 'create', '--title', this.title ?? TITLE, '--keep-open', '--worktree', `path:${root}`]);
        this.handle = terminal.handle;
    }

    /**
     * Sends a question, which the bot answers. Returns the id of the message. Orca itself tells the bot that it is from the owner's agent and for
     * the owner, whatever sender or --payload it is given, so what is of somebody else has to say so in its subject.
     */
    async send(to, subject, body_file) {
        await this._open();
        mkdirSync(path.dirname(this.file), { recursive: true });
        writeFileSync(this.file, JSON.stringify({ handle: this.handle }));
        const { messageId } = await orca(['orchestration', 'send', '--from', this.handle, '--to', to, '--type', 'question', '--subject', subject, '--body-file', body_file]);
        return messageId;
    }

    /** The mail that came: [{id, thread, text, at}]. It stays as it is, read or not. others are terminals letters were sent from before. */
    async mail(others = []) {
        const all = [];
        // answers go to the terminal a letter was sent from, and the page may be started from another one the next day
        for (const terminal of new Set([this.handle, this.remembered, ...others].filter(handle => handle))) {
            try {
                const { messages } = await orca(['orchestration', 'inbox', '--terminal', terminal, '--limit', '100', '--full']);
                all.push(...messages.filter(({ to_handle }) => to_handle === terminal).map(({ id, thread_id, body, created_at }) => ({ id, thread: thread_id, text: body, at: created_at })));
            } catch { /* that terminal is gone */ }
        }
        return all;
    }
}
