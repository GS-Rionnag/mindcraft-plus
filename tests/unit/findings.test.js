import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Feedback } from '../wall/feedback.js';
import { Films } from '../wall/films.js';
import { foundIn, reportOf, reportPicture } from '../wall/findings.js';
import { parse, pieces } from '../wall/page/markdown.js';
import { filmForAll } from '../wall/public_view.js';
import { Recordings } from '../wall/recordings.js';
import { Wall, serve } from '../wall/server.js';
import { madeFilm } from './helpers/film.js';

const made = [];
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });
function folder(told, name = 'walk') {
    const dir = mkdtempSync(path.join(tmpdir(), 'findings-'));
    made.push(dir);
    writeFileSync(path.join(dir, `${name}.mp4`), madeFilm(name));
    if (told !== undefined) writeFileSync(path.join(dir, `${name}.json`), typeof told === 'string' ? told : JSON.stringify(told));
    return { dir, file: path.join(dir, `${name}.mp4`) };
}
const finding = { from: 0.1, to: 0.2, title: 'You look ahead', text: ' Two sentences. ', draw: [{ line: [[0.4, 0.5], [0.6, 0.5]] }, { circle: [0.5, 0.5, 0.06] }] };

test('what an agent found is read, sorted by time, and what is wrong is left out and named', () => {
    const { file } = folder({ chapters: [{ title: 'Second', from: 0.3, to: 9 }, { title: 'First', from: 0, to: 0.3 }], report: 'gone.md',
        findings: [{ ...finding, from: 0.3, to: 0.4, draw: [{ circle: [0.5, 0.5, 2] }] }, finding, { ...finding, title: '' }, { ...finding, from: '1' }, { ...finding, from: 0.3, to: 0.1 }, { ...finding, from: 70, to: 71 }, null] });
    const { chapters, findings, report, faults } = foundIn(file, 0.5);
    assert.deepEqual(chapters, [{ title: 'First', from: 0, to: 0.3 }]);
    assert.deepEqual(findings, [{ ...finding, text: 'Two sentences.' }, { ...finding, from: 0.3, to: 0.4, text: 'Two sentences.', draw: [] }]);
    assert.equal(report, null);
    assert.deepEqual(faults.map(text => text.split(':')[0].split('.')[0]), ['Chapter 1 is left out', 'A drawing of finding 1 is left out', 'Finding 3 is left out', 'Finding 4 is left out', 'Finding 5 is left out', 'Finding 6 is left out', 'Finding 7 is left out', 'The study is not there']);
    assert.deepEqual(foundIn(folder().file, 0.5), { chapters: [], findings: [], report: null, faults: [] });
    assert.match(foundIn(folder('{"findings": [').file, 0.5).faults[0], /cannot be read/);
    assert.deepEqual(foundIn(folder({ findings: {}, chapters: null }).file, 0.5).faults, ['"findings" is no list.']);
    // rounded up by whoever wrote it
    assert.equal(foundIn(folder({ findings: [{ ...finding, to: 0.6 }] }).file, 0.5).findings[0].to, 0.5);
});

