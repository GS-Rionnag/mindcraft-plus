// The stand-in for a model in the big run: tests/client/courses/big/brain.js. A made-up land in place of the game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { decide, serve } from '../client/courses/big/brain.js';
import { failureOf, faultsOf, neverCame } from '../client/courses/big/faults.js';
import { Story, chaptersOf, howItEnded, isHome, wentWell } from '../client/courses/big/index.js';
import { commandIn, knowCommands, listen } from '../client/courses/big/listen.js';
import { keepStarts, savedIn, starts_folder, withAnswer } from '../client/courses/big/starts.js';
import { bring } from '../client/courses/big/to_page.js';
import { build } from '../client/courses/big/land.js';
import { Land as Survey, sites } from '../client/courses/big/search.js';
import { LiveRows } from '../client/recording/live.js';
import { strictFormat, stringifyTurns } from '../../src/utils/text.js';

const GOAL = 'This is your house. Get ready for your first night.';
const profile = JSON.parse(readFileSync(new URL('../../profiles/defaults/_default.json', import.meta.url), 'utf8'));
const DOCS = ['goTo', 'lookAt', 'collectBlocks', 'consume', 'placeHere', 'discard', 'craftRecipe', 'viewChest', 'takeFromChest', 'putInChest', 'smeltItem', 'endGoal'];
const MAX_MESSAGES = 30; // as in settings.js, and three quarters of them are shortened at once as in history.js

const away = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const MADE = { oak_planks: [4, { oak_log: 1 }], stick: [4, { oak_planks: 2 }], crafting_table: [1, { oak_planks: 4 }], wooden_pickaxe: [1, { oak_planks: 3, stick: 2 }], stone_pickaxe: [1, { cobblestone: 3, stick: 2 }],
    torch: [4, { coal: 1, stick: 1 }], furnace: [1, { cobblestone: 8 }], iron_sword: [1, { iron_ingot: 2, stick: 1 }], stone_sword: [1, { cobblestone: 2, stick: 1 }] };
const GIVES = { wood: ['oak_log', 'oak_log'], oak_log: ['oak_log', 'oak_log'], stone: ['stone', 'cobblestone'], coal: ['coal_ore', 'coal'], iron_ore: ['iron_ore', 'raw_iron'] };

