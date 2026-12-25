// The exact time of each frame of an MP4 film, from its index. A browser does not tell it, and going frame by frame needs it.

import { Buffer } from 'node:buffer';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

const MOST_INDEX = 64 * 1024 * 1024;

/** The boxes in a piece of an MP4: [{type, from, to}], from and to being where what is in them lies. */
function* boxes(data, from = 0, to = data.length) {
    while (from + 8 <= to) {
        let size = data.readUInt32BE(from), head = 8;
        if (size === 1) {
            if (from + 16 > to) return;
            size = Number(data.readBigUInt64BE(from + 8));
            head = 16;
        } else if (size === 0) size = to - from;
        if (size < head || from + size > to) return;
        yield { type: data.toString('latin1', from + 4, from + 8), from: from + head, to: from + size };
        from += size;
    }
}

function find(data, names, from, to) {
    let box = { from, to };
    for (const name of names) {
        box = [...boxes(data, box.from, box.to)].find(({ type }) => type === name);
        if (!box) return null;
    }
    return box;
}

/** The index of the file, which is at its start or its end. */
function index(file) {
    const { size: length } = fstatSync(file);
    const head = Buffer.alloc(16);
    for (let at = 0; at + 8 <= length;) {
        readSync(file, head, 0, 16, at);
        let size = head.readUInt32BE(0);
        if (size === 1) size = Number(head.readBigUInt64BE(8));
        else if (size === 0) size = length - at;
        if (size < 8 || at + size > length) return null; // it is still being written
        if (head.toString('latin1', 4, 8) === 'moov') {
            if (size > MOST_INDEX) return null;
            const data = Buffer.alloc(size - 8);
            readSync(file, data, 0, data.length, at + 8);
            return data;
        }
        at += size;
    }
    return null;
}

/** Counted values of a table: [[count, value]], as stts and ctts have them. */
function table(data, box, signed = false) {
    if (!box) return [];
    const count = data.readUInt32BE(box.from + 4);
    return Array.from({ length: count }, (_, i) => {
        const at = box.from + 8 + 8 * i;
        return [data.readUInt32BE(at), signed ? data.readInt32BE(at + 4) : data.readUInt32BE(at + 4)];
    });
}

/** @returns {{width, height, times: number[], end: number} | null} when each frame shows, in seconds. null for a file it cannot read. */
export function frames(path) {
    const file = openSync(path, 'r');
    try {
        const data = index(file);
        if (!data) return null;
        for (const track of boxes(data)) {
            if (track.type !== 'trak') continue;
            const inside = (...names) => find(data, names, track.from, track.to);
            const kind = inside('mdia', 'hdlr');
            if (!kind || data.toString('latin1', kind.from + 8, kind.from + 12) !== 'vide') continue;
            const media = inside('mdia', 'mdhd');
            const scale = data.readUInt32BE(media.from + (data[media.from] === 1 ? 20 : 12));
            const at = [];
            let time = 0;
            for (const [count, step] of table(data, inside('mdia', 'minf', 'stbl', 'stts'))) {
                for (let i = 0; i < count; i++, time += step) at.push(time);
            }
            if (!at.length) return null;
            // frames that are stored in another order than they are shown
            let i = 0;
            for (const [count, later] of table(data, inside('mdia', 'minf', 'stbl', 'ctts'), true)) {
                for (let n = 0; n < count && i < at.length; n++) at[i++] += later;
            }
            at.sort((a, b) => a - b);
            const start = begin(data, inside('edts', 'elst'), scale) ?? 0;
            const size = inside('tkhd');
            const times = at.map(value => (value - start) / scale).filter(value => value > -1e-6);
            return { width: data.readUInt32BE(size.to - 8) >>> 16, height: data.readUInt32BE(size.to - 4) >>> 16, times,
                end: times.at(-1) + (times.length > 1 ? times.at(-1) - times.at(-2) : 0.05) };
        }
        return null;
    } catch (error) {
        if (error instanceof RangeError || error instanceof TypeError) return null; // cut off, without a part it needs, or no MP4 at all
        throw error;
    } finally {
        closeSync(file);
    }
}

/** Where in the track the film begins, by its edit list. An empty piece before it shows nothing, so all frames come later by its length. */
function begin(data, box, scale) {
    if (!box) return null;
    const long = data[box.from] === 1;
    const count = data.readUInt32BE(box.from + 4);
    const film = find(data, ['mvhd'], 0, data.length);
    const film_scale = film ? data.readUInt32BE(film.from + (data[film.from] === 1 ? 20 : 12)) : scale;
    let empty = 0;
    for (let i = 0; i < count; i++) {
        const at = box.from + 8 + i * (long ? 20 : 12);
        const time = long ? Number(data.readBigInt64BE(at + 8)) : data.readInt32BE(at + 4);
        if (time >= 0) return time - empty * scale / film_scale;
        empty += long ? Number(data.readBigUInt64BE(at)) : data.readUInt32BE(at); // -1 is an empty piece
    }
    return null;
}
