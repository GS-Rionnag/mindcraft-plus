import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { meant } from '../skills/names.js';
import { KeptFile, hash } from './store.js';
import { Yours, oneLine, placeText } from './yours.js';

// What the bot remembers for good: what was in the chests it opened, and what the owner told it to leave alone.
// Everything is noted by the world and dimension it is in. The address of a server is in none of it, not in files either.

export const NEAR = 32; // blocks. It goes to a chest this near by itself, and further ones are the model's to choose
const FRESH_MS = 10 * 60 * 1000; // what was seen no longer ago than this it need not look at again
const MOST_CHESTS = 500; // of a dimension
const MOST_TOLD = 20; // bans by outside agents
const MOST_LINES = 10;
const MOST_BANS = 3; // lines of those
const MOST_CHANGES = 2;
const DAY_MS = 24 * 60 * 60 * 1000;

const CHESTS = ['chest', 'trapped_chest', 'barrel'];
const PAIRS = ['chest', 'trapped_chest']; // two of these make a double one
const OPENS = [...CHESTS, 'furnace', 'blast_furnace', 'smoker', 'crafting_table'];
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const ALONG = { north: 0, south: 0, east: 2, west: 2 }; // the axis on which the halves of a chest lie, by where it faces
const SAY_NOTHING = new Set('the and for you get with from into some all any what where which there this that have has can need want block item chest barrel box put take bring look'.split(' '));

const beside = (a, b) => a[1] === b[1] && Math.abs(a[0] - b[0]) + Math.abs(a[2] - b[2]) === 1;
const awayFrom = ({ x, y, z }, at) => Math.hypot(at[0] + 0.5 - x, at[1] + 0.5 - y, at[2] + 0.5 - z);
const column = (x, z) => x * 2 ** 26 + z; // no two are the same within the 30 million blocks of a world
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24);
const singular = (word) => word.replace(/s$/, '');

/** How many, as a person remembers it. */
export function roughly(count) {
    if (count === 1) return 'one';
    if (count <= 8) return 'a few';
    if (count <= 24) return 'some';
    if (count <= 45) return 'about half a stack';
    if (count <= 96) return 'about a stack';
    return `about ${Math.round(count / 64)} stacks`;
}