/** A land of single things, each good for some items, and a bot in it that does as it is told. */
class Land {
    constructor(things, { commands = DOCS, broken = [] } = {}) {
        Object.assign(this, { things: things.map(([name, at, left = 0]) => ({ name, at, left })), commands, broken, at: [100, 70, 100], has: {}, food: 14, memory: '', turns: [], asked: [], ended: false });
    }
    view() { return this.things.filter(({ at }) => away(at, this.at) <= 64).sort((a, b) => away(a.at, this.at) - away(b.at, this.at)); }
    system(template) {
        const list = Object.values(Object.fromEntries(this.view().reverse().map(one => [one.name, one]))).map(({ name, at }) => `\n- ${name}: 3 seen, nearest at (${at.join(', ')}), ${away(at, this.at).toFixed(1)} away`).join('');
        const docs = `\n*COMMAND DOCS\nYou can use the following commands.\n${this.commands.map(name => `${name}: What it does.\n`).join('')}*\n`;
        return template.replaceAll('$NAME', 'tuna').replace('$SELF_PROMPT', `YOUR CURRENT ASSIGNED GOAL: "${GOAL}"\n`).replace('$MEMORY', () => this.memory).replace('$EXAMPLES', '').replace('$COMMAND_DOCS', docs)
            .replace('$INVENTORY', `INVENTORY${Object.entries(this.has).filter(([, count]) => count).map(([name, count]) => `\n- ${name}: ${count}`).join('') || ': Nothing'}\nWEARING: Nothing\nHOLDING: Nothing\nOFF HAND: Nothing`)
            .replace('$STATS', `STATS\n- Position: x: ${this.at[0]}.50, y: ${this.at[1]}.00, z: ${this.at[2]}.50\n- Health: 20 / 20\n- Hunger: ${this.food} / 20\nENTITIES_IN_VIEW none\nBLOCKS_IN_VIEW${list}`);
    }
    give(name, count) { this.has[name] = (this.has[name] ?? 0) + count; }
    perform({ name, params = {} }) {
        if (this.broken.includes(params.type ?? name)) return `You looked around and see no ${params.type} that you can get.`;
        if (name === 'goTo') { this.at = params.target.block_loc; return `You walked to there and are at (${this.at.join(', ')}), 1 blocks from it.`; }
        if (name === 'collectBlocks') {
            const [kind, drop] = GIVES[params.type];
            let got = 0;
            for (const one of this.view().filter(thing => thing.name === kind && away(thing.at, this.at) <= 48)) { const now = Math.min(one.left, params.num - got); got += now; one.left -= now; }
            this.things = this.things.filter(one => one.name !== kind || one.left);
            this.give(drop, got);
            return got >= params.num ? `You collected ${got} ${drop}.` : `You looked around and see no more ${params.type} that you can get. You collected ${got}.`;
        }
        if (name === 'craftRecipe') {
            const [gives, takes] = MADE[params.recipe_name];
            const times = params.num ?? 1;
            if (Object.entries(takes).some(([part, count]) => (this.has[part] ?? 0) < count * times)) return `You cannot craft ${params.recipe_name}.`;
            for (const [part, count] of Object.entries(takes)) this.has[part] -= count * times;
            this.give(params.recipe_name, gives * times);
            return `You crafted ${gives * times} ${params.recipe_name}.`;
        }
        if (name === 'placeHere') { this.has[params.type]--; this.things.push({ name: params.type, at: this.at, left: 0 }); return `You placed ${params.type} at (${this.at.join(', ')}). You have 0 ${params.type} left.`; }
        if (name === 'smeltItem') { this.has.raw_iron -= params.num; this.give('iron_ingot', params.num); return `You smelted ${params.num}.`; }
        if (name === 'lookAt') return 'You look there.';
        if (name === 'viewChest') return 'The chest at (103, 70, 100) contains:\n- 3 bread\n- 2 string\nIt has 25 free slots.';
        if (name === 'takeFromChest') { for (const [item, count] of Object.entries(params.items)) this.give(item, count); return 'You took it.'; }
        if (name === 'putInChest' || name === 'discard') { for (const [item, count] of Object.entries(params.items)) this.has[item] -= count; return 'It is gone.'; }
        if (name === 'consume') { this.has[params.item_name]--; this.food += 5; return `You consumed 1 ${params.item_name}.`; }
        if (name === 'endGoal') { this.ended = true; return 'Goal ended.'; }
        throw new Error(`There is no command ${name}`);
    }
    add(role, content) {
        this.turns.push({ role, content });
        if (this.turns.length < MAX_MESSAGES) return;
        const chunk = this.turns.splice(0, Math.floor(MAX_MESSAGES * 0.75));
        while (this.turns[0]?.role === 'assistant') chunk.push(this.turns.shift());
        const prompt = profile.saving_memory.replaceAll('$NAME', 'tuna').replace('$MAX_MEMORY_CHARS', '4000').replace('$MEMORY', () => this.memory).replace('$TO_SUMMARIZE', () => stringifyTurns(chunk));
        this.memory = decide([{ role: 'system', content: prompt }, { role: 'user', content: '_' }]);
        this.shortened = (this.shortened ?? 0) + 1;
    }
    step() {
        this.add('system', `You are self-prompting with the goal: '${GOAL}'. Your next response MUST end with a command block. Respond:`);
        const messages = [{ role: 'system', content: this.system(profile.conversing) }, ...strictFormat(structuredClone(this.turns))];
        const said = decide(messages, this.clock());
        const command = JSON.parse(said.match(/```command\n(.*)\n```$/)[1]);
        this.asked.push({ messages, said, command, at: this.at, view: this.view() });
        this.add('assistant', said);
        this.add('system', this.perform(command));
    }
    clock() { return 0; }
    play(most = 150) {
        while (!this.ended && this.asked.length < most) this.step();
        return this;
    }
}
const NEAR_HOME = [['chest', [103, 70, 100]], ['lantern', [101, 72, 101]]];
const GOOD = [...NEAR_HOME, ['oak_log', [130, 70, 110], 20], ['stone', [150, 72, 120], 90], ['rail', [185, 75, 140]], ['coal_ore', [200, 70, 150], 9], ['iron_ore', [205, 68, 150], 7]];

