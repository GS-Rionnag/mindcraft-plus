// Standing orders for creatures, as a model writes them: one to a line, who and when before a colon and what to do after it. This file only
// reads and writes that text. meetings.js goes by it, and reflexes.js carries out what comes of it.
//
// No order is ever made up here. One that cannot be read is refused with the reason, and never guessed at.

/** What there is to choose. The first three can be done anywhere. The others only beside a job that takes them, see passes in TASKS. */
export const CHOICES = {
    kill: 'your job waits while you fight them hand to hand with the best weapon in your hotbar, and then goes on. You also hit whatever else attacks you meanwhile.',
    away: 'you turn round and run until you are clear of them, about 18 blocks. Your job ends, and you are told, so that you can plan anew.',
    ignore: 'your job goes on, whatever they do.',
    hit: 'you hit them once as they come past, and your job goes on. Only on the way somewhere.',
    round: 'you walk in a curve past them, over ground you have seen, and your job goes on. Only on the way somewhere, and where there is room.',
};
const ANYWHERE = ['kill', 'away', 'ignore'];

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const COMPARE = {
    '>=': ['at least', 'from', 'no less than', '>=', 'or more', 'or over', 'or farther', 'or further', '\\+'],
    '<=': ['at most', 'up to', 'no more than', '<=', 'within', 'or less', 'or fewer', 'or lower', 'or below', 'or nearer', 'or closer'],
    '>': ['more than', 'over', 'above', 'farther than', 'further than', 'beyond', '>'],
    '<': ['less than', 'fewer than', 'under', 'below', 'closer than', 'nearer than', '<'],
    '=': ['exactly', '='],
};
const WORDS = Object.entries(COMPARE).flatMap(([op, words]) => words.map(word => [word, op])).sort((a, b) => b[0].length - a[0].length);
const anyOf = (words) => `(?:${words.join('|')})`;
const AMOUNT = `(?:(${anyOf(WORDS.map(([word]) => word).filter(word => !/^or |\+/.test(word)))})\\s*)?(\\d+|${NUMBERS.slice(1).join('|')})(?:\\s*(${anyOf(WORDS.map(([word]) => word).filter(word => /^or |\+/.test(word)))}))?`;
const opOf = (word) => WORDS.find(([known]) => known.replace('\\', '') === word)?.[1];
const SHOWN = { '>=': n => `at least ${n}`, '<=': n => `up to ${n}`, '>': n => `more than ${n}`, '<': n => `less than ${n}`, '=': n => `${n}` };

/** Whether a number fits all of these, each as {op, n}. */
export const fits = (number, all = []) => all.every(({ op, n }) => ({ '>=': number >= n, '<=': number <= n, '>': number > n, '<': number < n, '=': number === n })[op]);

const amount = (before, digits, after) => ({ op: opOf(before ?? after), n: /\d/.test(digits) ? Number(digits) : NUMBERS.indexOf(digits) });