/** How long ago, as a person says it. */
export function when(then, now = Date.now()) {
    const minutes = Math.round((now - then) / 60000);
    if (minutes < 0) return 'earlier'; // the clock was set back
    if (minutes < 2) return 'just now';
    if (minutes < 90) return `${minutes} minutes ago`;
    const days = Math.round((new Date(now).setHours(12, 0, 0, 0) - new Date(then).setHours(12, 0, 0, 0)) / DAY_MS);
    if (!days) return `${Math.round(minutes / 60)} hours ago`;
    return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** Whether an item is one that is spoken of: "get me iron" is about iron_ingot too. @returns {function(string): boolean} */
function spokenOf(text) {
    const words = [...new Set(text.toLowerCase().replaceAll('minecraft:', '').split(/[^a-z0-9_]+/))].filter(word => word.length > 2 && !SAY_NOTHING.has(word));
    const tests = words.map(word => {
        const kind = meant(word), plain = singular(word);
        return word.includes('_') ? item => singular(item) === plain : item => kind(item) || item.split('_').some(part => singular(part) === plain);
    });
    return item => tests.some(test => test(item));
}

/** An address would go into prompts and logs with the name. */
const isAddress = (name) => /\d+\.\d+\.\d+\.\d+|::|:\d{2,5}\b|\blocalhost\b|[\w-]\.[a-z]{2,}\b/i.test(name);

export class Notebook {
    /**
     * @param {string | null} folder - where the notes are kept. Without one they last until the program ends.
     * @param {function(number, number, number): Object} [block] - the block seen last at a place, as WorldMemory.get.
     */
    constructor(folder = null, block = () => undefined) {
        this.folder = folder;
        this.block = block;
        this.news = []; // what the owner has to be told
        this.yours = new Yours(folder && path.join(folder, 'yours.txt'), text => this.news.push(text));
        this.places = new Map(); // what is noted, by the folder of a world and the dimension
        this.changes = []; // what was not as remembered: {text, at}
        this.world = null; // as the mod names it, with the address of a server in it
        this.key = null; // of the world, as its folder is named
        this.dimension = null;
        this.visit = null; // the key of this visit to a server, null in a world of the owner's own
        this.place = this._empty();
        this.given = []; // bans of this visit
        this.server_file = new KeptFile(folder && path.join(folder, 'servers.txt'));
        this.servers = { visit: null, current: null, names: {}, ...this._parse(this.server_file.read()) };
    }

    _parse(text) {
        try {
            return JSON.parse(text);
        } catch {
            return null;
        }
    }

    // ---- where one is ----

    /** The player is in this dimension of this world now. */
    enter(world, dimension) {
        if (!world || world === this.world && dimension === this.dimension) return;
        if (world !== this.world) this._enterWorld(world);
        this.dimension = slug(dimension);
        this.place = this._placeOf(this.key, this.dimension);
        this.world = world;
        this.changes = [];
    }

    _enterWorld(world) {
        if (!world.startsWith('server:')) {
            this.visit = null;
            this.key = `world-${slug(world.replace(/^single:|#\d*$/g, ''))}-${hash(world, 8)}`;
            return;
        }
        // each visit is a world of its own, since another one may be behind the same address
        this.visit = `visit-${hash(world)}`;
        this.given = [];
        if (this.servers.visit !== this.visit) {
            this._saveServers({ visit: this.visit, current: null });
            this._forgetVisits();
        }
        this.key = this.servers.current ?? this.visit;
    }

    _saveServers(changes) {
        Object.assign(this.servers, changes);
        this.server_file.save(JSON.stringify(this.servers));
    }

    /** What was noted on a server that got no name ends with the visit. */
    _forgetVisits() {
        const past = (name) => name.startsWith('visit-') && !name.startsWith(this.visit);
        for (const key of this.places.keys()) if (past(key)) this.places.delete(key);
        if (!this.folder || !existsSync(this.folder)) return;
        for (const name of readdirSync(this.folder).filter(past)) rmSync(path.join(this.folder, name), { recursive: true, force: true });
    }

    /** The name the owner gave the server, or null. */
    get server() {
        return this.visit && this.servers.names[this.servers.current] || null;
    }

    /**
     * The owner says which server this is. What was noted on this visit counts for it from now on.
     * @returns {{text: string, done: boolean}} what to tell the owner and the model.
     */
    nameServer(given) {
        const name = oneLine(given).replaceAll('"', '').slice(0, 40);
        if (!this.world) return { done: false, text: 'You are not in a world.' };
        if (!this.visit) return { done: false, text: 'This is a world on the owner\'s own computer. It needs no name: you know it when you see it.' };
        const host = this.world.replace(/^server:|#\d*$/g, '').replace(/:\d+$/, '').toLowerCase();
        if (!/[\p{L}\p{N}]/u.test(name) || isAddress(name) || (host.includes('.') ? name.toLowerCase().includes(host) : name.toLowerCase() === host))
            return { done: false, text: 'That is not a name to remember a server by. An address is not kept. Ask the owner for a name, such as "Tom\'s server".' };
        const plain = name.toLowerCase().replace(/^the /, '').replace(/[^\p{L}\p{N}]+/gu, '').replace(/(?<=.)server$/, ''); // "Toms" is the same one
        const key = `server-${slug(plain) || 'x'}-${hash(plain, 8)}`;
        const known = key in this.servers.names;
        if (key !== this.key) {
            this._moveVisit(key);
            const now = this.yours.bans();
            for (const ban of [...this.given, ...now.filter(({ world }) => world === this.visit)])
                if (!now.some(other => other.world === key && other.dimension === ban.dimension && other.at.join() === ban.at.join())) this.yours.add({ ...ban, world: key });
            this.key = key;
            this.place = this._placeOf(key, this.dimension);
            this._saveServers({ current: key, names: { ...this.servers.names, [key]: this.servers.names[key] ?? name } });
        }
        const { size } = new Set(this.place.chests.values());
        return { done: true, text: known ? `This is "${this.server}". You remember ${size} ${size === 1 ? 'chest' : 'chests'} here.` : `You call this server "${name}" now, and keep what you note here under that name.` };
    }

    /** Takes what was noted on this visit over to another name, also out of one that was wrong. */
    _moveVisit(key) {
        const dimensions = new Set([...this.places.keys()].filter(name => name.startsWith(`${this.key}/`)).map(name => name.split('/')[1]));
        const folder = this.folder && path.join(this.folder, this.key);
        if (folder && existsSync(folder)) for (const name of readdirSync(folder)) dimensions.add(name);
        for (const dimension of dimensions) {
            const from = this._placeOf(this.key, dimension), to = this._placeOf(key, dimension);
            for (const note of new Set(from.chests.values())) {
                if (note.visit !== this.visit) continue;
                this._drop(from, note);
                this._add(to, note);
            }
            this._save(from);
            this._save(to);
        }
    }

    // ---- chests ----

    _empty(file = null) {
        return { file: new KeptFile(file), chests: new Map(), columns: new Set() }; // chests: by the place of each half
    }

    _placeOf(key, dimension) {
        const name = `${key}/${dimension}`;
        if (!this.places.has(name)) {
            const place = this._empty(this.folder && path.join(this.folder, key, dimension, 'seen.txt'));
            for (const line of (place.file.read() ?? '').split('\n')) {
                const note = line && this._parse(line);
                if (note) this._add(place, note);
            }
            this.places.set(name, place);
        }
        return this.places.get(name);
    }

    _save(place) {
        place.file.save([...new Set(place.chests.values())].map(note => JSON.stringify(note)).join('\n'));
    }

    _add(place, note) {
        for (const at of [note.at, note.other]) {
            if (!at) continue;
            const old = place.chests.get(at.join());
            if (old) this._drop(place, old);
        }
        for (const at of [note.at, note.other]) {
            if (!at) continue;
            place.chests.set(at.join(), note);
            place.columns.add(column(at[0], at[2]));
        }
    }

    _drop(place, { at, other }) {
        place.chests.delete(at.join());
        if (other) place.chests.delete(other.join());
        // a column too many only costs a look
    }

    /** What is noted of the chest at a place: {name, at, other, big, items: {name: count}, seen_at, doubt}, or null. */
    chest(at) {
        return this.place.chests.get(at.join()) ?? null;
    }

    /** The noted chests, the nearest first. */
    near(from, range = Infinity) {
        return [...new Set(this.place.chests.values())].map(note => ({ note, away: awayFrom(from, note.at) }))
            .filter(({ away }) => away <= range).sort((a, b) => a.away - b.away).map(({ note }) => note);
    }

    /** Whether a note is so new that a look would show the same. */
    isFresh(note) {
        return !note.doubt && Date.now() - note.seen_at < FRESH_MS;
    }

    /** Notes what is in a chest, as its screen showed it. big: it is a double one. */
    noteChest({ name, block: at }, items, big) {
        const now = this.block(...at);
        if (now && now.name !== name) return; // it was broken meanwhile
        const half = big ? SIDES.map(([x, z]) => [at[0] + x, at[1], at[2] + z]).filter(next => this._pairs(at, next, name)) : [];
        const other = half.length === 1 ? half[0] : null;
        this._add(this.place, { name, at: [...at], other, big, items, seen_at: Date.now(), ...(this.visit && { visit: this.visit }) });
        const notes = [...new Set(this.place.chests.values())];
        if (notes.length > MOST_CHESTS) this._drop(this.place, notes.reduce((a, b) => a.seen_at < b.seen_at ? a : b));
        this._save(this.place);
    }

    /** Whether two blocks beside each other may be one chest, by what was seen of them. */
    _pairs(a, b, name) {
        const [one, two] = [this.block(...a), this.block(...b)];
        if (two?.name !== name) return false;
        if (!one?.facing || !two.facing) return true;
        return one.facing === two.facing && a[ALONG[one.facing]] !== b[ALONG[one.facing]];
    }

    /** The owner was at a chest, and may have changed what is in it. The mod does not say what they do there. */
    doubt(at) {
        const note = this.chest(at);
        if (!note || note.doubt) return;
        note.doubt = true;
        this._save(this.place);
    }

    /** There is no chest at a place any more. */
    forget(at) {
        const note = this.chest(at);
        if (!note) return;
        this._drop(this.place, note);
        this.changes.push({ at: Date.now(), text: `The ${note.name} at ${placeText(at)} that you remembered is gone.` });
        this._save(this.place);
    }

    /** Compares what is seen now with the notes. It gets everything the mod tells, as WorldMemory emits it. */
    see({ types, cells }) {
        const { chests, columns } = this.place;
        if (!chests.size) return;
        for (let i = 0; i < cells.length; i += 4) {
            if (!columns.has(column(cells[i + 1], cells[i + 3]))) continue;
            const at = [cells[i + 1], cells[i + 2], cells[i + 3]];
            const note = chests.get(at.join());
            if (note && note.name !== types[cells[i]].name) this.forget(at);
        }
    }

    // ---- what the owner said ----

    /** The ban that holds for a block, or null. The other half of a chest counts too. */
    banOn(at, name) {
        return this._bansHere().find(ban => this._covers(ban, at, name)) ?? null;
    }

    _covers(ban, at, name) {
        if (ban.at.join() === at.join()) return true;
        if (!PAIRS.includes(ban.name) || name && name !== ban.name || !beside(ban.at, at)) return false;
        const note = this.chest(at) ?? this.chest(ban.at);
        if (note && !note.big) return false;
        if (note?.other) return [at, ban.at].every(half => this.chest(half) === note);
        // when it is not known whether they are one chest, it is left shut
        const [one, two] = [this.block(...at), this.block(...ban.at)];
        if (one && one.name !== ban.name) return false;
        return !(one?.facing && two?.facing) || this._pairs(at, ban.at, ban.name);
    }

    /** What is to be left alone near a point, in words. */
    shutNear(from, range = NEAR) {
        return this._bansHere().filter(({ at }) => awayFrom(from, at) <= range).map(ban => `The ${ban.name} at ${placeText(ban.at)} stays shut. ${ban.by ?? 'The owner'} said: "${ban.words}".`);
    }

    _bansHere() {
        const unnamed = this.visit && !this.servers.current;
        // on a server without a name yet it may be any of those the owner spoke of. A chest too many stays shut then
        return this.yours.bans().filter(({ world, dimension }) => dimension === this.dimension &&
            (world === this.key || world === this.visit || unnamed && /^(server|visit)-/.test(world)));
    }

    /**
     * Leaves a block alone from now on, until permit().
     * @param {string} words - what the owner said, as they said it, or by an outside agent what that says they said.
     * @param {string | null} by - the outside agent.
     * @returns {{text: string, done: boolean}} what to tell the owner and the model.
     */
    forbid(at, words, by = null) {
        const problem = this._problem(at, words);
        if (problem) return { done: false, text: problem };
        const name = this._opens(at);
        if (!name) return { done: false, text: `You have not seen a chest, barrel, furnace or crafting table at ${placeText(at)}. Look at it first, or ask the owner which one is meant.` };
        if (by && this.yours.bans().filter(ban => ban.by).length >= MOST_TOLD) return { done: false, text: `Outside agents have had ${MOST_TOLD} things left alone already, which is as many as they can. The owner can say it with /bot.` };
        const old = this.banOn(at, name);
        if (by && old && !old.by) return { done: true, text: `The owner said so already: "${old.words}".` };
        const ban = { name, at, world: this.key, dimension: this.dimension, by, words };
        const kept = this.yours.add(ban);
        this.given.push(ban);
        return { done: true, text: `The ${name} at ${placeText(at)} stays shut from now on: "${oneLine(words)}".${kept ? '' : ' It could not be written down, so say it again after mindcraft was closed.'}` };
    }

    /** Lifts a ban. What the owner said themselves only they can lift. */
    permit(at, words, by = null) {
        const problem = this._problem(at, words);
        if (problem) return { done: false, text: problem };
        const name = this._opens(at);
        const bans = this._bansHere().filter(ban => this._covers(ban, at, name));
        if (!bans.length) return { done: false, text: `Nothing was said about a block at ${placeText(at)}.` };
        const own = by && bans.find(ban => !ban.by);
        if (own) return { done: false, text: `The owner told the bot themselves: "${own.words}". Only they can lift that, with /bot in the game.` };
        const kept = bans.map(ban => this.yours.add({ ...ban, by, words, open: true })).every(written => written);
        this.given = this.given.filter(ban => !bans.some(({ at: lifted }) => lifted.join() === ban.at.join()));
        return { done: true, text: `The ${bans[0].name} at ${placeText(bans[0].at)} may be opened again.${kept ? '' : ' That could not be written down, so it will be shut again after mindcraft was closed.'}` };
    }

    _problem(at, words) {
        if (!Array.isArray(at) || at.length !== 3 || !at.every(Number.isInteger)) return 'Give the position of the block, as [x, y, z].';
        if (!this.key) return 'You are not in a world.';
        return typeof words === 'string' && oneLine(words) ? null : 'Only the owner decides that. Do it when they have just said so.';
    }

    _opens(at) {
        const name = this.block(...at)?.name ?? this.chest(at)?.name;
        return OPENS.includes(name) ? name : null;
    }

    // ---- in words ----

    /** What a chest had in it, of some items, most first. */
    _holds({ items }, wanted, most) {
        const some = Object.entries(items).filter(([name, count]) => count && wanted(name)).sort((a, b) => b[1] - a[1]);
        return some.slice(0, most).map(([name, count]) => `${roughly(count)} ${name}`).join(', ') + (some.length > most ? ' and more' : '');
    }

    _chestText(note, from, wanted, most) {
        const holds = this._holds(note, wanted, most) || 'nothing';
        return `${note.name} ${placeText(note.at)}, ${Math.round(awayFrom(from, note.at))} blocks away: ${holds}, seen ${when(note.seen_at)}${note.doubt ? '. The owner was at it since' : ''}`;
    }

    _banText({ name, at, by, words, world }) {
        const where = this.visit && world !== this.key && world !== this.visit ? ` on ${this.servers.names[world] ? `"${this.servers.names[world]}"` : 'another server'}` : '';
        return `${by ? `Told by ${by}` : 'Owner'}${where}: "${words}" = ${name} ${placeText(at)}. It stays shut`;
    }

    /** Where some items were seen further away than it goes by itself, or an empty text. */
    farther(names, from) {
        const far = this.near(from).filter(note => awayFrom(from, note.at) > NEAR && names.some(name => note.items[name]) && !this.banOn(note.at, note.name));
        return far.slice(0, 3).map(note => `You remember one further away: ${this._chestText(note, from, name => names.includes(name), 3)}. Give it as chest to go there.`).join('\n');
    }

    /**
     * What a prompt says of all this, ten lines at most, or an empty text when there is nothing.
     * @param {{x, y, z}} from - where the player is.
     * @param {string} about - what is being talked about: the goal and the latest messages.
     */
    lines(from, about) {
        if (!this.key || !from) return '';
        const bans = this._bansHere().sort((a, b) => awayFrom(from, a.at) - awayFrom(from, b.at));
        const lines = bans.slice(0, MOST_BANS).map(ban => `- ${this._banText(ban)}.`);
        if (bans.length > MOST_BANS) lines.push(`- ${bans.length - MOST_BANS} more are to be left alone. The bot keeps them shut by itself.`);
        lines.push(...this.changes.filter(({ at }) => Date.now() - at < FRESH_MS).slice(-MOST_CHANGES).map(({ text }) => `- CHANGED: ${text}`));
        const names = Object.values(this.servers.names).slice(-5).map(name => `"${name}"`).join(', ');
        if (this.visit) lines.push(this.server ? `- This is the server the owner calls "${this.server}".`
            : `- The owner has not said which server this is, so what you note here is lost when they leave. When they say it, use nameServer.${names ? ` You know ${names}.` : ''}`);
        const notes = this.near(from);
        const open = notes.filter(note => !this.banOn(note.at, note.name));
        const spoken = spokenOf(about);
        const matching = open.filter(({ items }) => Object.entries(items).some(([name, count]) => count && spoken(name)));
        const room = MOST_LINES - 2 - lines.length;
        if (matching.length) lines.push(...matching.slice(0, room).map(note => `- ${this._chestText(note, from, spoken, 3)}.`));
        else if (/\b(chest|barrel|box)/i.test(about)) lines.push(...open.filter(note => awayFrom(from, note.at) <= NEAR).slice(0, Math.min(room, 2)).map(note => `- ${this._chestText(note, from, () => true, 5)}.`));
        if (!lines.length && !notes.length) return '';
        return ['WHAT YOU REMEMBER (it may have changed since. What you see counts more)', ...lines,
            `Chests noted here: ${notes.length}.${notes.length ? ' Ask for more with recall, such as recall about "coal".' : ''}`].join('\n');
    }

    /** All that is remembered about something, for whoever asks. */
    recall(from, about = '') {
        if (!this.key || !from) return 'You are not in a world.';
        const all = !about.trim() || /\b(chest|barrel|box)/i.test(about), spoken = spokenOf(about);
        const wanted = (name) => all || spoken(name);
        const notes = this.near(from).filter(({ items }) => all || Object.entries(items).some(([name, count]) => count && spoken(name)));
        const lines = this._bansHere().map(ban => `- ${this._banText(ban)}.`);
        lines.push(...notes.slice(0, 12).map(note => `- ${this._chestText(note, from, wanted, 12)}${this.banOn(note.at, note.name) ? '. To be left alone' : ''}.`));
        if (notes.length > 12) lines.push(`- and ${notes.length - 12} chests further away.`);
        if (!notes.length) lines.push(all ? 'You remember no chest in this dimension of this world.' : `You remember no chest with ${oneLine(about)} in it, of ${this.near(from).length} you looked into here. There may be some where you have not looked.`);
        return lines.join('\n');
    }

    /** Resolves when all is on disk. */
    async saved() {
        await Promise.all([this.server_file, this.yours.copy, ...[...this.places.values()].map(({ file }) => file)].map(file => file.saved()));
    }
}