test('the stand-in gets ready for the night and comes home', () => {
    const land = new Land(GOOD).play();
    assert.ok(land.ended, land.asked.map(({ said }) => said).join('\n'));
    assert.equal(land.has.iron_sword, 1);
    assert.ok(land.has.torch >= 4);
    assert.ok(away(land.at, [100, 70, 100]) <= 6, 'it is home');
    assert.equal(land.asked.at(-2).command.name, 'putInChest');
});

test('the stand-in names no place but those in the request, or 20 to 40 blocks away', () => {
    for (const land of [new Land(GOOD), new Land(NEAR_HOME), new Land([]), new Land(GOOD, { broken: ['stone', 'coal'] })]) {
        for (const { messages, command, at } of land.play().asked) {
            const spot = command.params?.target?.block_loc;
            if (!spot) continue;
            const given = messages.some(({ content }) => content.includes(`(${spot.join(', ')})`));
            assert.ok(given || away(spot, at) >= 19 && away(spot, at) <= 41, `${spot} from ${at}`);
        }
    }
});

test('the stand-in goes on without what fails three times, and still knows that and its home after 80 messages', () => {
    const land = new Land([...NEAR_HOME, ['oak_log', [130, 70, 110], 90], ['stone', [150, 72, 120], 90]]).play();
    assert.ok(land.ended);
    assert.ok(land.asked.length * 3 >= 80, `${land.asked.length} answers`);
    assert.ok(land.shortened >= 2);
    for (const type of ['coal', 'iron_ore']) assert.equal(land.asked.filter(({ command }) => command.params?.type === type).length, 3, type);
    assert.match(land.memory, /Home at \(100, 70, 100\)/);
    assert.match(land.memory, /Lost: .*light/);
    assert.ok(away(land.at, [100, 70, 100]) <= 6);
});

/** The commands it gave, without those in between that did something else. */
const times = (land, name, item) => land.asked.filter(({ command: { name: one, params } }) => one === name && (params.recipe_name ?? params.type) === item).length;

test('the stand-in goes closer to a table it cannot reach, and to other ground when there is no room', () => {
    class Tight extends Land {
        perform(command) {
            const { name, params } = command;
            const reached = this.things.some(one => one.name === 'crafting_table' && away(one.at, this.at) <= 2);
            if (name === 'craftRecipe' && /pickaxe|sword|furnace/.test(params.recipe_name) && !reached) return 'You cannot click on the crafting_table: no side of it is in view and within reach.';
            if (name === 'placeHere' && String(this.at) === (this.no_room ??= String(this.at))) return 'There is no free, level ground here.';
            const said = super.perform(command);
            if (name === 'placeHere') this.at = [this.at[0] + 5, this.at[1], this.at[2]];
            return said;
        }
    }
    const land = new Tight(GOOD).play();
    assert.ok(land.ended, land.asked.map(({ said }) => said).join('\n'));
    assert.equal(land.has.iron_sword, 1);
    for (const tool of ['wooden_pickaxe', 'stone_pickaxe']) assert.ok(times(land, 'craftRecipe', tool) <= 2, tool);
});

test('the stand-in takes in hand what the bot asks for, and places it there', () => {
    class Bag extends Land {
        perform(command) {
            if (command.name === 'equip') { this.held = command.params.item_name; return `You hold ${this.held}.`; }
            if (command.name === 'placeHere' && this.held !== command.params.type) return `The ${command.params.type} is in your inventory and not in your hotbar. Take it in hand with equip first.`;
            return super.perform(command);
        }
    }
    const land = new Bag(GOOD, { commands: [...DOCS, 'equip'] }).play();
    assert.equal(land.has.iron_sword, 1);
    const names = land.asked.map(({ command }) => command.name);
    for (const [i, name] of names.entries()) if (name === 'equip') assert.deepEqual([names[i - 1], names[i + 1]], ['placeHere', 'placeHere']);
    assert.ok(names.includes('equip'));
});

