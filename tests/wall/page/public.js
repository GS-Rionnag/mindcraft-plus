// The owner's side of the page for everyone (README.md): whether it is on, who watches, and what of the notes, films and wishes is
// shown there. Nothing is before the owner said so. The owner wants the live picture and little else, so while it is off there is only
// one small line of it, at the end of the main page, and while it is on one short row at the top; all else is in the list they open.
// While it is on, an element with data-public="<id of an item>", such as "ask 2026-..." or "film ...", gets the check box, whatever
// page draws it.

import { make, put } from '/make.js';

const REST_MS = 5000;
const SURE_MS = 1000;
const STILL_MS = 600;
const KINDS = { ask: 'What you wrote', guest: 'What a guest wrote', film: 'A film', wish: 'A wish' };
let told = null;
let drawn = '';
let laid_out = '';
let still = 0;
let asked = null; // what "Yes, show these" is for

const act = (text, does) => {
    const button = make('button', '', text);
    button.type = 'button';
    button.addEventListener('click', () => {
        button.disabled = true;
        put(problem, '');
        does().catch(error => {
            panel.hidden = false; // the words for it are in there
            draw();
            put(problem, error.message);
        }).finally(() => { button.disabled = false; });
    });
    return button;
};
const line = make('div'), words = make('span'), link = make('a', '', 'Look at it');
line.id = 'public';
line.hidden = true;
link.target = '_blank';
link.rel = 'noopener';
const turn_on = act('Turn on', async () => {
    await ask({ on: true });
    line.scrollIntoView({ block: 'nearest' }); // it has gone to the top, with the list
});
const turn_off = act('Turn off', async () => {
    await ask({ on: false });
    panel.hidden = true;
    draw();
});
const open = act('', () => {
    panel.hidden = !panel.hidden;
    draw();
    if (!panel.hidden) panel.scrollIntoView({ block: 'nearest' });
    return Promise.resolve();
});
const live = make('input'), live_label = make('label', '', live, ' Show live tests publicly. They show the chat in the game, so also all that the bot says'), unnamed = make('p', 'look');
live.type = 'checkbox';
live.addEventListener('change', () => {
    put(problem, '');
    ask({ live: live.checked }).catch(error => {
        live.checked = told.live;
        put(problem, error.message);
    });
});
line.append(words, turn_off, open);
/** For the guests, who are in the list as well. */
const showList = () => {
    panel.hidden = false;
    draw();
};

const panel = make('section'), problem = make('p', 'bad'), all = act('', () => {
    // asked a second time, for those the owner had before them. What arrives now waits, and a double click does not say yes
    asked = fresh().map(({ id, see }) => ({ id, see }));
    sure.disabled = true;
    setTimeout(() => { sure.disabled = false; }, SURE_MS);
    draw();
    return Promise.resolve();
}), sure = act('', () => {
    const these = asked;
    asked = null;
    return ask({ show: these });
}), not_now = act('Not now', () => {
    asked = null;
    draw();
    return Promise.resolve();
}), lists = make('div');
panel.id = 'public_list';
panel.hidden = true;
problem.setAttribute('role', 'status');
panel.append(unnamed, make('p', 'does_all', turn_on, link), make('p', '', 'Nothing you write and no film is on the public page before you say so here. What changes later, such as a new answer, waits for you again. A visitor may have saved what they saw.'), live_label, make('p', 'does_all', all, sure, not_now), problem, lists);
export { line, panel, showList };

const fresh = () => told.items.filter(({ stand }) => stand === 'new' || stand === 'more');

async function ask(what = null) {
    const answer = await fetch('/public', what && { method: 'POST', body: JSON.stringify(what) });
    const wrong = answer.ok ? null : await answer.text() || 'This could not be changed.';
    if (answer.ok) told = await answer.json();
    else if (what) told = await fetch('/public').then(again_told => again_told.json(), () => told);
    draw();
    if (wrong) throw new Error(wrong);
}

const show = ({ id, see }) => ask({ show: [{ id, see }] });
const hide = ({ id }) => ask({ hide: [id] });

function row(item) {
    const { id, kind, title, texts, answers, picture, held, seen, stand, guest } = item;
    const inner = id.slice(kind.length + 1);
    const what = make('div', 'what', make('b', '', `${KINDS[kind === 'ask' && guest ? 'guest' : kind]}${stand === 'more' ? ', changed since you allowed it' : ''}`));
    if (title) what.append(make('p', '', title));
    if (picture) {
        const image = make('img');
        image.src = `/kept/${encodeURIComponent(inner)}`;
        image.alt = 'The picture that goes with it';
        image.loading = 'lazy';
        what.append(image);
    }
    if (kind === 'film') {
        const look = make('a', '', 'See the film');
        look.href = `/film#${encodeURIComponent(inner)}`;
        what.append(look);
    }
    what.append(...texts.map(text => make('p', kind === 'ask' ? 'mine' : '', text)), ...answers.map(text => make('p', 'answer', `Answer: ${text}`)));
    if (seen.length) what.append(make('p', 'look', `Also a name on this computer: ${seen.join(', ')}. Is it meant here?`));
    what.append(...held.map(text => make('p', 'look', text)));
    const does = make('div', 'does');
    if (stand !== 'yes') does.append(act('Show publicly', () => show(item)));
    if (stand !== 'no') does.append(act(stand === 'yes' ? 'Take back' : 'Keep private', () => hide(item)));
    return make('li', '', what, does);
}

