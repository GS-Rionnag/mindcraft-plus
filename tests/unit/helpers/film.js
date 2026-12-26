// A film with ten frames and no pictures: only what the page reads of one.

import { Buffer } from 'node:buffer';

const box = (type, ...parts) => {
    const data = Buffer.concat(parts);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length + 8);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, data]);
};
const numbers = (...values) => {
    const data = Buffer.alloc(values.length * 4);
    values.forEach((value, i) => data.writeInt32BE(value, i * 4));
    return data;
};

/** The file of a film with an index and no pictures: ten frames of 512 in a second of 10240, as x264 writes them, with frames out of order. */
export function madeFilm(more = '', edits = [1, 500, 1024, 65536]) {
    const later = [1024, 2560, 1024, 0, 512, 2560, 1024, 0, 512, 1024];
    return Buffer.concat([box('ftyp', Buffer.from('isom')), box('mdat', Buffer.from(`pictures${more}`)), box('moov', box('trak',
        box('tkhd', Buffer.alloc(76), numbers(1600 << 16, 450 << 16)), box('edts', box('elst', numbers(0, ...edits))),
        box('mdia', box('mdhd', numbers(0, 0, 0, 10240, 5120, 0)), box('hdlr', numbers(0, 0), Buffer.from('vide')),
            box('minf', box('stbl', box('stts', numbers(0, 1, 10, 512)), box('ctts', numbers(0, later.length, ...later.flatMap(value => [1, value]))))))))]);
}