test('the stand-in follows the lanterns it saw to the old mine, but only after five minutes without iron', () => {
    // iron is seen only from close by, as in a tunnel
    class Path extends Land { view() { return super.view().filter(({ name, at }) => !/iron|rail/.test(name) || away(at, this.at) <= 16); } }
    class Late extends Path { clock() { return this.asked.length * 20; } }
    const things = [...NEAR_HOME, ['oak_log', [90, 70, 130], 20], ['stone', [80, 70, 140], 90], ['coal_ore', [84, 70, 146], 9],
        ['lantern', [120, 72, 116]], ['lantern', [129, 72, 126]], ['lantern', [138, 72, 136]], ['rail', [148, 70, 147]], ['iron_ore', [152, 68, 152], 7]];
    const follows = ({ said }) => said.includes('lit a path with lanterns');
    const late = new Late(things).play();
    assert.equal(late.has.iron_sword, 1, late.asked.map(({ said }) => said).join('\n'));
    const [step] = late.asked.filter(follows);
    assert.ok(late.asked.indexOf(step) * 20 >= 300);
    for (const { messages, command, at } of late.asked) {
        const spot = command.params?.target?.block_loc;
        assert.ok(!spot || messages.some(({ content }) => content.includes(`(${spot.join(', ')})`)) || away(spot, at) >= 19 && away(spot, at) <= 41, String(spot));
    }
    assert.ok(!new Path(things).play().asked.some(follows), 'not before');
    assert.ok(!new Late([...things.slice(0, 5), ...things.slice(8)]).play().asked.some(follows), 'not when it saw none');
    const nowhere = new Late(things.slice(0, 8)).play();
    assert.ok(nowhere.ended && nowhere.asked.filter(follows).length <= 6, 'a path to nothing ends the search');
});

test('the stand-in walks to no treetop or cliff while there is anything on the ground', () => {
    const land = new Land([...NEAR_HOME, ['jungle_leaves', [160, 84, 100]], ['andesite', [100, 95, 155]], ['sand', [70, 69, 130]]]);
    for (const { command, view } of land.play(12).asked) {
        const spot = command.params?.target?.block_loc;
        if (spot && view.some(({ name }) => name === 'sand')) assert.ok(Math.abs(spot[1] - 70) <= 3, String(spot));
    }
});

test('the stand-in goes on without what cannot be made after three tries', () => {
    class Never extends Land { perform(command) { return command.params?.recipe_name === 'stone_pickaxe' ? 'You cannot click on the crafting_table.' : super.perform(command); } }
    const land = new Never(GOOD).play();
    assert.ok(land.ended);
    // one more when the conversation was shortened in between, as the count is not in its notes
    assert.ok([3, 4].includes(times(land, 'craftRecipe', 'stone_pickaxe')));
});

test('the stand-in keeps nothing between requests, and uses only commands the bot has', () => {
    const { asked } = new Land(GOOD).play();
    for (const { messages, said } of asked.toReversed()) assert.equal(decide(messages), said);
    const names = (land) => new Set(land.play().asked.map(({ command }) => command.name));
    assert.ok(!names(new Land(GOOD)).has('digDown'));
    const few = [...GOOD.slice(0, -1), ['iron_ore', [205, 68, 150], 2]];
    class Deep extends Land { perform(command) { return ['digDown', 'goToSurface'].includes(command.name) ? 'You are there.' : super.perform(command); } }
    const deep = names(new Deep(few, { commands: [...DOCS, 'digDown', 'goToSurface'] }));
    assert.ok(deep.has('digDown') && deep.has('goToSurface'));
});

