import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { meant } from '../skills/names.js';
import { isKept, placeName, plainPlace, sameThing, saysPlace, wholeOf } from './places.js';
import { KeptFile, hash } from './store.js';
import { Yours, oneLine, placeText } from './yours.js';

// What the bot remembers for good: what was in the chests it opened, what the owner told it to leave alone, the places the
// owner gave a name with the doors, beds, chests and furnaces there, and where the player died.
// Everything is noted by the world and dimension it is in. The address of a server never comes here: the mod sends a mark.
//
// The owner names a server once. Where the mark is known the name is taken again, but another world may be behind the same
// address. So the notes under a name are only read at first, and what is noted meanwhile is kept apart, by the visit. The
// first noted chest that is seen where it was makes it certain, and both become one. Two that are not there, and none
// that is, and the name is set aside for the visit with nothing in its notes changed.

export const NEAR = 32; // blocks. It goes to a chest this near by itself, and further ones are the model's to choose
const FRESH_MS = 10 * 60 * 1000; // what was seen no longer ago than this it need not look at again
const MOST_CHESTS = 500; // of a dimension
const MOST_TOLD = 20; // bans by outside agents
const MOST_LINES = 10;
const MOST_BANS = 3; // lines of those
const MOST_CHANGES = 2;
const DIFFERENT = 2; // noted chests that are not there, and it is not the server it was taken for
const AROUND = 16; // blocks from a place with a name to the things that count as being there
const MOST_SPOTS = 30; // places with a name, of a dimension. Half of them can be named by outside agents
const MOST_THINGS = 500; // of a dimension
const MOST_DEATHS = 3;
const MOST_CHANGED = 300; // things gone from places with a name, of a dimension
const CHANGED_MS = 7 * 24 * 60 * 60 * 1000; // how long it can say what those were
const MOST_LISTED = 8; // places of things of one kind that are gone
const WATCHED_MS = 12 * 1000; // a thing seen no longer ago than this was in view when it went. The mod tells what stays in view every 8 seconds
const STAYS_MS = 5 * 60 * 1000; // how often it notes that the player is still at a place
const DROPPED_MS = 5 * 60 * 1000; // what a player drops is gone after this
const MOST_NEWS = 3; // things said to be gone in ten minutes, one by one
const OTHERS_MS = 5000; // how often it looks whether there are notes of another bot
const DAY_MS = 24 * 60 * 60 * 1000;

const CHESTS = ['chest', 'trapped_chest', 'barrel'];
const PAIRS = ['chest', 'trapped_chest']; // two of these make a double one
const OPENS = [...CHESTS, 'furnace', 'blast_furnace', 'smoker', 'crafting_table', 'ender_chest', 'hopper', 'dropper', 'dispenser'];
const OPENS_TOO = /(^|_)(shulker_box|copper_chest)$/; // in every colour and state. The bot opens none of these, but it could dig them
const MOST = { chest: MOST_CHESTS, thing: MOST_THINGS, death: MOST_DEATHS, change: MOST_CHANGED }; // the oldest goes. A place with a name never goes by itself
const OTHERS = [...CHESTS, 'furnace', 'blast_furnace', 'smoker'];
const MOST_OTHERS = 6; // blocks that are said not to be left alone
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const TOWARDS = { east: [1, 0], west: [-1, 0], south: [0, 1], north: [0, -1] };
const ALONG = { north: 0, south: 0, east: 2, west: 2 }; // the axis on which the halves of a chest lie, by where it faces
const DEATH = /\b(die|died|dead|death|deaths)\b/i;
const SAY_NOTHING = new Set('the and for you get with from into some all any what where which there this that have has can need want block item chest barrel box put take bring look'.split(' '));

const beside = (a, b) => a[1] === b[1] && Math.abs(a[0] - b[0]) + Math.abs(a[2] - b[2]) === 1;
const awayFrom = ({ x, y, z }, at) => Math.hypot(at[0] + 0.5 - x, at[1] + 0.5 - y, at[2] + 0.5 - z);
const column = (x, z) => x * 2 ** 26 + z; // no two are the same within the 30 million blocks of a world
/** Whether a block that is joined to another, as the mod says it, is joined to the one at b. */
const joins = (joined, a, b) => !!joined && a[0] + TOWARDS[joined][0] === b[0] && a[2] + TOWARDS[joined][1] === b[2];
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24);
const halves = ({ at, other }) => other ? [at, other] : [at];
const middle = ([x, y, z]) => ({ x: x + 0.5, y: y + 0.5, z: z + 0.5 });
const mapOf = (place, { kind = 'chest' }) => place[`${kind}s`]; // notes of chests have no kind
const KINDS = ['thing', 'spot', 'death', 'change']; // of the notes in places.txt
const keysOf = (note) => note.kind === 'spot' ? [plainPlace(note.name)] : note.kind === 'death' ? [String(note.seen_at)] : note.kind === 'change' ? [note.at.join()] : halves(note).map(at => at.join());
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= AROUND;
const savedAll = (files) => Promise.all(files.map(file => file.saved()));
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

/** What a name of a server comes down to: "the Tom's Server" and "toms" are the same one. */
const plainName = (name) => name.toLowerCase().replace(/^the /, '').replace(/[^\p{L}\p{N}]+/gu, '').replace(/(?<=.)server$/, '');

/** Whether the owner said this name of a server, in words such as "this is Tom's server". */
export function saysName(words, name) {
    const plain = plainName(oneLine(name));
    return plain !== '' && words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').includes(plain);
}

export class Notebook {
    /**
     * @param {string | null} folder - where the notes are kept. Without one they last until the program ends.
     * @param {function(number, number, number): Object} [block] - the block seen last at a place, as WorldMemory.get.
     * @param {string | null} [all] - the folder with those of all bots. What the owner told any of them to leave alone, all do.
     */
    constructor(folder = null, block = () => undefined, all = null) {
        this.folder = folder;
        this.all = all;
        this.others = new Map(); // of the other bots, by folder: {yours, had}
        this.others_at = 0; // when it last looked which there are
        this.block = block;
        this.nearest = () => undefined; // the nearest block of a name that was seen, as WorldMemory.nearest
        this.news = []; // what the owner has to be told
        this.yours = new Yours(folder && path.join(folder, 'yours.txt'), text => this.news.push(text));
        this.places = new Map(); // what is noted, by the folder of a world and the dimension
        this.changes = []; // what was not as remembered: {text, at, cells, said}. said: the owner is told too
        this.told = new Map(); // when the owner was told of a change, by block
        this.told_more = -Infinity; // when they were told that there is more
        this.looked = new Map(); // when each thing at a place with a name was last seen to be there, by block
        this.stood_at = 0; // when it was last looked at which place the player is at
        this.world = null; // as the mod names it
        this.key = null; // the folder that is written in: of the world, or of the visit while the server is not certain
        this.dimension = null;
        this.visit = null; // the key of this visit to a server, null in a world of the owner's own
        this.place = this._empty(); // what is noted there
        this.older = null; // what was noted under the name of a server that is not certain. Only read
        this.against = new Map(); // the notes in it that were seen to be wrong, and whether that speaks against the name
        this.moved_file = new KeptFile(folder && path.join(folder, 'moved.txt'));
        this.moved = new Set(this._parse(this.moved_file.read())); // the bans of which was said that the block is gone
        this.forgetting = null;
        this.server_file = new KeptFile(folder && path.join(folder, 'servers.txt'));
        this.servers = {
            visit: null, mark: '', // the last visit to one
            current: null, // the key of the name it goes by
            said: false, // somebody said that name on this visit
            owner: false, // and that was the owner themselves
            matched: false, // it was found to be right, and what is noted goes under it
            proven: false, // by something noted under it that was seen there, not because the name was said twice
            aside: [], // names it does not look like
            given: [], // bans of this visit that were written under the name
            names: {}, // as the owner says them, by key
            told: [], // the names that the owner never said themselves
            marks: {}, // the key of the name that was right the last time, by mark
            had: {}, // the keys of all names that were right once, by mark
            ...this._parse(this.server_file.read()),
        };
    }

