// The study to a film, to be read. What an agent wrote is put in as text, never as html.

import { $, LOST, make, put } from '/make.js';
import { parse, pieces } from '/markdown.js';

const inline = (text) => pieces(text).map(({ text: words, style }) => style ? make(style, '', words) : words);

function drawBlock(block, id) {
    const { kind, text } = block;
    if (kind === 'heading') return make(`h${Math.min(block.level, 4)}`, '', ...inline(text));
    if (kind === 'text') return make('p', '', ...inline(text));
    if (kind === 'code') return make('pre', '', text);
    if (kind === 'rule') return make('hr');
    if (kind === 'list') {
        const list = make(block.ordered ? 'ol' : 'ul', '', ...block.items.map(item => make('li', '', ...inline(item.text), ...item.inner.map(inner => drawBlock(inner, id)))));
        if (block.ordered) list.start = block.first;
        return list;
    }
    if (kind === 'picture') {
        const image = make('img'), figure = make('figure', '', image, text ? make('figcaption', '', text) : null);
        image.src = `/films/${id}/report/${encodeURIComponent(block.file)}`;
        image.alt = text;
        image.addEventListener('error', () => image.replaceWith(make('p', 'gone', 'This picture is not there. It has to be a .png beside the film.')));
        return figure;
    }
    // wide ones are moved to the side by themselves, and the text stays where it is
    const row = (cells, tag) => make('tr', '', ...cells.map(cell => make(tag, '', ...inline(cell))));
    const table = make('div', 'table', make('table', '', make('thead', '', row(block.head, 'th')), make('tbody', '', ...block.rows.map(cells => row(cells, 'td')))));
    table.tabIndex = 0;
    return table;
}

async function begin() {
    const id = location.hash.slice(1);
    $('back_to_film').href = `/film#${id}`;
    try {
        const answer = await fetch(`/films/${encodeURIComponent(id)}/report`);
        if (!answer.ok) return put($('trouble'), 'There is no study to this film.');
        const { name, text } = await answer.json();
        const blocks = parse(text);
        put($('trouble'), '');
        $('study').replaceChildren(...blocks.map(block => drawBlock(block, id)));
        document.title = blocks.find(({ kind }) => kind === 'heading')?.text ?? `The study to ${name}`;
    } catch { put($('trouble'), LOST); }
}
addEventListener('hashchange', begin);
begin().catch(() => {});