test('the files of the stand-in hold no place, no seed and no chapter', () => {
    const code = readFileSync(new URL('../client/courses/big/brain.js', import.meta.url), 'utf8');
    assert.doesNotMatch(code, /-?\d{2,}, -?\d{2,}, -?\d{2,}/);
    assert.doesNotMatch(code, /\bseed\b|chapter|^import .*from '\./im);
});

test('the stand-in answers over HTTP as LM Studio does, and tells of each question and answer', async (t) => {
    const told = [];
    const { url, close } = await serve(event => told.push(event), { faster: 100 });
    t.after(close);
    const land = new Land(GOOD);
    const messages = [{ role: 'system', content: land.system(profile.conversing) }, { role: 'user', content: '_' }];
    const { choices: [choice] } = await (await fetch(`${url}/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'x', messages }) })).json();
    assert.equal(choice.message.content, decide(messages));
    assert.equal(choice.finish_reason, 'stop');
    assert.deepEqual(told.map(({ kind }) => kind), ['question', 'answer']);
    assert.ok(told[1].data.made_up && told[1].wall >= told[0].wall);
});

test('a request that cannot be answered ends neither the stand-in nor what it told before', async (t) => {
    t.mock.method(console, 'error', () => {});
    let times = 0;
    const { url, close } = await serve(() => {}, { think: () => times++ ? Promise.resolve({ text: 'Now.', by: 'x' }) : Promise.reject(new Error('gone')) });
    t.after(close);
    const ask = () => fetch(`${url}/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'x', messages: [{ role: 'system', content: 'x' }] }) });
    assert.equal((await ask()).status, 500);
    assert.equal((await ask()).status, 200);
});

test('a command is noticed in every form in which the bot takes it, and one that is no JSON ends nothing', () => {
    knowCommands();
    const fence = (text, label = 'command') => `I go.\n\`\`\`${label}\n${text}\n\`\`\``;
    for (const answer of [fence('{"name":"endGoal"}'), `${fence('{"name":"endGoal"}')}\nGood night!`, fence('{\n  "name": "endGoal"\n}'), fence('{ "name": "endGoal", "params": {} }', 'json')]) {
        const events = [], state = {};
        listen(events, state)({ kind: 'answer', wall: 5, text: answer, raw: answer, data: {} });
        assert.equal(state.ended, true, answer);
        assert.deepEqual(events.map(({ kind, text }) => [kind, text])[1], ['task', 'endGoal']);
    }
    const go = commandIn(fence('{"name": "goTo",\n "params": {"target": {"block_loc": [0, 70, 0]}}}'));
    assert.deepEqual([go.name, go.params, go.words], ['goTo', { target: { block_loc: [0, 70, 0] } }, 'I go.']);
    assert.equal(commandIn(fence('{"name":"putInChest","params":{"items":{"stick":3}}}')).name, 'putInChest');
    for (const wrong of ['{"name":"goTo","params":{"target":{"block_loc":[1,2,3]},}}', '{"name":"flyAway"}']) {
        const events = [], state = {};
        listen(events, state)({ kind: 'answer', wall: 5, text: wrong, raw: fence(wrong), data: {} });
        assert.deepEqual([events.length, state.ended], [1, undefined]);
    }
    assert.deepEqual(commandIn('I think first.'), { words: 'I think first.' });
});

test('who died comes home only by walking there, and a mine under the house is not home', () => {
    const at = [1, 70, 1];
    assert.equal(howItEnded(at, WAY, { deaths: 0, out: true }), 'home');
    assert.equal(howItEnded(at, WAY, { deaths: 1, out: false }), 'home only by dying');
    assert.equal(howItEnded(at, WAY, { deaths: 1, out: true }), 'home, after dying');
    assert.equal(isHome([1, 40, 1], WAY), false);
    assert.equal(howItEnded([1, 40, 1], WAY, { deaths: 0, out: true }), 'ended away from home');
    assert.deepEqual(['home', 'went on to hill', 'home, after dying', 'stuck'].map(wentWell), [true, true, false, false]);
});

