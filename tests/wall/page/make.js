// What both pages build themselves with.

export const $ = (id) => document.getElementById(id);

/** An element: make('p', 'name of class', 'text or', children). */
export function make(tag, name = '', ...inside) {
    const element = document.createElement(tag);
    if (name) element.className = name;
    element.append(...inside.filter(part => part !== null && part !== undefined));
    return element;
}

/** Writes only what is different, so that nothing flickers and marked text stays marked. */
export function put(element, text) {
    if (element.textContent !== text) element.textContent = text;
}

/** When something was, in words: "today, 9:36". */
export function dayOf(at) {
    const [then, now] = [new Date(at), new Date()];
    const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(then).setHours(0, 0, 0, 0)) / 86400000);
    const day = days === 0 ? 'today' : days === 1 ? 'yesterday' : days > 1 && days < 7 ? `${days} days ago` : then.toLocaleDateString([], { dateStyle: 'medium' });
    return `${day}, ${then.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

const inner = (text) => text[0].toLowerCase() + text.slice(1).replace(/\.$/, '');

/** Writes what of the owner's wishes is in the version on the screen, and what is not: one line, and all of it by a click. */
export function drawVersion(box, version) {
    const text = JSON.stringify(version);
    if (box.dataset.drawn === text) return;
    box.dataset.drawn = text;
    box.hidden = !version;
    if (!version) return;
    const { known, missing, there, building } = version;
    const all = (sentences) => `${sentences.map(inner).join('; ')}.`;
    const parts = [['Not in this version yet', known ? missing : []], ['Still being worked on', building], ['Already in this version', there]].filter(([, sentences]) => sentences.length);
    const short = [!known && 'Version not known', ...parts.map(([words, { length }]) => `${words}: ${length}`)].filter(text => text).join('. ');
    if (!short) return void (box.hidden = true);
    if (!parts.length) return box.replaceChildren(make('p', '', short));
    const open = !!box.querySelector('details')?.open;
    const fold = make('details', '', make('summary', '', `Your wishes. ${short}`), ...parts.map(([words, sentences]) => make('p', '', make('b', '', `${words}: `), all(sentences))));
    fold.open = open;
    box.replaceChildren(fold);
}

/** What the browser says when there is no server, in words that help. */
export const LOST = 'The page cannot reach its server. Your words are still here: try again in a moment, or start it with: npm run wall';

// Words that were begun, by what they were written to. They stay until they are sent or deleted by hand, also when the page is closed.
const only_here = new Map(); // when the browser stores nothing, or has no room for them

export function begun(key) {
    if (only_here.has(key)) return only_here.get(key);
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
export function setBegun(key, words) {
    only_here.delete(key);
    const store = () => words ? localStorage.setItem(key, JSON.stringify(words)) : localStorage.removeItem(key);
    try { return store(); } catch { /* perhaps there is no room */ }
    // words go before the pictures they are about
    try {
        if (!key.startsWith('seen-')) {
            for (const name of Object.keys(localStorage)) if (name.startsWith('seen-')) localStorage.removeItem(name);
            return store();
        }
    } catch { /* it stores nothing */ }
    if (words) only_here.set(key, words);
}
/** All that were begun under names that start like this: [[key, words]]. */
export function allBegun(start) {
    let keys = [];
    try { keys = Object.keys(localStorage); } catch { /* none */ }
    return [...new Set([...keys, ...only_here.keys()])].filter(key => key.startsWith(start)).map(key => [key, begun(key)]).filter(([, words]) => words);
}
