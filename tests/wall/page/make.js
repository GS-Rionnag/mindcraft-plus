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