test('the starts of a day are kept only where all of one was saved, and the first answer of the bot is in it', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'starts-')), world = `test-${process.pid}`, to = starts_folder(world);
    try {
        for (const name of ['tree.tgz', 'tree.json', 'tree.seen.json.gz', 'hill.tgz']) writeFileSync(path.join(dir, name), name.endsWith('.json') ? '{"memory":"x"}' : '');
        assert.deepEqual(savedIn(dir), ['tree']);
        keepStarts(dir, world, { chapters: ['house', 'tree', 'hill'], spans: [5, 60, 90], result: 'home' });
        assert.deepEqual(savedIn(to), ['tree']);
        assert.equal(existsSync(path.join(to, 'hill.tgz')), false);
        assert.deepEqual(JSON.parse(readFileSync(path.join(to, 'tree.json'), 'utf8')), { memory: 'x', ended: 'went on to hill', seconds: 60 });
    } finally {
        [dir, to].forEach(folder => rmSync(folder, { recursive: true, force: true }));
    }
    const [asked, first] = [{ role: 'system', content: 'Your goal' }, { role: 'assistant', content: 'That is home.' }];
    const content = (memory) => JSON.parse(memory).turns.map(turn => turn.content);
    assert.deepEqual(content(withAnswer(JSON.stringify({ turns: [asked] }), 'That is home.')), ['Your goal', 'That is home.']);
    assert.deepEqual(content(withAnswer(JSON.stringify({ turns: [asked, first] }), 'I walk.')), ['Your goal', 'That is home.']);
});

test('filmed days that came back from another machine go to the page, the named one as the latest', () => {
    const [from, to] = ['from-', 'to-'].map(name => mkdtempSync(path.join(tmpdir(), name)));
    try {
        for (const [id, film] of [['one', true], ['two', false]]) {
            mkdirSync(path.join(from, id));
            writeFileSync(path.join(from, id, 'run.json'), JSON.stringify({ id, film: {} }));
            if (film) writeFileSync(path.join(from, id, 'film.mp4'), 'x');
        }
        writeFileSync(path.join(from, 'shown.json'), '{"latest":"one"}');
        assert.deepEqual(bring(from, to), { brought: ['one'], without: ['two'], latest: 'one' });
        assert.equal(JSON.parse(readFileSync(path.join(to, 'shown.json'), 'utf8')).latest, 'one');
        writeFileSync(path.join(to, 'one', 'note'), 'of the owner');
        writeFileSync(path.join(from, 'shown.json'), '{"latest":"two"}');
        assert.equal(bring(from, to).latest, null, 'one without its film cannot be shown');
        assert.ok(existsSync(path.join(to, 'one', 'note')));
        assert.equal(JSON.parse(readFileSync(path.join(to, 'shown.json'), 'utf8')).latest, 'one');
    } finally {
        [from, to].forEach(folder => rmSync(folder, { recursive: true, force: true }));
    }
});

const WAY = { site: { width: 6 }, hash: 'x', places: { start: [0, 70, 0], door: [3, 70, 0], gap: [20, 70, 0], over: [26, 70, 0], wood: [40, 70, 0], front: [90, 70, 0], room: [100, 60, 0], chest: [0, 70, 1] } };
const HOME = 'goTo {"target":{"block_loc":[0,70,0]},"closeness":2}';
/** A day that is walked along a line, a block a row. */
function walked() {
    const spots = [...Array(101).keys(), ...Array(101).keys().map(i => 100 - i)];
    const rows = spots.map((x, i) => ({ n: i, wall: 1000 + 50 * i, at: [x, 70, 0], state: 0, keys: x === 40 ? 128 : 0, target: x === 40 ? { block: 'oak_log' } : null, screen: null }));
    return { rows, events: [{ kind: 'task', n: 101, wall: rows[101].wall + 10, text: HOME }] };
}

