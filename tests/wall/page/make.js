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

/** Writes what of the owner's wishes is in the version on the screen, and what is not. */
export function drawVersion(box, version) {
    const text = JSON.stringify(version);
    if (box.dataset.drawn === text) return;
    box.dataset.drawn = text;
    box.hidden = !version;
    if (!version) return;
    const { known, missing, there, building } = version;
    const all = (sentences) => `${sentences.map(inner).join('; ')}.`;
    const lines = [
        !known ? make('p', '', make('b', '', 'Version not known')) : missing.length ? make('p', '', make('b', '', 'Not in this version yet: '), all(missing)) : null,
        building.length ? make('p', 'building', 'Still being worked on: ', all(building)) : null,
        there.length ? make('details', '', make('summary', '', `Already in this version (${there.length})`), make('p', '', all(there))) : null,
    ];
    box.replaceChildren(...lines.filter(line => line));
}