    _parse(text) {
        try {
            return JSON.parse(text);
        } catch {
            return null;
        }
    }

    /** The bans that hold, of all bots. from: the Yours each is in, as it has to be lifted there. */
    _bans() {
        if (this.all && Math.abs(Date.now() - this.others_at) > OTHERS_MS) {
            this.others_at = Date.now();
            const names = existsSync(this.all) ? readdirSync(this.all) : [];
            for (const name of names) {
                const folder = path.join(this.all, name);
                if (this.others.has(folder) || path.resolve(folder) === path.resolve(this.folder)) continue;
                const servers = this._parse(new KeptFile(path.join(folder, 'servers.txt')).read());
                this.others.set(folder, { yours: new Yours(path.join(folder, 'yours.txt'), null), had: servers?.had ?? {} });
            }
        }
        return [this.yours, ...[...this.others.values()].map(({ yours }) => yours)].flatMap(from => from.bans().map(ban => ({ ...ban, from })));
    }

    // ---- where one is ----

    /** The player is in this dimension of this world now. */
    enter(world, dimension) {
        if (!world || world === this.world && slug(dimension) === this.dimension) return;
        this.changes = [];
        this.looked.clear();
        this.dimension = slug(dimension);
        if (world !== this.world) this._enterWorld(world);
        this.world = world;
        this._open();
        if (!this.visit) this._knownBefore();
    }

