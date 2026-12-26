// Everything the owner asked for, and how far it is.

import { $, make, put } from '/make.js';

const NONE = { there: 'Nothing yet.', checked: 'Nothing is being checked.', built: 'Nothing is being built.' };
let drawn = null;

const day = (since) => {
    const at = since && new Date(`${since}T12:00`);
    return at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString([], { day: 'numeric', month: 'short' }) : '';
};

async function draw() {
    try {
        const text = await (await fetch('/wishes')).text();
        put($('trouble'), '');
        if (text === drawn) return;
        const groups = JSON.parse(text);
        drawn = text;
        for (const [name, none] of Object.entries(NONE)) {
            put($(`${name}_count`), groups[name].length ? String(groups[name].length) : '');
            $(name).replaceChildren(...groups[name].map(({ say, since }) => make('li', '', make('span', '', say), make('time', '', day(since)))));
            if (!groups[name].length) $(name).append(make('li', 'empty', none));
        }
    } catch {
        put($('trouble'), 'The page has no server. Start it with: npm run wall');
    }
}

setInterval(() => { if (!document.hidden) draw().catch(() => {}); }, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) draw().catch(() => {}); });
draw().catch(() => {});