function draw() {
    if (!told) return;
    const { on, running, watching, address, items, main } = told;
    place(on);
    line.hidden = !on && !['/', main].includes(location.pathname);
    if (line.hidden) panel.hidden = true;
    put(words, `Public page: ${!on ? 'off.' : running ? `on, ${watching} watching` : 'on, not started'}`);
    link.hidden = !address || !on || !running;
    if (address) link.href = address;
    turn_off.hidden = !on;
    turn_on.hidden = on;
    const many = fresh().length;
    put(open, !panel.hidden ? 'Close the list' : on ? 'Open the list' : 'Set up');
    open.setAttribute('aria-expanded', !panel.hidden);
    live.checked = told.live;
    put(unnamed, told.unnamed ? `Your own name and the name you play under are not on the list of names that never show, so nothing holds them back. They belong into "names" in ${told.unnamed}` : '');
    all.hidden = !many || !!asked;
    sure.hidden = not_now.hidden = !asked;
    put(sure, `Yes, show these ${asked?.length}`);
    put(all, `Show all of these publicly (${many})`);
    const now = JSON.stringify(items);
    if (!panel.hidden && now !== drawn) {
        drawn = now;
        const opened = new Set([...lists.querySelectorAll('details[open]')].map(({ dataset }) => dataset.stand));
        const group = (stand, title) => {
            const those = items.filter(item => item.stand === stand);
            const box = make('details', '', make('summary', '', `${title} (${those.length})`), make('ul', '', ...those.map(row)));
            box.dataset.stand = stand;
            box.open = opened.has(stand);
            return those.length ? [box] : [];
        };
        lists.replaceChildren(make('ul', '', ...fresh().map(row)), ...group('yes', 'Public now'), ...group('no', 'Kept private'));
    }
    document.querySelectorAll('[data-public]').forEach(drawAt);
    const room = `${on} ${panel.hidden}`;
    if (room !== laid_out) {
        dispatchEvent(new Event('resize')); // the pictures take what is left of the window
        // the list has come or gone under the mouse, so the second press of a double click would say yes to whatever is there now
        const inert = (is) => { for (const part of [panel, ...document.querySelectorAll('.public')]) part.inert = is; };
        inert(true);
        clearTimeout(still);
        still = setTimeout(inert, STILL_MS, false);
    }
    laid_out = room;
}

/** Puts the line and the list to the top while the page is on, else to the end. */
function place(on) {
    const where = on ? 'top' : 'end';
    if (line.dataset.at === where) return;
    line.dataset.at = where;
    if (on) {
        document.querySelector('header').append(line);
        document.querySelector('header').after(panel);
    } else document.body.append(line, panel);
}

function drawAt(element) {
    const { public: id, together } = element.dataset;
    const item = told?.items.find(one => one.id === id);
    let box = element.querySelector(':scope > .public');
    if (!item || !told.on) return box?.remove();
    if (!box) {
        const check = make('input'), label = make('label', '', check, make('span'));
        check.type = 'checkbox';
        check.addEventListener('change', () => {
            const now = told.items.find(one => one.id === element.dataset.public);
            if (!now) return;
            (check.checked ? show(now) : hide(now)).catch(error => {
                drawAt(element);
                put(box.lastChild, error.message);
            });
        });
        box = make('div', 'public', label, make('p'));
        element.append(box);
    }
    box.querySelector('input').checked = item.stand === 'yes';
    put(box.querySelector('span'), ` Show publicly${together > 1 ? ` (all ${together} notes that were sent together)` : ''}${item.stand === 'more' ? '. It has changed since you allowed it, and the new part is not shown' : ''}`);
    put(box.lastChild, [...item.held, item.seen.length ? `Also a name on this computer: ${item.seen.join(', ')}.` : ''].filter(text => text).join(' '));
}

new MutationObserver(changes => {
    for (const { type, target } of changes) if (type === 'attributes') drawAt(target);
    document.querySelectorAll('[data-public]').forEach(element => { if (!element.querySelector(':scope > .public')) drawAt(element); });
})
    .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-public'] });
const again = () => { if (!document.hidden) ask().catch(() => { line.hidden = panel.hidden = true; }); };
setInterval(again, REST_MS);
document.addEventListener('visibilitychange', again);
again();
