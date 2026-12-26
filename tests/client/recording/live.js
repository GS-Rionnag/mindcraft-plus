// A recording while it is being made.

import { Buffer } from 'node:buffer';
import { closeSync, existsSync, openSync, readSync } from 'node:fs';
import path from 'node:path';

/** The rows of a recording that is being made, each with the task given in it, once the next one is there. */
export class LiveRows {
    constructor(dir) {
        Object.assign(this, { file: path.join(dir, 'ticks.jsonl'), read: 0, rest: Buffer.alloc(0), last: null });
    }

    /**
     * @param {Object[]} events - so far, with the time of each. @param {() => void} [more] - adds those that came since, once the rows are read.
     * @returns {{row, task}[]} what is new
     */
    take(events, more = () => {}) {
        if (!existsSync(this.file)) return [];
        const file = openSync(this.file, 'r');
        const part = Buffer.alloc(1 << 20);
        for (let got; (got = readSync(file, part, 0, part.length, this.read)) > 0; this.read += got) this.rest = Buffer.concat([this.rest, part.subarray(0, got)]);
        closeSync(file);
        const end = this.rest.lastIndexOf(10) + 1;
        const lines = this.rest.subarray(0, end).toString().split('\n').filter(line => line);
        this.rest = this.rest.subarray(end);
        const rows = [...this.last ? [this.last] : [], ...lines.map(line => JSON.parse(line))];
        this.last = rows.pop() ?? null;
        more();
        return rows.map((row, i) => ({ row, task: events.findLast(({ kind, wall }) => kind === 'task' && wall >= row.wall && wall < (rows[i + 1] ?? this.last).wall)?.text }));
    }
}
