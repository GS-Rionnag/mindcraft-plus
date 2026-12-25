// The owner's side of the page for everyone (README.md): whether it is on, who watches, and at each note whether it is shown there.
// An element with data-public="<id of a letter or film>" gets the check box, whatever page draws it.

import { make, put } from '/make.js';

const REST_MS = 5000;
let told = null;

const line = make('p');
line.id = 'public';
const words = make('span'), link = make('a', '', 'Look at it'), turn = make('button'), held = make('details', '', make('summary'), make('ul'));
turn.type = 'button';
link.target = '_blank';
link.rel = 'noopener';
line.hidden = true;
line.append(words, link, turn, held);
document.querySelector('header').append(line);

async function ask(what = null) {
    const answer = await fetch('/public', what && { method: 'POST', body: JSON.stringify(what) });
    if (!answer.ok) throw new Error(await answer.text() || 'This could not be changed.');
    told = await answer.json();
    draw();
}

function draw() {
    if (!told) return;
    const { on, running, watching, address, others } = told;
    line.hidden = false;
    put(words, `Public page: ${!on ? 'off' : running ? `on, ${watching} watching` : 'not started'}`);
    link.hidden = !address || !on || !running;
    if (address) link.href = address;
    put(turn, on ? 'Turn off' : 'Turn on');
    const all = [...Object.values(told.held).flat(), ...others];
    held.hidden = !all.length;
    put(held.firstChild, `${all.length} held back`);
    if (held.lastChild.dataset.drawn !== all.join('\n')) {
        held.lastChild.dataset.drawn = all.join('\n');
        held.lastChild.replaceChildren(...all.map(text => make('li', '', text)));
    }
    document.querySelectorAll('[data-public]').forEach(drawAt);
}

function drawAt(element) {
    const { public: id, together } = element.dataset;
    if (!told || !id) return;
    let box = element.querySelector(':scope > .public');
    if (!box) {
        const check = make('input'), label = make('label', '', check, make('span'));
        check.type = 'checkbox';
        check.addEventListener('change', () => {
            ask({ id: element.dataset.public, hidden: check.checked }).catch(error => {
                check.checked = !check.checked;
                put(box.lastChild, error.message);
            });
        });
        box = make('div', 'public', label, make('p'));
        element.append(box);
    }
    box.querySelector('input').checked = told.hidden.includes(id);
    put(box.querySelector('span'), ` Do not show publicly${together > 1 ? ` (all ${together} notes that were sent together)` : ''}`);
    put(box.lastChild, (told.held[id] ?? []).join(' '));
}

turn.addEventListener('click', () => {
    turn.disabled = true;
    ask({ on: !told.on }).catch(error => put(words, error.message)).finally(() => { turn.disabled = false; });
});
new MutationObserver(changes => {
    for (const { type, target } of changes) if (type === 'attributes') drawAt(target);
    document.querySelectorAll('[data-public]').forEach(element => { if (!element.querySelector(':scope > .public')) drawAt(element); });
})
    .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-public'] });
const again = () => { if (!document.hidden) ask().catch(() => { line.hidden = true; }); };
setInterval(again, REST_MS);
document.addEventListener('visibilitychange', again);
again();