test('the chapters of a day are found, and a chapter saved in it goes on to the same next one', () => {
    const { rows, events } = walked();
    const whole = chaptersOf(rows, events, WAY);
    assert.deepEqual(whole.map(({ id }) => id), ['house', 'stream', 'tree', 'hill', 'mine', 'dusk', 'home']);
    for (const [i, { id, from, to }] of whole.entries()) {
        // what had begun is saved with its place
        const story = new Story(WAY);
        for (const row of rows.slice(0, from + 1)) story.next(row, events.find(({ n }) => n === row.n)?.text);
        const saved = JSON.parse(JSON.stringify({ ...WAY, chapter: id, begun: story.begun }));
        const alone = chaptersOf(rows.slice(from + 1), events.map(event => ({ ...event, n: event.n - from - 1 })), saved);
        assert.deepEqual(alone.map(one => one.id), whole.slice(i).map(one => one.id));
        assert.equal(alone[0].to + 1, to - from);
        assert.equal(alone[0].edition, whole[i].edition);
    }
    const results = (result) => chaptersOf(rows, events, WAY, result).map(one => one.result);
    assert.deepEqual(new Set(results('home')), new Set(['done']));
    assert.deepEqual(results('stuck').slice(-2), ['done', 'stuck']);
    assert.equal(results('went on to mine').at(-1), 'done');
});

test('faults are counted by chapter and by day, and a fault of every day comes before one of a single day', () => {
    assert.equal(failureOf('SYSTEM: Action output: You crafted 4 stick, and have 4 now.'), null);
    for (const said of ['You do not see any cow from here. You last saw one at (1, 2, 3), 3 minutes ago', 'You looked all around and do not see any cow within 48 blocks', 'You looked all around and see no chest or barrel.',
        'The crafting_table is in your inventory and not in your hotbar. Take it in hand with equip first.', 'mineAll is not a command.']) assert.ok(failureOf(`SYSTEM: Action output: ${said}`), said);
    assert.equal(failureOf('You killed 1 cow. Enemies in view: none.'), null);
    const refused = (at) => `SYSTEM: Action output: Crafting stone_pickaxe takes a crafting table. You cannot click on the crafting_table at (${at}): no side of it is in view.`;
    assert.equal(failureOf(refused('-176, 63, 79')), failureOf(refused('4, 60, 1')));
    const day = (id, reports) => {
        const { rows, events } = walked();
        const all = [...events, ...reports.map(([n, text]) => ({ kind: 'report', n, wall: rows[n].wall, text }))];
        return { run: { id, result: 'home', chapters: chaptersOf(rows, all, WAY) }, rows, events: all };
    };
    const lost = 'You could not get to (1, 2, 3): there is no way.';
    const days = [day('one', [[60, lost]]), day('two', [[61, lost], [95, refused('1, 2, 3')], [96, refused('1, 2, 3')]])];
    const failed = faultsOf(days).filter(({ kind }) => kind === 'failed');
    assert.deepEqual(failed.map(({ chapter, days, times }) => [chapter, days, times]), [['hill', 2, 2], ['mine', 1, 2]]);
    assert.deepEqual(failed[0].example, { id: 'one', n: 60 });
    assert.deepEqual(neverCame(days), ['deeper', 'furnace']);
    const late = { ...days[0], run: { ...days[0].run, result: 'too late' } };
    assert.ok(faultsOf([late]).some(({ kind, what }) => kind === 'ended' && what === 'too late'));
});

test('the rows of a day are read while it goes on, with the task given in each', () => {
    const { rows, events } = walked();
    const dir = mkdtempSync(path.join(tmpdir(), 'live-'));
    try {
        const live = new LiveRows(dir);
        assert.deepEqual(live.take([]), []);
        const text = rows.map(row => `${JSON.stringify(row)}\n`).join('');
        const got = [];
        for (let i = 0; i < text.length; i += 5000) { // which cuts lines in two
            appendFileSync(path.join(dir, 'ticks.jsonl'), text.slice(i, i + 5000));
            got.push(...live.take(events));
        }
        assert.deepEqual(got.map(({ row }) => row), rows.slice(0, -1), 'all but the last, of which it is not known how long it lasts');
        assert.deepEqual(got.filter(({ task }) => task).map(({ row, task }) => [row.n, task]), [[101, HOME]]);
    } finally {
        rmSync(dir, { recursive: true });
    }
});