    /** Says once that the bans of another world of this name do not hold: a copy, or one put back from a backup, counts as a new one. */
    _knownBefore() {
        const name = this.world.replace(/^single:|#\d*$/g, '');
        if (!this.folder || !slug(name) || existsSync(path.join(this.folder, this.key))) return;
        const bans = this._bans();
        const before = bans.filter(({ world }) => world !== this.key && world.replace(/-[^-]*$/, '') === `world-${slug(name)}`);
        if (!before.length || bans.some(({ world }) => world === this.key)) return;
        const some = before.slice(0, MOST_BANS).map(ban => `"${ban.words}" (${ban.name} ${placeText(ban.at)})`).join(', ');
        this.news.push(`I knew another world called "${oneLine(name)}". What I was told to leave alone there does not hold here: ${some}${before.length > MOST_BANS ? ' and more' : ''}. Say it again if this is the same world.`);
        this._save(this.place); // with its folder there it is not said again
    }

    _enterWorld(world) {
        this.against = new Map();
        if (!world.startsWith('server:')) {
            this.visit = null;
            this.key = `world-${slug(world.replace(/^single:|#\d*$/g, ''))}-${hash(world, 8)}`;
            return;
        }
        this.visit = `visit-${hash(world)}`;
        if (this.servers.visit !== this.visit) this._newVisit(/^server:([0-9a-f]{32})#/.exec(world)?.[1] ?? '');
        this.key = this.servers.matched ? this.servers.current : this.visit;
    }

    /** Ends the visit before, and takes the name that was given to the server with this mark. */
    _newVisit(mark) {
        const { visit, mark: mark_before, current: name_before, marks, names } = this.servers;
        let written = [];
        if (name_before) {
            // nothing spoke against the name, so what was noted counts for it. What is there already it does not replace.
            // When it was certain there is nothing left to move, unless the program was killed in the middle of that
            written = this._moveNotes(visit, visit, name_before, false);
            this._moveBans(visit, name_before);
            if (mark_before) {
                marks[mark_before] = name_before;
                this._hadName(mark_before, name_before);
            }
        }
        const current = mark && marks[mark] || null;
        Object.assign(this.servers, { visit: this.visit, mark, current, said: false, owner: false, matched: false, proven: false, aside: [], given: [] });
        if (current) this.news.push(`I take this to be "${names[current]}".`);
        // only then is it no longer needed where it was
        this.forgetting = Promise.all(written.map(({ files }) => savedAll(files))).then(() => {
            this._saveServers();
            this._forgetVisits();
        }).catch(err => console.error('Could not end the visit before:', err.code ?? err.message));
    }

    /** Bans under a name go on holding at the same address when the server gets another one. */
    _hadName(mark, key) {
        const { had } = this.servers;
        if (mark && !had[mark]?.includes(key)) had[mark] = [...had[mark] ?? [], key];
    }

    /** Opens the notes for where the player is, and compares them with what was seen here already: the mod does not say that again. */
    _open() {
        const { current, matched } = this.servers;
        this.place = this._placeOf(this.key, this.dimension);
        this.older = this.visit && current && !matched ? this._placeOf(current, this.dimension) : null;
        if (!this.visit) return;
        if (this.older) return this._weigh(this._ofBoth(this.older, map => this._known(map)));
        if (this._missed(this._known(this.place.things))) this._save(this.place);
        for (const { note, same } of this._known(this.place.chests)) if (!same) this.forget(note.at);
        for (const note of new Set(this.place.chests.values())) if (note.visit !== this.visit && this.against.has(this._idOf(note))) this.forget(note.at);
    }

    /** The notes of which some block was seen here already, as _compare gives them. */
    _known(map) {
        return [...map].flatMap(([key, note]) => {
            const at = key.split(',').map(Number), now = this.block(...at);
            return now ? [{ note, at, same: sameThing(note.name, now.name), name: now.name, seen_at: now.seen_at ?? 0 }] : [];
        });
    }

    /** The signs of the chests that were looked into, and of the other things. A chest is only one of these. */
    _ofBoth({ chests, things }, signs) {
        return [...signs(chests), ...signs(things).filter(({ at }) => !chests.has(at.join()))];
    }

    _idOf({ at }) {
        return `${this.dimension} ${at.join()}`;
    }

    /** Whether it is the server it is taken for, by notes of it that were seen to be right or wrong: [{note, same}]. */
    _weigh(signs) {
        if (signs.some(({ same }) => same)) return this._certain(true);
        // what is gone from a place with a name was taken, more often than it is another server. That holds
        // too for one that the owner forgot or moved on this visit
        const spots = [...this._spots(), ...this.older.spots.values()];
        for (const { note } of signs) this.against.set(this._idOf(note), !note.kind && !spots.some(spot => near(spot.at, note.at)));
        if ([...this.against.values()].filter(says => says).length >= DIFFERENT) this._setAside();
    }

    /** It is that server. From here on its notes are corrected by what is seen, as in a world of the owner's own. */
    _certain(proven) {
        const { current } = this.servers;
        this._moveNotes(this.visit, this.visit, current);
        this._moveBans(this.visit, current);
        this._saveServers({ matched: true, proven });
        this.key = current;
        this._open();
    }

    /** It is not that server, or not as it was. Its notes stay as they are for when it is. */
    _setAside() {
        const { current, aside, names } = this.servers;
        const text = `This does not look like "${names[current]}": what I noted there is not here. I leave those notes as they are, and go on as in a new place. What I note now is lost when you leave, unless you tell me which server this is.`;
        this._saveServers({ current: null, said: false, owner: false, aside: [...aside, current] });
        this.against = new Map();
        this.news.push(text);
        this.changes.push({ at: Date.now(), text, aside: true });
        this._open();
    }

    /** One thing that is where it was says more than some that are gone: then it is that server after all. */
    _takeBack(seen) {
        const { aside, names } = this.servers;
        const key = aside.find(name => {
            const place = this._placeOf(name, this.dimension);
            return this._ofBoth(place, map => this._compare(map, place.columns, seen)).some(({ same }) => same);
        });
        if (!key) return;
        this._saveServers({ current: key, aside: aside.filter(name => name !== key) });
        this.changes = this.changes.filter(change => !change.aside);
        this.news.push(`This is "${names[key]}" after all: something I noted there is where it was.`);
        this._certain(true);
    }

    _saveServers(changes = {}) {
        Object.assign(this.servers, changes);
        this.server_file.save(JSON.stringify(this.servers));
    }

    /** What was noted on a server that got no name ends with the visit. */
    _forgetVisits() {
        const past = (name) => name.startsWith('visit-') && !name.startsWith(this.servers.visit);
        for (const key of this.places.keys()) if (past(key)) this.places.delete(key);
        if (!this.folder || !existsSync(this.folder)) return;
        for (const name of readdirSync(this.folder).filter(past)) rmSync(path.join(this.folder, name), { recursive: true, force: true });
    }

    /** The name the server goes by, or null. */
    get server() {
        return this.visit && this.servers.names[this.servers.current] || null;
    }

    /** Whether that name is more than a guess, so that the bans of other servers need not hold. For that nobody's word counts but the owner's. */
    get is_certain() {
        const { current, owner, proven, told } = this.servers;
        return !!current && (owner || proven) && !told.includes(current);
    }

    /**
     * The owner says which server this is. Their word can be wrong too, so that name is set aside as a guess is. When they
     * then say it again, it holds.
     * @param {boolean} [by_owner] - whether the owner said the name themselves, and not an outside agent or the model.
     * @returns {{text: string, done: boolean}} what to tell the owner and the model.
     */
    nameServer(given, by_owner = true) {
        const name = oneLine(given).replaceAll('"', '').slice(0, 40);
        if (!this.world) return { done: false, text: 'You are not in a world.' };
        if (!this.visit) return { done: false, text: 'This is a world on the owner\'s own computer. It needs no name: you know it when you see it.' };
        if (!/[\p{L}\p{N}]/u.test(name) || isAddress(name)) return { done: false, text: 'That is not a name to remember a server by. An address is not kept. Ask the owner for a name, such as "Tom\'s server".' };
        const plain = plainName(name);
        const key = `server-${slug(plain) || 'x'}-${hash(plain, 8)}`;
        const { current, matched, aside, given: bans, names } = this.servers;
        const known = key in names;
        const told = by_owner ? this.servers.told.filter(other => other !== key) : known ? this.servers.told : [...this.servers.told, key];
        const owner = by_owner || key === current && this.servers.owner;
        if (key === current) {
            this._saveServers({ said: true, owner, told });
        } else {
            if (matched) { // it was another one after all, or is called something else now
                this._hadName(this.servers.mark, current);
                this._moveNotes(this.visit, current, this.visit);
                for (const ban of bans) this.yours.add({ ...ban, world: this.visit });
            }
            this.key = this.visit;
            this.against = new Map();
            this._saveServers({ current: key, said: true, owner, told, matched: false, proven: false, given: [], names: { ...names, [key]: names[key] ?? name } });
            if (aside.includes(key)) this._certain(false);
            else this._open();
            if (this.servers.current !== key) return { done: true, text: `${this.news.pop()} If it is that server after all, say it again.` };
        }
        const size = this._notes().length;
        return { done: true, text: known ? `This is "${this.server}". You remember ${size} ${size === 1 ? 'chest' : 'chests'} here.` : `You call this server "${name}" now, and keep what you note here under that name.` };
    }

    /** Those in which something is noted under a key. */
    _dimensions(key) {
        const dimensions = new Set([...this.places.keys()].filter(name => name.startsWith(`${key}/`)).map(name => name.split('/')[1]));
        const folder = this.folder && path.join(this.folder, key);
        if (folder && existsSync(folder)) for (const name of readdirSync(folder)) dimensions.add(name);
        return dimensions;
    }

    /**
     * Takes what was noted on a visit over from one folder to another.
     * @param {boolean} [replace] - whether it takes the place of what is noted there already. A place that the owner named or forgot does in any case.
     * @returns {Object[]} the places that are being written.
     */
    _moveNotes(visit, from_key, to_key, replace = true) {
        const written = [];
        for (const dimension of this._dimensions(from_key)) {
            const from = this._placeOf(from_key, dimension), to = this._placeOf(to_key, dimension);
            const moved = this._all(from).filter(note => note.visit === visit);
            if (!moved.length) continue;
            for (const note of moved) {
                this._drop(from, note);
                if (note.forgets === to_key) { // the name was forgotten before it was given to this place
                    for (const key of keysOf(note)) if (to.spots.has(key)) this._drop(to, to.spots.get(key));
                    delete note.forgets;
                }
                if (note.kind === 'thing') this._putBack(to, note);
                const there = keysOf(note).map(key => mapOf(to, note).get(key)).filter(old => old);
                const owners = note.by && there.some(({ by }) => !by); // what an agent named does not take the place of what the owner did
                if (note.forgotten) {
                    if (note.forgotten === to_key && !owners) there.forEach(old => this._drop(to, old));
                } else if (!there.length || !owners && (replace || note.kind === 'change' || note.kind === 'spot' && !note.by)) this._add(to, note);
            }
            const spots = moved.some(({ kind }) => kind === 'spot');
            if (spots) this._tidy(to, [...to.spots.values()]);
            this._save(to, spots);
            written.push(to);
            // later, so that it is on disk at every moment. The folder of a visit that has ended is deleted as a whole
            if (visit === this.visit) savedAll(to.files).then(() => this._save(from)).catch(() => {});
        }
        return written;
    }

    /** Has the bans of a visit hold under the name of the server. One line each holds then, for the owner to take out. */
    _moveBans(visit, key) {
        for (const { from, ...ban } of this._bans().filter(({ world }) => world === visit)) {
            from.add({ ...ban, world: key });
            from.add({ ...ban, words: 'it is under the name of the server now', open: true });
            this.servers.given.push({ ...ban, world: key });
        }
    }

    // ---- the notes of a dimension ----

    /**
     * seen.txt has the chests, and places.txt all the rest: a version that knows only chests takes every line of seen.txt for one.
     * @param {string | null} [folder]
     */
    _empty(folder = null) {
        const files = ['seen.txt', 'places.txt'].map(name => new KeptFile(folder && path.join(folder, name)));
        // chests and things: by the place of each half. columns: where some of those are. spots: the places with a name, by that
        return { files, chests: new Map(), things: new Map(), spots: new Map(), deaths: new Map(), changes: new Map(), unknown: [[], []], columns: new Set() };
    }

    _placeOf(key, dimension) {
        const name = `${key}/${dimension}`;
        if (!this.places.has(name)) {
            const place = this._empty(this.folder && path.join(this.folder, key, dimension));
            place.texts = place.files.map(file => file.read()); // as they are on disk
            for (const [i, text] of place.texts.entries()) for (const line of (text ?? '').split('\n')) {
                const note = line && this._parse(line);
                if (!note) continue;
                if (note.kind && !KINDS.includes(note.kind)) place.unknown[i].push(line); // of a later version, which finds it again
                else if (note.kind !== 'change' || Date.now() - note.seen_at < CHANGED_MS) this._add(place, note);
            }
            this.places.set(name, place);
            const { damaged } = place.files[1];
            if (damaged) {
                const names = [...place.spots.values()].filter(({ forgotten }) => !forgotten).map(({ name, at }) => `"${name}" ${placeText(at)}`).join(', ') || 'none';
                this.news.push(damaged === 'copy' ? `My notes of the places in ${dimension} (places.txt) were damaged, so I took the copy. The places with a name in it: ${names}.`
                    : `My notes of the places in ${dimension} (places.txt) were damaged, and there is no good copy. Tell me again which places have a name.`);
                place.texts[1] = null; // or it would be said on every day again
                this._save(place, true);
            }
        }
        return this.places.get(name);
    }

    _all({ chests, things, spots, deaths, changes }) {
        return [...new Set([chests, things, spots, deaths, changes].flatMap(map => [...map.values()]))];
    }

    /** @param {boolean} [sure] - whether it is about what the owner said of a place, which the copy has to have at once. */
    _save(place, sure = false) {
        const notes = this._all(place);
        for (const [i, some] of [notes.filter(note => !note.kind), notes.filter(note => note.kind)].entries()) {
            const text = [...some.map(note => JSON.stringify(note)), ...place.unknown[i]].join('\n');
            if (text !== place.texts?.[i]) place.files[i].save(text, sure);
            (place.texts ??= [])[i] = text;
        }
    }

    _add(place, note) {
        const map = mapOf(place, note);
        for (const key of keysOf(note)) if (map.has(key)) this._drop(place, map.get(key));
        for (const key of keysOf(note)) map.set(key, note);
        if (map === place.chests || map === place.things) for (const [x, , z] of halves(note)) place.columns.add(column(x, z));
        const most = MOST[note.kind ?? 'chest'];
        const notes = most && map.size > most ? new Set(map.values()) : null;
        if (notes?.size > most) this._drop(place, [...notes].reduce((a, b) => a.seen_at < b.seen_at ? a : b));
    }

    _drop(place, note) {
        for (const key of keysOf(note)) mapOf(place, note).delete(key);
        // a column too many only costs a look
    }

    /** A note, with the visit it was made on. */
    _mark(note) {
        return { ...note, ...(this.visit && { visit: this.visit }) };
    }

    // ---- chests ----

    /** What is noted of the chest at a place: {name, at, other, big, items: {name: count}, seen_at, doubt}, or null. */
    chest(at) {
        const older = this.older?.chests.get(at.join());
        return this.place.chests.get(at.join()) ?? (older && this._counts(older) ? older : null);
    }

    /** Whether a note under a name that is not certain still says something. */
    _counts(note) {
        return !this.against.has(this._idOf(note)) && !halves(note).some(at => this.place.chests.has(at.join()));
    }

    _notes() {
        return [...new Set([...this.place.chests.values(), ...[...this.older?.chests.values() ?? []].filter(note => this._counts(note))])];
    }

    /** The noted chests, the nearest first. */
    near(from, range = Infinity) {
        return this._notes().map(note => ({ note, away: awayFrom(from, note.at) }))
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
        const other = big ? this.halfOf(at, name) : null;
        // those that stood beside a small one and are no part of it. One that is put there later may be
        const apart = !big && PAIRS.includes(name) ? SIDES.map(([x, z]) => [at[0] + x, at[1], at[2] + z]).filter(next => this.block(...next)?.name === name) : [];
        this._add(this.place, this._mark({ name, at: [...at], other, big, ...(apart.length && { apart }), items, seen_at: Date.now() }));
        this._save(this.place);
    }

    /** Where the other half of a double chest is, or null when that is not known. */
    halfOf(at, name) {
        const half = PAIRS.includes(name) ? SIDES.map(([x, z]) => [at[0] + x, at[1], at[2] + z]).filter(next => this._pairs(at, next, name)) : [];
        return half.length === 1 ? half[0] : null;
    }

    /** Whether two blocks beside each other are one chest, by what was seen of them: true, false, or null when that was not enough to tell. */
    _joined(a, b, name) {
        const [one, two] = [this.block(...a), this.block(...b)];
        if (one && one.name !== name || two && two.name !== name) return false;
        if (one?.joined !== undefined) return joins(one.joined, a, b);
        if (two?.joined !== undefined) return joins(two.joined, b, a);
        return null;
    }

    /** Whether two blocks beside each other may be one chest, by what was seen of them. */
    _pairs(a, b, name) {
        const joined = this._joined(a, b, name);
        if (joined !== null) return joined;
        const [one, two] = [this.block(...a), this.block(...b)];
        if (two?.name !== name) return false;
        if (!one?.facing || !two.facing) return true;
        return one.facing === two.facing && a[ALONG[one.facing]] !== b[ALONG[one.facing]];
    }

    /** The owner was at a chest, and may have changed what is in it. The mod does not say what they do there. */
    doubt(at) {
        const note = this.place.chests.get(at.join());
        if (!note || note.doubt) return;
        note.doubt = true;
        this._save(this.place);
    }

    /** There is no chest at a place any more. */
    forget(at) {
        const note = this.place.chests.get(at.join());
        if (!note) {
            const older = this.chest(at);
            if (older) this._weigh([{ note: older, same: false }]);
            return;
        }
        this._drop(this.place, note);
        this._change(halves(note), `The ${note.name} at ${placeText(at)} that you remembered is gone.`);
        this._save(this.place);
    }

    /**
     * Notes that some blocks are not as remembered, once for the same ones.
     * @param {boolean} [said] - whether the owner is told too.
     * @returns {boolean} whether it was not noted before.
     */
    _change(cells, text, said = false) {
        const at = Date.now(), keys = cells.map(String);
        const before = this.changes.find(change => at - change.at < WATCHED_MS && change.cells?.some(key => keys.includes(key)));
        if (before && (before.said || !said)) return false;
        if (before) this.changes.splice(this.changes.indexOf(before), 1);
        this.changes.push({ at, text, cells: keys, said });
        return true;
    }

    /** Compares what is seen now with the notes. It gets everything the mod tells, as WorldMemory emits it. */
    see(seen) {
        if (this.older) this._weigh(this._ofBoth(this.older, map => this._compare(map, this.older.columns, seen)));
        else if (this.visit && !this.servers.current && this.servers.aside.length) this._takeBack(seen);
        this._missBanned();
        const { place } = this;
        const missed = this._missed(this._compare(place.things, place.columns, seen));
        for (const { note, same } of this._compare(place.chests, place.columns, seen)) if (!same) this.forget(note.at);
        const learned = this._learn(seen);
        if (missed || learned) this._save(place);
    }

    /** Says once that a block to be left alone is gone from its place. A ban is about a place, and does not go with a barrel that is moved. */
    _missBanned() {
        for (const { name, at, by, words, world } of this._bansHere()) {
            if (world !== this.key && !(this.is_certain && world === this.servers.current)) continue; // it may be of another server
            const now = this.block(...at);
            const id = `${world} ${this._idOf({ at })} ${name}`;
            if (!now) continue;
            if (now.name === name || name.endsWith('copper_chest') && now.name.endsWith('copper_chest')) { // copper goes green
                if (this.moved.delete(id)) this._saveMoved();
            } else if (!this.moved.has(id)) {
                this.moved.add(id);
                this._saveMoved();
                const text = `The ${name} at ${placeText(at)}, of which ${by ?? 'the owner'} said "${words}", is gone.`;
                this.news.push(`The ${name} at ${placeText(at)}, of which ${by ?? 'you'} said "${words}", is gone. If it was moved, tell me which one to leave alone now.`);
                this._change([at], text, true);
            }
        }
    }

    /** It is said once, and not on every day again. */
    _saveMoved() {
        this.moved_file.save(JSON.stringify([...this.moved]));
    }

    /** The notes of what is seen now: [{note, at, same, name, seen_at}]. at: the block that is seen, and name what it is now. */
    _compare(map, columns, { types, cells }) {
        const signs = [];
        if (!map.size) return signs;
        const seen_at = Date.now();
        for (let i = 0; i < cells.length; i += 4) {
            if (!columns.has(column(cells[i + 1], cells[i + 3]))) continue;
            const at = [cells[i + 1], cells[i + 2], cells[i + 3]];
            const note = map.get(at.join());
            const { name } = types[cells[i]];
            if (note) signs.push({ note, at, same: sameThing(note.name, name), name, seen_at });
        }
        return signs;
    }

    // ---- places with a name ----

    /** The places with a name: {name, at, by, last_at, before}. by: the outside agent that told it, or null for the owner. */
    _spots(place = this.place, older = this.older) {
        const here = place.spots, hidden = (key) => here.has(key) && [undefined, this.servers.current].includes(here.get(key).forgotten);
        return [...[...here.values()].filter(({ forgotten }) => !forgotten), ...[...older?.spots ?? []].filter(([key]) => !hidden(key)).map(([, spot]) => spot)];
    }

    /** Those in the other dimensions of this world. */
    _spotsElsewhere() {
        const { current } = this.servers;
        const dimensions = new Set([...this._dimensions(this.key), ...this.older ? this._dimensions(current) : []]);
        dimensions.delete(this.dimension);
        return [...dimensions].flatMap(dimension => this._spots(this._placeOf(this.key, dimension), this.older && this._placeOf(current, dimension)).map(spot => ({ ...spot, dimension })));
    }

    _spot(name) {
        return this._spots().find(spot => plainPlace(spot.name) === plainPlace(name));
    }

    /** What came into view is compared with the things noted, and nothing is ever looked for. @returns {boolean} whether some are gone. */
    _missed(signs) {
        const gone = new Map(); // by the note: {at, name, watched}
        for (const { note, at, same, name, seen_at } of signs) {
            const key = at.join();
            if (same) this.looked.set(key, seen_at);
            else {
                const before = gone.get(note);
                const watched = before?.watched || Date.now() - (this.looked.get(key) ?? 0) < WATCHED_MS;
                gone.set(note, before && before.at === note.at ? { ...before, watched } : { at: key === note.at.join() ? note.at : at, name, watched });
            }
        }
        for (const [thing, { at, name, watched }] of gone) {
            this._drop(this.place, thing);
            for (const half of halves(thing)) this.looked.delete(half.join());
            const [spot] = this._spots().filter(spot => near(spot.at, at)).sort((a, b) => awayFrom(middle(a.at), at) - awayFrom(middle(b.at), at));
            if (spot && !watched) this._tellMissed(spot, thing, at, name); // of what it saw happen it says nothing: the owner saw it too
        }
        return gone.size > 0;
    }

    _tellMissed(spot, thing, at, name) {
        const text = `At "${spot.name}" the ${thing.name} at ${placeText(at)} is ${isKept(name) ? `now ${name}` : 'gone'}.`;
        this._add(this.place, this._mark({ kind: 'change', at: [...at], spot: spot.name, name: thing.name, ...(isKept(name) && { now: name }), seen_at: Date.now() }));
        if (!this._change(halves(thing), text, true)) return;
        const now = Date.now(), id = this._idOf({ at });
        for (const [other, then] of this.told) if (now - then >= FRESH_MS) this.told.delete(other);
        if (this.told.has(id)) return; // it came and went again
        if (this.told.size < MOST_NEWS) {
            this.told.set(id, now);
            this.news.push(text);
        } else if (now - this.told_more >= FRESH_MS) {
            this.told_more = now;
            this.news.push('More than that has changed here. Ask me what, and I tell you what I have seen of it.');
        }
    }

    /** Notes the things near a place with a name that it did not know. @returns {boolean} whether there were some. */
    _learn({ types, cells }) {
        const spots = this._spots(), { things } = this.place;
        const kept = types.map(({ name }) => isKept(name));
        if (!spots.length || !kept.includes(true)) return false;
        let learned = false;
        for (let i = 0; i < cells.length && things.size < MOST_THINGS; i += 4) {
            if (!kept[cells[i]]) continue;
            const at = [cells[i + 1], cells[i + 2], cells[i + 3]], key = at.join();
            if (things.has(key) || this.older?.things.has(key) || !spots.some(spot => near(spot.at, at))) continue;
            const { seen_at = Date.now() } = types[cells[i]]; // as the memory has it, for what was seen before
            const thing = wholeOf(at, types[cells[i]], this.block);
            this._add(this.place, this._mark({ kind: 'thing', ...thing, seen_at }));
            this._putBack(this.place, thing);
            this.looked.set(key, seen_at);
            learned = true;
        }
        return learned;
    }

    /** A thing stands where it was said to be gone. */
    _putBack(place, thing) {
        for (const change of halves(thing).map(half => place.changes.get(half.join()))) if (change && sameThing(change.name, thing.name)) this._drop(place, change);
    }

    /** Notes the things near a place that were seen before it got its name. */
    _learnAround([x, y, z]) {
        const types = [], cells = [];
        for (let dx = -AROUND; dx <= AROUND; dx++) for (let dy = -AROUND; dy <= AROUND; dy++) for (let dz = -AROUND; dz <= AROUND; dz++) {
            const block = this.block(x + dx, y + dy, z + dz);
            if (block && isKept(block.name)) cells.push(types.push(block) - 1, x + dx, y + dy, z + dz);
        }
        this._learn({ types, cells });
    }

    /** Lets go of the things that are near no place with a name any more. */
    _tidy(place = this.place, spots = this._spots()) {
        for (const note of new Set([...place.things.values(), ...place.changes.values()])) if (!spots.some(spot => near(spot.at, note.at))) this._drop(place, note);
    }

    /**
     * Gives a place a name, or a name another place.
     * @param {string} given - the name, in the owner's words. The caller sees to it that it comes from them.
     * @param {number[]} at - the block the player stood in when it was said.
     * @param {string | null} by - the outside agent that says they said it.
     * @returns {{text: string, done: boolean}} what to tell the owner and the model.
     */
    namePlace(given, at, by = null) {
        const name = placeName(given);
        if (!this.key) return { done: false, text: 'You are not in a world.' };
        if (!plainPlace(name) || isAddress(name)) return { done: false, text: 'That is no name for a place. Ask the owner for one, such as "home".' };
        const spots = this._spots(), old = this._spot(name);
        const owners = by && old && this._ownersOnly(old);
        if (owners) return owners;
        if (!old && (spots.length >= MOST_SPOTS || by && spots.filter(spot => spot.by).length >= MOST_SPOTS / 2)) return { done: false, text: 'You remember as many places here as you can. The owner has to say which one to forget.' };
        const before = this.place.spots.get(plainPlace(name)), forgets = before?.forgotten ?? before?.forgets; // still to be carried out
        this._add(this.place, this._mark({ kind: 'spot', name, at: [...at], by, ...(forgets && { forgets }), last_at: Date.now() }));
        this._tidy();
        this._learnAround(at);
        this._save(this.place, true);
        const things = new Set([...this.place.things.values(), ...this.older?.things.values() ?? []]);
        const count = [...things].filter(thing => near(thing.at, at)).length;
        const moved = old && old.at.join() !== at.join() ? ` Before, that was ${placeText(old.at)}.` : '';
        const others = this._spotsElsewhere().filter(spot => plainPlace(spot.name) === plainPlace(name)).map(({ dimension }) => dimension);
        const stays = others.length ? ` The one in ${others.join(' and ')} stays too.` : '';
        const lost = this.visit && !this.servers.current ? ' It is forgotten when you leave, unless you tell me which server this is.' : '';
        return { done: true, text: `"${name}" is here from now on, at ${placeText(at)}.${moved}${stays} Of the doors, beds, chests and furnaces within ${AROUND} blocks I know ${count}. When I see later that one is gone, I say so.${lost}` };
    }

    /** Forgets a place with a name, and the things there. */
    forgetPlace(given, by = null) {
        const old = this.key && this._spot(String(given));
        if (!old) return { done: false, text: `You know no place called "${oneLine(given)}" in this dimension of this world.` };
        const owners = by && this._ownersOnly(old);
        if (owners) return owners;
        this._drop(this.place, old);
        const older = this.older?.spots.get(plainPlace(old.name));
        // while the server is not certain its notes are only read. It is carried out there when it is, or when the visit ends
        if (older && !(by && !older.by)) this._add(this.place, this._mark({ kind: 'spot', name: old.name, at: old.at, by, forgotten: this.servers.current }));
        this._tidy();
        this._save(this.place, true);
        return { done: true, text: `I forgot "${old.name}" at ${placeText(old.at)}.` };
    }

    _ownersOnly({ name, by }) {
        return by ? null : { done: false, text: `The owner gave "${name}" its place themselves. Only they can change that, with /bot in the game.` };
    }

    /** Where the player is, which is told every tick. */
    stand({ x, y, z }, now = Date.now()) {
        if (now - this.stood_at < 1000 && now >= this.stood_at) return;
        this.stood_at = now;
        for (const spot of this.place.spots.values()) {
            if (spot.forgotten) continue;
            if (now - spot.last_at < STAYS_MS || awayFrom({ x, y, z }, spot.at) > AROUND) continue;
            if (now - spot.last_at > 2 * STAYS_MS) spot.before = spot.last_at;
            spot.last_at = now;
            this._save(this.place);
        }
    }

    // ---- where the player died ----

    /** The player died at a block, which the bot knows because it was the one who did. */
    noteDeath(at) {
        if (!this.key) return;
        this._add(this.place, this._mark({ kind: 'death', at: [...at], seen_at: Date.now() }));
        this._save(this.place);
    }

    /** The latest deaths in this world, the last one first: they can be in another dimension than the player is now. */
    _deaths() {
        return this._everywhere('deaths').slice(0, MOST_DEATHS);
    }

    /** The notes of a kind in all dimensions of this world, the last one first. */
    _everywhere(kind) {
        const keys = this.older ? [this.key, this.servers.current] : [this.key];
        return keys.flatMap(key => [...this._dimensions(key)].flatMap(dimension => [...this._placeOf(key, dimension)[kind].values()].map(note => ({ ...note, dimension }))))
            .sort((a, b) => b.seen_at - a.seen_at);
    }

    // ---- what the owner said ----

    /** The ban that holds for a block, or null. The other half of a chest counts too. */
    banOn(at, name) {
        return this._bansHere().find(ban => this._covers(ban, at, name)) ?? null;
    }

    _covers(ban, at, name) {
        if (ban.at.join() === at.join()) return true;
        if (!PAIRS.includes(ban.name) || name && name !== ban.name || !beside(ban.at, at)) return false;
        // what is seen now counts more than a note: a small chest can have become half of a double one
        const joined = this._joined(at, ban.at, ban.name);
        if (joined !== null) return joined;
        const notes = [[at, ban.at], [ban.at, at]].map(([one, other]) => ({ note: this.chest(one), other }));
        if (notes.some(({ note, other }) => note && !note.big && note.apart?.some(place => place.join() === other.join()))) return false;
        const double = notes.find(({ note }) => note?.other)?.note;
        if (double) return [at, ban.at].every(half => this.chest(half) === double);
        // when it is not known whether they are one chest, it is left shut
        return !(this.block(...at)?.facing && this.block(...ban.at)?.facing) || this._pairs(at, ban.at, ban.name);
    }

    /** What is to be left alone near a point, in words. */
    shutNear(from, range = NEAR) {
        return this._bansToTell().filter(({ at }) => awayFrom(from, at) <= range).map(ban => `The ${ban.name} at ${placeText(ban.at)} stays shut. ${ban.by ?? 'The owner'} said: "${ban.words}".`);
    }

    _bansHere() {
        const { visit, servers } = this;
        const bans = this._bans();
        // While it is not certain which server it is, it may be any of those the owner spoke of. A chest too many stays shut then.
        // Bans of a visit without a name hold until they are lifted, as nothing says which server that was, and so do those under
        // any name that this address had: no naming may end a ban
        const had = visit ? [servers, ...this.others.values()].flatMap(({ had }) => had[servers.mark] ?? []) : [];
        const any = visit && !this.is_certain;
        return bans.filter(({ world, dimension }) => dimension === this.dimension &&
            (world === this.key || visit && (world === servers.current || world.startsWith('visit-') || had.includes(world) || any && world.startsWith('server-'))));
    }

    /** Each once, also when it is written under two names of a server. */
    _bansToTell() {
        return [...new Map(this._bansHere().reverse().map(ban => [`${ban.at.join()} ${ban.words}`, ban])).values()].reverse();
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
        if (!name) return { done: false, text: `You have not seen a chest, barrel, furnace or anything else that opens at ${placeText(at)}. Look at it first, or ask the owner which one is meant.` };
        if (by && this._bans().filter(ban => ban.by).length >= MOST_TOLD) return { done: false, text: `Outside agents have had ${MOST_TOLD} things left alone already, which is as many as they can. The owner can say it with /bot.` };
        const old = this.banOn(at, name);
        if (by && old && !old.by) return { done: true, text: `The owner said so already: "${old.words}".` };
        const ban = { name, at, world: this.key, dimension: this.dimension, by, words };
        const kept = this.yours.add(ban);
        if (this.visit && this.key !== this.visit) this._saveServers({ given: [...this.servers.given, ban] });
        return { done: true, text: `The ${name} at ${placeText(at)} stays shut from now on: "${oneLine(words)}".${this._othersText(at)}${kept ? '' : ' It could not be written down, so say it again after mindcraft was closed.'}` };
    }

    /**
     * The chests, barrels and furnaces that it knows near a block and that are not left alone, of whatever kind: "never take from
     * my barrels" and "everything here is Tom's" may have meant them too, and what is not said to be open the owner takes to be shut.
     */
    _othersText(at) {
        const from = middle(at);
        const others = this.near(from, NEAR).filter(note => !this.banOn(note.at, note.name)).flatMap(note => halves(note).map(half => ({ name: note.name, at: half, noted: note.at })));
        const known = (name, place) => others.some(other => other.at.join() === place.join()) || this.banOn(place, name) !== null;
        for (const name of OTHERS) {
            for (let i = 0; i <= MOST_OTHERS; i++) {
                const next = this.nearest(name, from, NEAR, place => !known(name, place));
                if (!next) break;
                const place = [next.x, next.y, next.z], half = this.halfOf(place, name);
                for (const one of half ? [place, half] : [place]) others.push({ name, at: one, noted: place });
            }
        }
        const once = others.filter(other => other.at.join() === other.noted.join()).sort((a, b) => awayFrom(from, a.at) - awayFrom(from, b.at));
        if (!once.length) return '';
        const kinds = Map.groupBy(once.slice(0, MOST_OTHERS), ({ name }) => name);
        const text = [...kinds].map(([name, places]) => `${name} ${places.map(({ at }) => placeText(at)).join(', ')}`).join(', ');
        return ` Only that one. Not left alone: ${text}${once.length > MOST_OTHERS ? ' and more' : ''}. If more than one was meant, each has to be named.`;
    }

    /**
     * What to ask the owner before a ban is lifted.
     * @returns {{text: string, done: boolean}} the question, or with done false why there is none.
     */
    askToLift(at) {
        const problem = this._problem(at, 'x');
        if (problem) return { done: false, text: problem };
        const ban = this._bansHere().find(ban => this._covers(ban, at, this._opens(at)));
        if (!ban) return { done: false, text: `Nothing was said about a block at ${placeText(at)}.` };
        return { done: true, text: `${ban.by ?? 'You'} told me: "${ban.words}". May I open the ${ban.name} at ${placeText(ban.at)} from now on?` };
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
        const kept = bans.map(({ from, ...ban }) => from.add({ ...ban, by, words, open: true })).every(written => written);
        const { given } = this.servers;
        if (this.visit && given.length) this._saveServers({ given: given.filter(ban => !bans.some(({ at: lifted, dimension }) => lifted.join() === ban.at.join() && dimension === ban.dimension)) });
        return { done: true, text: `The ${bans[0].name} at ${placeText(bans[0].at)} may be opened again.${kept ? '' : ' That could not be written down, so it will be shut again after mindcraft was closed.'}` };
    }

    _problem(at, words) {
        if (!Array.isArray(at) || at.length !== 3 || !at.every(Number.isInteger)) return 'Give the position of the block, as [x, y, z].';
        if (!this.key) return 'You are not in a world.';
        return typeof words === 'string' && oneLine(words) ? null : 'Only the owner decides that. Do it when they have just said so.';
    }

    _opens(at) {
        const name = this.block(...at)?.name ?? this.chest(at)?.name;
        return OPENS.includes(name) || OPENS_TOO.test(name) ? name : null;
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
        const where = this.visit && world !== this.key && !(this.is_certain && world === this.servers.current) ? ` on ${this.servers.names[world] ? `"${this.servers.names[world]}"` : 'a server without a name'}` : '';
        return `${by ? `Told by ${by}` : 'Owner'}${where}: "${words}" = ${name} ${placeText(at)}. It stays shut`;
    }

    _spotText({ name, at, by, last_at, before, dimension }, from) {
        if (dimension) return `"${name}" ${placeText(at)} is in ${dimension}, another dimension than this${by ? `, as ${by} told you` : ''}.`;
        const away = awayFrom(from, at), last = away > AROUND ? last_at : before;
        return `"${name}" ${placeText(at)}, ${Math.round(away)} blocks away${by ? `, as ${by} told you` : ''}.${last ? ` Last here ${when(last)}.` : ''}`;
    }

    _deathText({ at, seen_at, dimension }, from) {
        // the game does not say whether the player kept their things
        const text = at[1] < (dimension === 'overworld' ? -64 : 0) ? ' That is in the void, where nothing can be fetched.'
            : Date.now() - seen_at < DROPPED_MS ? ' If you dropped things there, they last 5 minutes.' : '';
        const where = dimension === this.dimension ? `${Math.round(awayFrom(from, at))} blocks away` : `in ${dimension}`;
        return `You died at ${placeText(at)}, ${where}, ${when(seen_at)}.${text}`;
    }

    /** The places and deaths that a prompt speaks of: where one is, what is spoken of, and a death just now. */
    _placeLines(from, about) {
        const spots = this._spots().sort((a, b) => awayFrom(from, a.at) - awayFrom(from, b.at));
        const elsewhere = this._spotsElsewhere().filter(({ name }) => saysPlace(about, name));
        // "old home" has "home" in it too, and is the one that is meant
        const named = spots.filter(({ name }) => saysPlace(about, name)).sort((a, b) => plainPlace(b.name).length - plainPlace(a.name).length);
        const some = [...new Set([...named, ...spots.slice(0, 1).filter(spot => awayFrom(from, spot.at) <= NEAR), ...elsewhere])].slice(0, 2).map(spot => `- ${this._spotText(spot, from)}`);
        const deaths = this._deaths().filter(({ seen_at }, i) => !i && Date.now() - seen_at < 2 * FRESH_MS || DEATH.test(about));
        const last = deaths.slice(0, 1).map(death => `- ${this._deathText(death, from)}`);
        const spoken = named.length + elsewhere.length > 0;
        return { named: spoken, lines: spoken ? [...some, ...last] : [...last, ...some] };
    }

    /** What changed at places with a name in the last days, some of a kind together. */
    _changedLines() {
        const all = this._everywhere('changes');
        const kinds = Map.groupBy(all, ({ spot, name, now, dimension }) => [spot, name, now, dimension].join());
        const lines = [...kinds.values()].map(some => {
            const [{ spot, name, now, dimension, seen_at }] = some;
            const at = some.slice(0, MOST_LISTED).map(change => placeText(change.at)).join(', ') + (some.length > MOST_LISTED ? ' and more' : '');
            const what = some.length > 1 ? `${some.length} ${name}s are` : `the ${name} at ${at} is`;
            return `- CHANGED, seen ${when(seen_at)}: At "${spot}"${dimension === this.dimension ? '' : ` in ${dimension}`} ${what} ${now ? `now ${now}` : 'gone'}${some.length > 1 ? `: ${at}` : ''}.`;
        });
        return all.length > 1 ? [`- ${all.length} things have changed at places with a name.`, ...lines] : lines;
    }

    /** Where some items were seen further away than it goes by itself, which is measured from start, or an empty text. */
    farther(names, from, start = from) {
        const far = this.near(from).filter(note => awayFrom(start, note.at) > NEAR && names.some(name => note.items[name]) && !this.banOn(note.at, note.name));
        return far.slice(0, 3).map(note => `You remember one further away: ${this._chestText(note, from, name => names.includes(name), 3)}. Give it as chest to go there.`).join('\n');
    }

    _serverText() {
        const { server } = this;
        if (server && this.is_certain) return `- This is the server the owner calls "${server}".`;
        if (server && this.servers.said) return `- This is "${server}", as you were told. The owner has not said so themselves, so what they had left alone on other servers stays shut too.`;
        if (server) return `- You take this to be "${server}", and will see whether it is by what you noted there. Do not ask. If the owner says that it is another, use nameServer.`;
        const names = Object.values(this.servers.names).slice(-5).map(name => `"${name}"`).join(', ');
        return `- The owner has not said which server this is, so what you note here is lost when they leave. When they say it, use nameServer.${names ? ` You know ${names}.` : ''}`;
    }

    /**
     * What a prompt says of all this, ten lines at most, or an empty text when there is nothing.
     * @param {{x, y, z}} from - where the player is.
     * @param {string} about - what is being talked about: the goal and the latest messages.
     */
    lines(from, about) {
        if (!this.key || !from) return '';
        const bans = this._bansToTell().sort((a, b) => awayFrom(from, a.at) - awayFrom(from, b.at));
        const lines = bans.slice(0, MOST_BANS).map(ban => `- ${this._banText(ban)}.`);
        if (bans.length > MOST_BANS) lines.push(`- ${bans.length - MOST_BANS} more are to be left alone. The bot keeps them shut by itself.`);
        lines.push(...this.changes.filter(({ at }) => Date.now() - at < FRESH_MS).slice(-MOST_CHANGES).map(({ text }) => `- CHANGED: ${text}`));
        if (this.visit) lines.push(this._serverText());
        const notes = this.near(from);
        const open = notes.filter(note => !this.banOn(note.at, note.name));
        const spoken = spokenOf(about);
        const matching = open.filter(({ items }) => Object.entries(items).some(([name, count]) => count && spoken(name)));
        const chests = matching.length || /\b(chest|barrel|box)/i.test(about);
        const places = this._placeLines(from, about);
        // the place that was asked for has a line in any case
        lines.push(...places.lines.slice(0, Math.max(places.named ? 1 : 0, MOST_LINES - 2 - lines.length - (chests ? 1 : 0))));
        const room = MOST_LINES - 2 - lines.length;
        if (matching.length) lines.push(...matching.slice(0, room).map(note => `- ${this._chestText(note, from, spoken, 3)}.`));
        else if (/\b(chest|barrel|box)/i.test(about)) lines.push(...open.filter(note => awayFrom(from, note.at) <= NEAR).slice(0, Math.min(room, 2)).map(note => `- ${this._chestText(note, from, () => true, 5)}.`));
        const names = this._spots().map(({ name }) => `"${name}"`), changed = this._everywhere('changes').length;
        if (!lines.length && !notes.length && !names.length) return '';
        return ['WHAT YOU REMEMBER (it may have changed since. What you see counts more)', ...lines,
            `Chests noted here: ${notes.length}.${notes.length ? ' Ask for more with recall, such as recall about "coal".' : ''}${names.length ? ` Places with a name here: ${names.slice(0, 10).join(', ')}${names.length > 10 ? ' and more' : ''}.` : ''}${changed ? ` Things that changed at such places: ${changed}. recall about "changed" says which.` : ''}`].join('\n');
    }

    /** All that is remembered about something, for whoever asks. */
    recall(from, about = '') {
        if (!this.key || !from) return 'You are not in a world.';
        const all = !about.trim() || /\b(chest|barrel|box)/i.test(about), spoken = spokenOf(about);
        const wanted = (name) => all || spoken(name);
        const notes = this.near(from).filter(({ items }) => all || Object.entries(items).some(([name, count]) => count && spoken(name)));
        const lines = this._bansToTell().map(ban => `- ${this._banText(ban)}.`);
        if (this.visit) lines.unshift(this._serverText());
        const spots = [...this._spots(), ...this._spotsElsewhere()].filter(({ name }) => all || saysPlace(about, name));
        const changed = all || spots.length || /chang|gone|miss|stol|steal|taken/i.test(about);
        const kept = new Set(this._everywhere('changes').filter(({ dimension }) => dimension === this.dimension).map(({ at }) => at.join()));
        const places = [
            ...changed ? this._changedLines() : [],
            ...this.changes.filter(({ said, cells }) => changed && said && !cells.some(at => kept.has(at))).slice(-12).map(({ text, at }) => `- CHANGED, seen ${when(at)}: ${text}`),
            ...spots.map(spot => `- ${this._spotText(spot, from)}`),
            ...this._deaths().filter(() => all || DEATH.test(about)).map(death => `- ${this._deathText(death, from)}`),
        ];
        lines.push(...places);
        lines.push(...notes.slice(0, 12).map(note => `- ${this._chestText(note, from, wanted, 12)}${this.banOn(note.at, note.name) ? '. To be left alone' : ''}.`));
        if (notes.length > 12) lines.push(`- and ${notes.length - 12} chests further away.`);
        if (!notes.length && (all || !places.length)) lines.push(all ? 'You remember no chest in this dimension of this world.' : `You remember no chest with ${oneLine(about)} in it, of ${this.near(from).length} you looked into here. There may be some where you have not looked.`);
        return lines.join('\n');
    }

    /** Resolves when all is on disk. */
    async saved() {
        await this.forgetting;
        await Promise.all([this.server_file, this.moved_file, this.yours.copy, ...[...this.places.values()].flatMap(({ files }) => files)].map(file => file.saved()));
    }
}
