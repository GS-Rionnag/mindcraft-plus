// The studies that agents write, in simple Markdown: headings, paragraphs, lists, tables and pictures beside the text. All else stays
// text. Nothing of it is ever html, and a link shows its words only. tests/unit/findings.test.js runs it without a browser.

// none of these may try the same signs in many ways: the server reads a study too, and one line could stop it for a minute
const HEADING = /^(#{1,6})\s+(\S.*)$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const PICTURE = /^!\[([^\]]*)\]\(([^)]+)\)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s*(```|~~~)/;
const DASHES = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const LONGEST = 20000; // signs in a line that is looked through for bold words and links
const DEEPEST = 12; // lists in lists

/** The file a picture names, as it is called on the disk: "my%20shot.png" is "my shot.png". */
function fileOf(given) {
    const name = given.trim().replace(/^<|>$/g, '').replace(/^\.\//, '');
    try { return decodeURIComponent(name); } catch { return name; }
}

/** The cells of a row. "\|" is a sign in a cell and ends none. */
const cells = (row) => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|'));
const isTable = (lines, i) => lines[i].includes('|') && !!lines[i + 1]?.includes('-') && DASHES.test(lines[i + 1]) && cells(lines[i]).length === cells(lines[i + 1]).length;
const begins = (lines, i) => HEADING.test(lines[i]) || ITEM.test(lines[i]) || PICTURE.test(lines[i].trim()) || RULE.test(lines[i]) || FENCE.test(lines[i]) || isTable(lines, i);

/** @returns {Object[]} {kind: 'heading', level, text}, {kind: 'text', text}, {kind: 'list', ordered, first, items: [{text, inner: lists}]}, {kind: 'table', head, rows}, {kind: 'picture', file, text}, {kind: 'code', text} or {kind: 'rule'} */
export function parse(markdown) {
    const lines = markdown.replaceAll('\r\n', '\n').split('\n');
    const blocks = [];
    for (let i = 0; i < lines.length;) {
        const line = lines[i];
        if (!line.trim()) {
            i++;
        } else if (FENCE.test(line)) {
            const [, sign] = line.match(FENCE);
            const inside = [];
            for (i++; i < lines.length && !lines[i].trim().startsWith(sign); i++) inside.push(lines[i]);
            i++;
            blocks.push({ kind: 'code', text: inside.join('\n') });
        } else if (HEADING.test(line)) {
            const [, signs, text] = line.match(HEADING);
            blocks.push({ kind: 'heading', level: signs.length, text: text.trimEnd().replace(/ #+$/, '').trimEnd() });
            i++;
        } else if (RULE.test(line)) {
            blocks.push({ kind: 'rule' });
            i++;
        } else if (PICTURE.test(line.trim())) {
            const [, text, file] = line.trim().match(PICTURE);
            blocks.push({ kind: 'picture', file: fileOf(file), text });
            i++;
        } else if (isTable(lines, i)) {
            const head = cells(line), rows = [];
            for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
            blocks.push({ kind: 'table', head, rows: rows.map(row => head.map((_, at) => row[at] ?? '')) });
        } else if (ITEM.test(line)) {
            i = list(lines, i, blocks);
        } else {
            const text = [line.trim()];
            for (i++; i < lines.length && lines[i].trim() && !begins(lines, i); i++) text.push(lines[i].trim());
            blocks.push({ kind: 'text', text: text.join(' ') });
        }
    }
    return blocks;
}

/** Reads a list with those inside it, puts it into blocks and says where it ends. */
function list(lines, i, blocks) {
    const open = []; // [{deep, list}], the innermost last
    for (; i < lines.length; i++) {
        const item = lines[i].match(ITEM);
        if (!lines[i].trim()) {
            // an empty line ends it, unless another point or more to this one follows
            if (!lines[i + 1]?.trim() || !ITEM.test(lines[i + 1]) && !/^\s{2,}/.test(lines[i + 1])) break;
        } else if (item && !RULE.test(lines[i])) {
            const [, space, sign, text] = item;
            const deep = space.replaceAll('\t', '    ').length, ordered = /\d/.test(sign);
            while (open.length && deep < open.at(-1).deep) open.pop();
            if (open.length && deep < open.at(-1).deep + 2 && open.at(-1).list.ordered !== ordered) open.pop();
            if (!open.length || deep >= open.at(-1).deep + 2 && open.length < DEEPEST) {
                const fresh = { kind: 'list', ordered, first: ordered ? parseInt(sign, 10) : 1, items: [] };
                (open.at(-1)?.list.items.at(-1).inner ?? blocks).push(fresh);
                open.push({ deep, list: fresh });
            }
            open.at(-1).list.items.push({ text, inner: [] });
        } else if (begins(lines, i) && !/^\s/.test(lines[i])) {
            break;
        } else {
            open.at(-1).list.items.at(-1).text += ` ${lines[i].trim()}`;
        }
    }
    return i;
}

/** The pieces of a line: [{text, style: null | 'b' | 'i' | 'code'}]. */
export function pieces(text) {
    if (text.length > LONGEST) return [{ text, style: null }];
    const found = [];
    const add = (piece, style = null) => { if (piece) found.push({ text: piece, style }); };
    let at = 0;
    for (const { 0: all, index, 1: code, 2: strong, 3: soft, 4: link } of text.matchAll(/`([^`]+)`|\*\*(?=\S)(.+?)(?<=\S)\*\*|(?<![\w*])\*(?=[^\s*])([^*]+?)(?<=\S)\*(?![\w*])|!?\[([^\]]*)\]\([^)]*\)/g)) {
        add(text.slice(at, index));
        if (code !== undefined) add(code, 'code');
        else if (strong !== undefined) add(strong, 'b');
        else if (soft !== undefined) add(soft, 'i');
        else add(link);
        at = index + all.length;
    }
    add(text.slice(at));
    return found;
}
