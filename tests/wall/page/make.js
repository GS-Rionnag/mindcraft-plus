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