/** 140 by 140 blocks: a stream from north to south at x = 0, trees and then a hill to the east of it. */
function made(change = () => ({})) {
    const map = { seed: 1, x: -50, z: -70, size: 140, names: ['grass_block'], height: [], water: [], tree: [], top: [] };
    for (let z = -70; z < 70; z++) for (let x = -50; x < 90; x++) {
        const stream = x >= 0 && x < 8;
        const one = { height: stream ? 60 : 63 + Math.max(0, Math.min(14, x - 60)), water: stream ? 3 : 0, tree: x > 20 && x < 34 && x % 5 === 0 && z % 5 === 0 ? 5 : 0, ...change(x, z) };
        for (const name of ['height', 'water', 'tree']) map[name].push(one[name]);
        map.top.push(0);
    }
    return new Survey(map);
}

test('the search finds a house, a stream, trees and a hill in a row, and says how far it is to walk', () => {
    const [site] = sites(made());
    assert.ok(site.house[0] < 0 && site.near[0] === -1 && site.far[0] === 8 && site.over === 'east' && site.width === 8, JSON.stringify(site));
    assert.ok(site.wood[0] > 8 && site.wood[0] < 40);
    assert.ok(site.mine[0] >= 50 && site.mine[0] <= 60 && site.into === 'east' && site.seen);
    assert.ok(site.walk.every(blocks => blocks > 5 && blocks < 70));
});

test('the search takes no land with a dry way round the stream, a cliff on the way, or no trees', () => {
    assert.deepEqual(sites(made((x, z) => Math.abs(z) % 50 < 4 && x >= 0 && x < 8 ? { height: 63, water: 0 } : {})), []);
    assert.deepEqual(sites(made(x => x > 40 && x < 60 ? { height: 72 } : {})).filter(({ mine }) => mine[0] > 40), []);
    assert.deepEqual(sites(made(() => ({ tree: 0 }))), []);
});

test('the house, the bridge and the mine stand on the land, and their places can be stood at', () => {
    const land = made();
    const [site] = sites(land);
    const { commands, creatures, places } = build(land, site);
    // the commands carried out, over the ground
    const blocks = new Map();
    const at = (x, y, z) => blocks.get(`${x},${y},${z}`) ?? (y <= land.ground([x, z]) ? 'stone' : y <= land.ground([x, z]) + land.deep([x, z]) ? 'water' : 'air');
    const soft = (name) => ['air', 'water'].includes(name);
    for (const command of commands) {
        const [word, ...rest] = command.split(' ');
        if (word === 'item') { assert.match(at(...rest.slice(2, 5).map(Number)), /^chest/); continue; }
        const n = word === 'fill' ? 6 : 3;
        const spot = rest.slice(0, n).map(Number), block = rest[n], filter = rest[n + 2];
        assert.ok(spot.every(Number.isInteger) && ['fill', 'setblock'].includes(word), command);
        const [a, b] = [spot.slice(0, 3), spot.slice(-3)];
        for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++) for (let z = Math.min(a[2], b[2]); z <= Math.max(a[2], b[2]); z++)
            if (!filter || (filter.startsWith('#') ? soft(at(x, y, z)) : at(x, y, z) === filter)) blocks.set(`${x},${y},${z}`, block);
    }
    const open = (name) => /^(air|rail|water|.*_door|ladder)/.test(name);
    for (const [name, [x, y, z]] of Object.entries(places)) {
        if (name === 'chest' || name === 'gap') continue;
        assert.ok(open(at(x, y, z)) && open(at(x, y + 1, z)), `${name}: ${at(x, y, z)} ${at(x, y + 1, z)}`);
        assert.ok(!soft(at(x, y - 1, z)), `${name} on ${at(x, y - 1, z)}`);
    }
    const all = [...blocks.values()];
    const count = (name) => all.filter(block => block.startsWith(name)).length;
    assert.equal(count('iron_ore'), 2);
    assert.ok(count('coal_ore') >= 6 && count('ladder') >= 6 && count('lantern') >= 4);
    assert.equal(count('cobblestone') + all.filter(block => /_log/.test(block)).length, 0, 'nothing a wish asks for');
    assert.ok(creatures.length >= 1);
});