// what can be true or not of a creature, or of where the player is
const FLAGS = [
    ['coming', /^(coming|approaching)( (nearer|closer|near|at (you|me)|towards? (you|me)))?$/, 'coming nearer'],
    ['hissing', /^(hissing|swelling|lit|about to blow up)$/, 'hissing'],
    ['burning', /^(burning|on fire)$/, 'burning'],
    ['drawing', /^(drawing( (its|a|the))? bow|aiming( at (you|me))?|shooting)$/, 'drawing its bow'],
    ['hit', /^(it |that |who |which )?(has |have )?hit (you|me)$/, 'hit you'],
    ['room', /^room( (beside the way|to pass|beside it|there))?$/, 'room beside the way'],
    ['moving', /^(on (the|your|my) way|moving|walking|travell?ing|going somewhere)$/, 'on the way'],
];
const STAYING = /^(staying( here)?|standing( still)?|working( here)?)$/;
const UNSEEN = /^((an? )?unseen( attacker| enemy)?|(an )?attacker (you|i) (do not|don't|did not|didn't|cannot|can't) see|something (you|i) (do not|don't|did not|didn't) see)$/;
const ENEMY = /^((any|all|every|other) )?(other )?(enemy|enemies|monsters?|hostiles?|hostile (mobs?|creatures?)|mobs?|creatures?)$/;
const REST = /^(otherwise|(any|every)(thing|one) else|all others?|the rest|else|anything|always)$/;
const ARCHER = /^(archers?|shooters?)$/;
const VILLAGERS = ['villager', 'wandering_trader'];

const MEANT = [
    ['ignore', /^(ignore( (it|them))?|leave (it|them) alone|do nothing|nothing|go on|carry on|keep on|let (it|them) be)$/],
    ['kill', /^(kill|fight|attack)( (it|them|all|back))?$/],
    ['away', /^(away|get away|flee|run away|run|escape)$/],
    ['hit', /^(hit|hit (it |them )?once|hit in passing)( and (run|go|walk) on)?$/],
    ['round', /^(round|around|(go|walk|run) (a)?round( (it|them))?)$/],
];

/** The choice that some words mean, by its name, or undefined. */
export const choiceOf = (words) => MEANT.find(([, pattern]) => pattern.test(words))?.[0];

/** The game's names a word can mean, the likeliest first. */
function singulars(word) {
    const name = word.trim().replace(/[\s-]+/g, '_');
    return [name, name.replace(/s$/, ''), name.replace(/es$/, ''), name.replace(/ies$/, 'y'), name.replace(/ves$/, 'f'), name.replace(/men$/, 'man')];
}

/** Splits at a separator, but not inside quotes or brackets. */
function split(text, separator) {
    const kept = [];
    const bare = text.replace(/"[^"]*"|\([^)]*\)/g, part => `\uE000${kept.push(part) - 1}\uE001`);
    return bare.split(separator).map(part => part.replace(/\uE000(\d+)\uE001/g, (_, i) => kept[i]).trim()).filter(Boolean);
}

class Unreadable extends Error {}

const LONGEST = 30; // words of one condition
const judged = new Map(); // words: whether they are a condition, while one text is read

function readWho(clause, row, isKind) {
    const own = clause.match(/^(player|named|entity|a creature named) "?(.+?)"?$/i);
    const text = clause.toLowerCase();
    if (own) {
        const [, what, name] = own;
        if (/entity/i.test(what)) {
            if (!/^\d+$/.test(name)) throw new Unreadable(`"${clause}" needs the id of an entity`);
            row.who.push({ id: Number(name) });
        } else {
            row.who.push(/player/i.test(what) ? { player: name } : { named: name });
        }
        return true;
    }
    if (/^(your |my |a |the )?(pets?|tame (animals?|creatures?))$/.test(text)) return row.who.push({ pet: true }) > 0;
    if (/^(an? |any |all )?players?$/.test(text)) throw new Unreadable('players are named one by one, as in player Steve');
    if (UNSEEN.test(text)) return row.who.push({ unseen: true }) > 0;
    if (REST.test(text)) return row.who.push({ enemy: true }) > 0;
    const match = text.match(new RegExp(`^(?:(?:an?|any|all|every|any number of|some)\\s+)?(?:${AMOUNT}\\s+)?(.+)$`));
    const [, before, digits, after, kinds] = match;
    const who = [];
    for (const word of kinds.split(/\s+or\s+|\s*\/\s*/)) {
        const [, age, name] = word.match(/^(?:(baby|grown|adult)\s+)?(.+)$/);
        const baby = age ? { baby: age === 'baby' } : {};
        if (ENEMY.test(name)) who.push({ enemy: true, ...baby });
        else if (ARCHER.test(name)) who.push({ archer: true, ...baby });
        else {
            const type = singulars(name).find(isKind);
            if (!type) return false;
            who.push({ type, ...baby });
        }
    }
    if (digits) {
        if (row.number) throw new Unreadable('there is more than one number of creatures in it');
        const { op = '=', n } = amount(before, digits, after);
        row.number = [{ op, n }];
    }
    row.who.push(...who);
    return true;
}

function readCondition(clause, row, isKind) {
    const text = clause.toLowerCase().replace(/^(it is|they are|you are|it's|there is|is|are) /, '');
    const [, not, plain] = text.match(/^(not |no )?(.*)$/);
    const flag = FLAGS.find(([, pattern]) => pattern.test(plain));
    if (flag) {
        row.is[flag[0]] = !not;
        return;
    }
    if (STAYING.test(plain)) {
        row.is.moving = !!not;
        return;
    }
    const health = text.match(new RegExp(`^(?:your |my )?health (?:is |of )?${AMOUNT}$`)) ?? text.match(new RegExp(`^${AMOUNT} (?:of 20 )?health(?: left)?$`));
    const blocks = text.match(new RegExp(`^${AMOUNT}(?: blocks?)?(?: away| off| of (?:you|me)| from (?:you|me))?$`));
    const found = health ?? blocks;
    if (found) {
        const { op, n } = amount(...found.slice(1, 4));
        if (!op) throw new Unreadable(`"${clause}" needs a word such as "up to" or "at least"`);
        (health ? row.health : row.distance).push({ op, n });
        return;
    }
    if (readWho(clause, row, isKind)) return;
    // "zombies within 8 blocks", without a comma between them
    const words = clause.split(/\s+/);
    if (words.length > LONGEST) throw new Unreadable(`"${words.slice(0, 8).join(' ')} ..." is too long for one condition. Put a comma between them`);
    for (let i = words.length - 1; i > 0; i--) {
        const parts = [words.slice(0, i), words.slice(i)].map(some => some.join(' '));
        const tried = structuredClone(row);
        if (!isConditions(parts[1]) || !readWho(parts[0], tried, isKind)) continue;
        readCondition(parts[1], tried, isKind);
        Object.assign(row, tried);
        return;
    }
    throw new Unreadable(`"${clause}" is no creature of the game and no condition you can use`);
}

/** Whether the words are a condition, and no creature. Each is looked at once: without that the time doubles with every word. */
function isConditions(words) {
    if (!judged.has(words)) judged.set(words, judge(words));
    return judged.get(words);
}

function judge(words) {
    const row = { who: [], is: {}, health: [], distance: [] };
    try {
        readCondition(words, row, () => false);
    } catch (error) {
        if (!(error instanceof Unreadable)) throw error;
        return false;
    }
    return !row.who.length;
}

function readChoices(text, row, offered) {
    const cleaned = text.toLowerCase().replace(/leave (it|them) alone/g, 'ignore').replace(/\bif (that|it) is (impossible|not possible)\b/g, ',').replace(/\b(or else|else|otherwise|then|last(ly)?|first|finally|if not)\b/g, ',');
    for (const part of cleaned.split(/[,;.]|\bor\b/).map(word => word.trim()).filter(Boolean)) {
        const leave = part.match(/^(?:and )?leave:? ?(?:at|below|with)? ?(?:health )?(?:of )?(\d+|never)(?: health)?$/) ?? part.match(/^(never) leave$/);
        if (leave) {
            row.leave = leave[1] === 'never' ? null : Number(leave[1]);
            if (row.leave > 19) throw new Unreadable('the health to leave at is a number from 0 to 19, or never');
            continue;
        }
        const choice = choiceOf(part);
        if (!choice) throw new Unreadable(`"${part}" is nothing you can choose. There is: ${offered.join(', ')}`);
        if (!offered.includes(choice)) throw new Unreadable(`"${choice}" cannot be done yet. There is: ${offered.join(', ')}`);
        if (!row.do.includes(choice)) row.do.push(choice);
    }
    if (!row.do.length) throw new Unreadable(`it does not say what to do: ${offered.join(', ')}`);
    if (row.leave === undefined) throw new Unreadable('it does not say at which health to get away whatever you chose: add "leave at" with a number from 0 to 19, or "leave never"');
    if (!ANYWHERE.includes(row.do.at(-1))) throw new Unreadable(`the last choice has to be one that is possible also while you stand: ${ANYWHERE.join(', ')}`);
}

/** A name in a line: the whole of it and as it is written. Steve is another than .Steve, and not every name has Latin letters. */
export const nameIn = (name) => new RegExp(`(?<![\\p{L}\\p{N}_.-])${name.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu');

// words that ask for an attack, with their forms. NAMED stands for the one it is about, and what is taken out or got rid of has to be that one:
// "take the wood out" is no attack
const NAMED = '\uE002';
const THEM = `(?:(?:the|that|this|my|your|all|both|these|those|other|stupid|annoying|damn|player|guy|pet)\\s+)*(?:${NAMED}|him|her|them)`;
const HARM = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${[
    'attack(?:s|ed|ing|in)?', 'kill(?:s|ed|ing|in)?', 'fight(?:s|ing|in)?', 'fought', 'hit(?:s|ting|tin)?', 'strik(?:e|es|ing)', 'struck', 'punch(?:es|ed|ing)?', 'smack(?:s|ed|ing)?',
    'beat(?:s|ing|en)?', 'slay(?:s|ing)?', 'slain', 'slew', 'murder(?:s|ed|ing)?', 'shoot(?:s|ing)?', 'shot', 'stab(?:s|bed|bing)?', 'hunt(?:s|ed|ing)?', 'destroy(?:s|ed|ing)?',
    `(?:get|gets|getting|got) rid of ${THEM}`, `(?:take|takes|taking|took) ${THEM} (?:down|out)(?! (?:of|from|to|into)(?![\\p{L}]))`, `(?:take|takes|taking|took) (?:down|out) ${THEM}`,
    `finish(?:es|ed|ing)? (?:${THEM} off|off ${THEM})`, '1\\s?vs?\\s?1', 'pvp', 'duel(?:s|l?ed|l?ing)?', 'spar(?:s|red|ring)?',
    '(?<!(?:the|an?|my|your|his|her|this|that|one|to)\\s)box(?:es|ed|ing)?', // and not the box that is brought to somebody
    // the languages in which a no is known too
    'aanval\\p{L}*', 'doden', 'dood(?= )', 'sla(?:an)?', 'vecht(?:en)?', 'schiet(?:en)?', // Dutch
    'angreif\\p{L}*', 'greif\\p{L}*', 'töte\\p{L}*', 'schlag\\p{L}*', 'bekämpf\\p{L}*', 'kämpf\\p{L}*', 'schieß\\p{L}*', // German
    'attaqu\\p{L}*', 'tue[rz]?', 'frapp\\p{L}*', 'combat(?:s|tre|tez)?', // French
    'атак\\p{L}*', 'напад\\p{L}*', 'уби(?:ть|вай\\p{L}*)', 'убей\\p{L}*', 'удар\\p{L}*', 'бей', 'бить', // Russian
].join('|')})(?![\\p{L}\\p{N}_])`, 'iu');

/** Whether a line names this one and asks for an attack. A name such as Hunt says nothing of that by itself. */
export function asksToHarm(line, name) {
    const named = new RegExp(nameIn(name), 'giu');
    return named.test(line) && HARM.test(line.replace(named, NAMED).replace(/\s+/g, ' '));
}

/** Whether an order hurts those it is about. Only that needs the owner's word. */
export const harms = ({ do: choices }) => choices.includes('kill') || choices.includes('hit');

/** For whom the owner's own word is needed, as the words the owner must have written, in one of its forms. */
export const needsOwner = (who) => who.player !== undefined ? [who.player] : who.named !== undefined ? [who.named] : who.pet ? ['pet', 'pets'] : VILLAGERS.includes(who.type) ? [who.type.replace('_', ' '), `${who.type.replace('_', ' ')}s`] : null;

function readRow(line, { offered, isKind, ownerSaid }) {
    const [left, ...rest] = split(line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ''), /:/);
    if (!left || !rest.length) throw new Unreadable('it has no colon between who and when, and what to do');
    const row = { who: [], is: {}, health: [], distance: [], do: [], leave: undefined, why: '' };
    let right = rest.join(': ');
    const why = right.match(/\s*(?:"([^"]*)"|\(([^)]*)\)|\bbecause\b(.*))\s*\.?\s*$/i);
    if (why) {
        row.why = (why[1] ?? why[2] ?? why[3]).trim();
        right = right.slice(0, why.index);
    }
    const clauses = split(left.replace(/^(if|when|while) /i, ''), /,|;|\s+(?:and|with|while|when|if|who (?:is|are)|that (?:is|are))\s+/i);
    for (const clause of clauses) readCondition(clause, row, isKind);
    if (!row.who.length) row.who.push({ enemy: true });
    if (row.who.some(({ unseen }) => unseen) && row.who.length > 1) throw new Unreadable('an attacker you do not see needs a line of its own');
    readChoices(right, row, offered);
    for (const who of harms(row) ? row.who : []) {
        const words = needsOwner(who);
        const whom = who.player ?? who.named ?? `the ${words?.[0]}`;
        if (words && !words.some(ownerSaid)) throw new Unreadable(`the owner has not asked in the game to attack ${whom}, or has said no since, or that was for a job that is over. To attack a player, pet, villager or named creature needs the owner's own word, for each job anew. Ask the owner, who can write "attack ${whom}". Until then write your orders without that`);
    }
    return row;
}

/**
 * Reads orders.
 * @param {string} text - one to a line. "none", or nothing, for none at all.
 * @param {Object} options
 * @param {string[]} [options.offered] - the choices there are.
 * @param {function(string): boolean} options.isKind - whether the game has a creature of this name.
 * @param {function(string): boolean} [options.ownerSaid] - whether the owner asked for an attack on the one with this name.
 * @returns {{rows: Object[], problems: string[]}} with a problem in any line none of them is to be taken.
 */
export function parseOrders(text, { offered = ANYWHERE, isKind, ownerSaid = () => false }) {
    judged.clear();
    const rows = [], problems = [];
    const lines = split(String(text ?? '').replace(/```\w*/g, ''), /[\n;]/);
    if (lines.length === 1 && /^(none|no orders)\.?$/i.test(lines[0])) return { rows, problems };
    for (const line of lines) {
        try {
            rows.push(readRow(line, { offered, isKind, ownerSaid }));
        } catch (error) {
            if (!(error instanceof Unreadable)) throw error;
            problems.push(`"${line}": ${error.message}.`);
        }
    }
    return { rows, problems };
}

const whoText = (who) => who.player !== undefined ? `player ${who.player}` : who.named !== undefined ? `named "${who.named}"` : who.id !== undefined ? `entity ${who.id}` : who.pet ? 'pet' : who.unseen ? 'unseen attacker'
    : `${who.baby === undefined ? '' : who.baby ? 'baby ' : 'grown '}${who.enemy ? 'enemy' : who.archer ? 'archer' : who.type}`;

/** An order as it was understood, in words that read as the same order again. */
export function orderText(row) {
    const is = ([name, , words]) => row.is[name] === undefined ? [] : name === 'moving' && !row.is.moving ? ['staying here'] : [`${row.is[name] ? '' : name === 'room' ? 'no ' : 'not '}${words}`];
    const when = [
        `${row.number ? `${SHOWN[row.number[0].op](row.number[0].n)} ` : ''}${row.who.map(whoText).join(' or ')}`,
        ...row.distance.map(({ op, n }) => `${SHOWN[op](n)} blocks away`),
        ...row.health.map(({ op, n }) => `health ${SHOWN[op](n)}`),
        ...FLAGS.flatMap(is),
    ];
    return `${when.join(', ')}: ${row.do.join(', else ')}, leave ${row.leave === null ? 'never' : `at ${row.leave}`}${row.why ? ` (${row.why})` : ''}`;
}

// ---- for the model ----

/** In another order each time, so that no choice stands first by custom. */
export function shuffled(list, random = Math.random) {
    const all = [...list];
    for (let i = all.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [all[i], all[j]] = [all[j], all[i]];
    }
    return all;
}

const FACTS = [
    'Without armour a blow of a zombie costs 3 health and comes about once a second. An arrow costs 3 to 5, one every 3 seconds, from up to 15 blocks.',
    'In blocks a second: zombie 2.3, creeper and skeleton 2.7, spider 3.9, baby zombie 5.1. You walk 4.3 and sprint 5.6.',
    'To kill one zombie takes about 22 blows with bare hands (10 seconds or more), 5 with a stone sword (about 3), 4 with an iron sword (about 2). It gives 5 experience and 0 to 2 rotten flesh, and then it no longer follows you.',
    'One that chases you and is left behind is there about 2 seconds after you stop 10 blocks further on, and about 5 after 20 blocks.',
    'A creeper lights within 3 blocks and blows up 1.5 seconds later: about 24 health at 2 blocks, 5 at 5 blocks, none from 6 on.',
    'Getting 3 health back takes about 12 seconds and food.',
    'In a simulator three zombies killed a bare-handed player in 6 of 40 fights when it backed off at 6 health, and in 0 of 40 at 10.',
];

/** How orders are written and what they do, for a model. It says what there is, and not what to choose. */
export function ordersHelp(offered = ANYWHERE, random = Math.random) {
    return `One order to a line, in this form:
<who and when>: <choice>, else <choice when that is impossible>, leave at <health> (<why, in your own words, if you like>)
WHO: a kind of creature by its name in the game, "enemy" for whatever attacks you or would, "archer", "baby zombie", or "unseen attacker" for one that hits you and that you did not see. A number can stand before it: "one", "2 or more", "up to 3". Several kinds: "zombie or husk".
WHEN, separated by commas, as many as you need: "within 6 blocks", "more than 10 blocks away", "health up to 8", "health above 12", "coming nearer", "hissing", "burning", "drawing its bow", "hit you", "room beside the way", "on the way" (you are going somewhere), "staying here" (you work or stand in one place). "not" or "no" before one turns it round.
CHOICES, in no order of worth:
${shuffled(offered, random).map(name => `- ${name}: ${CHOICES[name]}`).join('\n')}
leave at: with this health of 20 or less, and one of them within 16 blocks, you get away and your job ends, whatever you chose. 0 to 19, or "leave never". Every line needs it: there is no number in the code.
Creatures count from 24 blocks, and only those you see or saw in the last 3 seconds. Each goes by the first line that fits it. When several lines want something done at once, the upper one goes first. What fits no line is ignored, also when it hits you, and you are told.
The orders hold until you write others, in all your jobs and between them. While you do a task that is a fight or an escape itself, they rest. They never take the controls from the owner.
By yourself, without an order, you only get out of lava, fire and water without air, and away from a creeper that hisses within 7 blocks. A line with "hissing" that fits it goes before that.
Players, pets, villagers and creatures with a name are left out of all this, unless a line names them: "player Steve", "pet", "villager", "named Bob". To kill or hit them only the owner can decide, in their own words, such as "attack Steve". Such an order is for one job and ends with it, or when the owner stops you. When in doubt, ask the owner.
FACTS, for normal difficulty, calculated from the game unless it says otherwise:
${FACTS.map(fact => `- ${fact}`).join('\n')}`;
}