test('of the files beside a film only the study and the pictures in it can be read', () => {
    const { dir, file } = folder({ report: 'walk.md' });
    writeFileSync(path.join(dir, 'walk.md'), '# A\n\n![one](./a b.png)\n![two](two.png)\n![up](../up.png)');
    for (const name of ['a b.png', 'two.png', 'other.png']) writeFileSync(path.join(dir, name), 'png');
    assert.match(reportOf(file, 0.5), /^# A/);
    assert.equal(reportPicture(file, 0.5, 'a b.png'), path.join(dir, 'a b.png'));
    assert.equal(reportPicture(file, 0.5, 'two.png'), path.join(dir, 'two.png'));
    for (const name of ['other.png', '../up.png', 'walk.json', 'walk.md']) assert.equal(reportPicture(file, 0.5, name), null, name);
    for (const report of ['../walk.md', 'C:\\x.md', 'walk.json', 5, 'walk.md\0']) {
        writeFileSync(path.join(dir, 'walk.json'), JSON.stringify({ report }));
        assert.equal(reportOf(file, 0.5), null, String(report));
    }
});

test('the page gets what was found, the study and its pictures, and the letter names the finding of a note', async () => {
    const { dir, file } = folder({ findings: [finding], chapters: [{ title: 'All', from: 0, to: 0.5 }], report: 'walk.md' });
    writeFileSync(path.join(dir, 'walk.md'), '![x](x.png)');
    writeFileSync(path.join(dir, 'x.png'), 'png');
    writeFileSync(path.join(dir, 'y.png'), 'png');
    const letters = [];
    const mailbox = { handle: null, send: (to, subject, body) => { letters.push(readFileSync(body, 'utf8')); return Promise.resolve('msg_1'); }, mail: () => Promise.resolve([]) };
    const wall = new Wall({ machines: [], feedback: new Feedback(path.join(dir, 'feedback'), mailbox), who: () => Promise.resolve([]), films: new Films({ from: [file], dir: path.join(dir, 'notes') }), recordings: new Recordings(path.join(dir, 'recordings')) });
    const server = await serve(wall, 0);
    const at = `http://127.0.0.1:${server.address().port}`;
    try {
        const [{ id }] = await (await fetch(`${at}/films`)).json();
        const film = await (await fetch(`${at}/films/${id}`)).json();
        assert.deepEqual([film.found.findings.length, film.found.chapters.length, film.found.report], [1, 1, 'walk.md']);
        assert.ok(!JSON.stringify(film).includes(JSON.stringify(dir).slice(1, -1)), 'no path goes to the page');
        assert.deepEqual(await (await fetch(`${at}/films/${id}/report`)).json(), { name: 'walk', text: '![x](x.png)' });
        const statuses = [];
        for (const name of ['x.png', 'y.png', '..%2Fx.png', 'walk.json']) statuses.push((await fetch(`${at}/films/${id}/report/${name}`)).status);
        assert.deepEqual(statuses, [200, 404, 404, 404]);
        for (const page of ['study', 'study.js', 'markdown.js', 'findings.js', 'findings.css']) assert.equal((await fetch(`${at}/${page}`)).status, 200, page);

        const { note } = await wall.noteFilm(id, 'keep', { note: { from: 2, to: 4, text: 'yes, always', finding: 'You look\nahead' } });
        assert.equal(note.finding, 'You look ahead');
        const plain = await wall.noteFilm(id, 'keep', { note: { from: 5, to: 5, text: 'other', finding: null } });
        assert.ok(!('finding' in plain.note));
        await assert.rejects(wall.noteFilm(id, 'keep', { note: { from: 5, to: 5, text: 'x', finding: { a: 1 } } }), /cannot be kept/);
        await wall.noteFilm(id, 'send', {});
        assert.match(letters[0], /yes, always"\nIt is about what an agent found there: "You look ahead"\./);
        assert.equal(letters[0].match(/an agent found/g).length, 1);

        // everyone sees nothing of it
        const known = await wall.film(id);
        const shown = JSON.stringify(filmForAll({ listed: wall.filmList()[0], known, kept: { id: 'a', poster: 'b', width: 640, height: 360, times: known.times, end: known.end, size: 1 }, asks: new Map([[known.notes[0].letter, { id: 'c', texts: ['yes, always'] }]]) }));
        assert.ok(shown.includes('yes, always') && !/You look|Two sentences|walk\.md/.test(shown), shown);
        // the file changes while the page is open, also into one that cannot be read
        writeFileSync(path.join(dir, 'walk.json'), '{"findings": [');
        assert.match((await wall.film(id)).found?.faults[0] ?? '', /cannot be read/);

        // made again under the same name: the old one does not get what was found in the new one
        writeFileSync(path.join(dir, 'walk.json'), JSON.stringify({ findings: [finding] }));
        writeFileSync(file, madeFilm('again'));
        const [now, old] = wall.filmList();
        assert.deepEqual([(await wall.film(now.id)).found.findings.length, old.id, (await wall.film(old.id)).found], [1, id, null]);
    } finally {
        server.closeAllConnections();
        server.close();
    }
});

test('a copy of a film in another folder shows what was found beside either', () => {
    const { dir, file } = folder();
    mkdirSync(path.join(dir, 'copy'));
    writeFileSync(path.join(dir, 'copy', 'same.mp4'), readFileSync(file));
    writeFileSync(path.join(dir, 'copy', 'same.json'), JSON.stringify({ findings: [finding] }));
    const films = new Films({ from: [dir], dir: path.join(dir, 'notes') });
    const [{ id }, ...others] = films.list();
    assert.deepEqual([others.length, films.get(id).found_at], [0, path.join(dir, 'copy', 'same.mp4')]);
});

test('simple Markdown is read, and all else stays text', () => {
    assert.deepEqual(parse('# One *two* #\r\n\r\nfirst line\r\nsecond line\r\n\r\n<script>alert(1)</script>\n---\n![A tree](./tree.png)'), [
        { kind: 'heading', level: 1, text: 'One *two*' }, { kind: 'text', text: 'first line second line' }, { kind: 'text', text: '<script>alert(1)</script>' }, { kind: 'rule' }, { kind: 'picture', file: 'tree.png', text: 'A tree' }]);
    assert.deepEqual(parse('| a | b |\n| --- | ---: |\n| 1 \\| 2 | 3 |\n| only |\nafter'), [{ kind: 'table', head: ['a', 'b'], rows: [['1 | 2', '3'], ['only', '']] }, { kind: 'text', text: 'after' }]);
    assert.deepEqual(parse('3. one\n   goes on\n   - in it\n   - too\n4. two\n\n5. three\n\ntext'), [
        { kind: 'list', ordered: true, first: 3, items: [{ text: 'one goes on', inner: [{ kind: 'list', ordered: false, first: 1, items: [{ text: 'in it', inner: [] }, { text: 'too', inner: [] }] }] }, { text: 'two', inner: [] }, { text: 'three', inner: [] }] },
        { kind: 'text', text: 'text' }]);
    assert.deepEqual(parse('text\n- a\n# b\n```\n# c\n```'), [{ kind: 'text', text: 'text' }, { kind: 'list', ordered: false, first: 1, items: [{ text: 'a', inner: [] }] }, { kind: 'heading', level: 1, text: 'b' }, { kind: 'code', text: '# c' }]);
    assert.deepEqual(parse('a | b\nno table'), [{ kind: 'text', text: 'a | b no table' }]);
    assert.deepEqual(parse('- a\n  - b\n - c'), [{ kind: 'list', ordered: false, first: 1, items: [{ text: 'a', inner: [{ kind: 'list', ordered: false, first: 1, items: [{ text: 'b', inner: [] }] }] }, { text: 'c', inner: [] }] }]);
    const plain = (text) => pieces(text).map(({ text: words, style }) => style ? `${style}(${words})` : words).join('');
    assert.equal(plain('a **b** and *c*, `d*e*`, 2 * 3 * 4, file_name_x, [here](https://x.y) end'), 'a b(b) and i(c), code(d*e*), 2 * 3 * 4, file_name_x, here end');
});
