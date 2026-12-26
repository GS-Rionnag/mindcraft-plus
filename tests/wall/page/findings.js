// What an agent found, on the film: a list beside it, the words below the picture and the drawing on it while the film is in that
// stretch, and a colour of its own on the strips. film.js says where the film is and moves it. tests/wall/findings.js reads the file.

import { $, make, put } from '/make.js';

const SWITCH = 'findings-hidden';
const FAULTS = 5; // that are told, or many would push the notes away

const act = (text, does, name = '') => {
    const button = make('button', name, text);
    button.type = 'button';
    button.addEventListener('click', does);
    return button;
};

export class Findings {
    /**
     * @param {Object} does - frameAt(seconds), where({from, to}): its place in words, play({from, to}): that stretch once, write({title, from, to}): begins
     *   a note about it, forget(): the note is about it no more, changed(): the picture has to be laid out again. Stretches are in frames.
     */
    constructor(does) {
        this.does = does;
        this.all = [];
        this.chapters = [];
        this.chosen = null; // the one that was clicked, where several are at one place
        this.at = null; // the one that shows
        this.told = '';
        try { this.hidden = localStorage.getItem(SWITCH) === 'yes'; } catch { this.hidden = false; }

        this.box = make('section');
        this.box.id = 'found';
        this.list = make('ol');
        this.list.id = 'found_list';
        this.faults = make('p');
        this.faults.id = 'found_faults';
        this.study = make('a', '', 'Read the whole study');
        this.study.id = 'read_study';
        this.check = make('input');
        this.check.type = 'checkbox';
        this.check.checked = !this.hidden;
        this.check.addEventListener('change', () => this._hide(!this.check.checked));
        this.label = make('label', '', this.check, ' Show what was found');
        this.box.append(make('div', 'notes_head', make('h2', '', 'What was found'), this.label), this.list, this.faults, this.study);
        this.now = make('div', '', make('b'), make('p'));
        this.now.id = 'found_now';
        this.about = make('p', '', make('span'), act('Not about it', () => does.forget()));
        this.about.id = 'about_found';
        $('note').after(this.box);
        $('stage').after(this.now);
        $('stretch').before(this.about);
        // as in film.js: a click must not leave the keyboard on a button, where Space would press it again
        this.box.addEventListener('mousedown', event => {
            if (!event.target.closest('button')) return;
            event.preventDefault();
            document.activeElement?.blur();
        });
        this.set({ id: null });
    }

    _hide(hidden) {
        this.hidden = hidden;
        try { localStorage.setItem(SWITCH, hidden ? 'yes' : 'no'); } catch { /* then until the page is closed */ }
        this.check.blur(); // the keys are the film's
        this._draw();
        this.does.changed();
    }

    /** For another film, or when its file has changed. @param {Object} film - {id, found: {chapters, findings, report, faults}} */
    set({ id, found = null }) {
        const told = JSON.stringify([id, found]);
        if (told === this.told) return;
        this.told = told;
        const { frameAt } = this.does;
        const inFrames = ({ from, to, ...known }) => ({ ...known, from: frameAt(from), to: Math.max(frameAt(from), frameAt(to)) });
        this.all = (found?.findings ?? []).map(inFrames);
        this.chapters = (found?.chapters ?? []).map(chapter => ({ ...inFrames(chapter), seconds: chapter.to - chapter.from }));
        this.chosen = this.at = null;
        this.report = !!found?.report;
        this.study.href = `/study#${id}`;
        const faults = found?.faults ?? [];
        put(this.faults, [...faults.slice(0, FAULTS), faults.length > FAULTS && `And ${faults.length - FAULTS} more.`].filter(text => text).join(' '));
        this.rows = this.all.map(finding => make('li', '',
            act(finding.title, () => {
                this.chosen = finding;
                this.does.play(finding);
            }, 'title'),
            make('div', 'foot', make('span', '', this.does.where(finding)), act('Write about this', () => this.does.write(finding)))));
        this.list.replaceChildren(...this.rows);
        this._draw();
    }

    _draw() {
        const any = this.all.length > 0;
        this.box.hidden = !any && !this.report && !this.faults.textContent;
        this.label.hidden = !any;
        this.list.hidden = !any || this.hidden;
        this.study.hidden = !this.report || any && this.hidden;
        this.faults.hidden = !this.faults.textContent || any && this.hidden;
        this.now.hidden = !any || this.hidden;
        this._show(this.at, true);
    }

    /** How much of the window the words take below the picture, also while there are none, or everything would jump. */
    get room() { return this.now.hidden ? 0 : this.now.offsetHeight + 8; }

    /** The stretches for the strips. */
    get spans() { return this.hidden ? [] : this.all; }

    /** Shows what is there at this frame, with its drawing on the picture. */
    drawAt(frame, pen, width, height) {
        const here = ({ from, to }) => frame >= from && frame <= to;
        if (this.chosen && !here(this.chosen)) this.chosen = null;
        const finding = this.hidden ? null : this.chosen ?? this.all.findLast(here) ?? null;
        this._show(finding);
        if (finding) drawAll(pen, finding.draw, width, height);
    }

    _show(finding, anew = false) {
        if (finding === this.at && !anew) return;
        this.at = finding;
        const [title, text] = this.now.children;
        this.now.classList.toggle('on', !!finding);
        put(title, finding?.title ?? '');
        put(text, finding?.text ?? '');
        this.now.scrollTop = 0;
        this.rows?.forEach((row, i) => row.classList.toggle('on', this.all[i] === finding));
        const row = this.rows?.[this.all.indexOf(finding)];
        if (!row) return;
        // only the list moves, never the page
        const { list } = this;
        if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
        else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
    }

    /** What the note in the form is about. */
    drawNote({ finding }) {
        this.about.hidden = !finding;
        put(this.about.firstChild, finding ? `About "${finding}"` : '');
    }
}

function drawAll(pen, drawings, width, height) {
    const thick = Math.max(3, width / 320);
    pen.lineCap = pen.lineJoin = 'round';
    // dark around bright, to be seen on snow and in a cave. Another colour than what the owner draws
    for (const [colour, extra] of [['#0a1226cc', 2.5], ['#6fd3ff', 0]]) {
        pen.strokeStyle = colour;
        pen.lineWidth = thick + extra;
        for (const { line, circle } of drawings) {
            pen.beginPath();
            if (circle) pen.arc(circle[0] * width, circle[1] * height, circle[2] * width, 0, 2 * Math.PI);
            else {
                pen.moveTo(line[0][0] * width, line[0][1] * height);
                for (const [x, y] of line) pen.lineTo(x * width + 0.1, y * height); // a line without any length would show no dot
            }
            pen.stroke();
        }
    }
}
