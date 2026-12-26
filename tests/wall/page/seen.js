// What was on the screen when words to a test were begun: one picture and what went on in it. It lies beside the words in the browser until
// they are sent or deleted.

import { begun, setBegun } from './make.js';

/** A picture as text, for the browser's storage and the way to the server. */
function asText(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

export class Seen {
    constructor(read = asText) {
        this.read = read;
        this.taking = new Map(); // key: a promise, while the browser still makes text of the picture
    }

    /** @param {Blob|Promise<Blob>} blob - the picture, if there is one. */
    keep(key, what, blob = null) {
        this.taking.delete(key);
        setBegun(`seen-${key}`, what);
        if (!blob) return;
        const taken = Promise.resolve(blob).then(this.read).then(jpeg => ({ ...what, jpeg }), () => what);
        this.taking.set(key, taken);
        taken.then(whole => {
            if (this.taking.get(key) !== taken) return; // the words were sent or deleted meanwhile
            this.taking.delete(key);
            setBegun(`seen-${key}`, whole);
        }).catch(() => {});
    }

    forget(key) {
        this.taking.delete(key);
        setBegun(`seen-${key}`, null);
    }

    /** What was seen, with the picture as soon as it is there. null if nothing is kept. */
    async of(key) { return await this.taking.get(key) ?? begun(`seen-${key}`); }
}
