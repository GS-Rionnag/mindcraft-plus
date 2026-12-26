// Name tags. First whether the mod tells of those that the game draws, and of no other: each is looked for in a picture by its colour. Then
// following a friend whose tag shows through walls, in the scenes of the simulator (tests/unit/helpers/tag_scenes.js).
//
//   TAGS_SCENES=all          every scene, or some of their names with commas between. "none" for only the rules
//   TAGS_TIMES=10            each so many times
//   TAGS_RULES=10            the rules so many times. 0 leaves them out
//   TAGS_BEFORE=1            each also with the tags kept from the bot, as it was before it knew of them
//   TAGS_FILM=folder         writes there where both were, <scene>-<tags>-<time>.txt, and of the first time what the bot saw, ten pictures for each
//                            second. Drawing would slow the game, so for these both are put where they were once more afterwards

import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { createCanvas, loadImage } from 'canvas';
import { check, section, sleep, until } from '../lib/checks.js';
import { FRIEND, friendJoins } from '../lib/friend.js';
import { driver, focus, server, status, tap } from '../lib/game.js';
import { connectApp } from '../lib/outside.js';
import { relay } from '../lib/relay.js';
import { doing } from '../lib/wall.js';
import { SCENES, route } from '../../unit/helpers/tag_scenes.js';

export const about = 'The bot follows a friend it cannot see, by the name over their head, which shows through walls';
const DOES = {
    'behind a wall and on': 'The friend walks behind a wall and on',
    'into a house': 'The friend walks into a house and behind a wall in it',
    'round two corners': 'The friend walks round two corners',
    'down a hill': 'The friend walks down a hill',
    'sneaks behind the wall': 'The friend sneaks behind a wall, where no name shows',
    'goes further than 64': 'The friend runs far away, until no name shows',
    'in a cave below': 'The friend walks through a cave below',
};

const times = Number(process.env.TAGS_TIMES ?? 1);
const rounds = Number(process.env.TAGS_RULES ?? 1);
const asked = process.env.TAGS_SCENES ?? 'behind a wall and on,sneaks behind the wall';
const scenes = asked === 'none' ? [] : asked === 'all' ? Object.keys(SCENES) : asked.split(',');
const film = process.env.TAGS_FILM;
const ME = `@a[name=!${FRIEND}]`;
const F1 = 290;

let friend = null;
let app = null;

/** What the mod told since a message: {tags, entities}, by the id of whose they are. */
function told(from) {
    const all = { tags: new Map(), entities: new Map() };
    for (const { message } of relay.from_mod.slice(from)) {
        if (message.event !== 'seen') continue;
        for (const tag of message.tags ?? []) all.tags.set(tag.id, tag);
        for (const entity of message.entities ?? []) all.entities.set(entity.id, entity);
    }
    return all;
}

// ---- the rules ----

const NAME = 'CustomName:{text:"Tag",color:"#ff00ff"},CustomNameVisible:1b';
const STAND = `NoGravity:1b,${NAME}`;
const WALL = 'fill -6 -60 5 6 -50 5 stone';
const DARK = 'fill -8 -60 70 12 -46 70 black_concrete'; // letters of one or two dots are lost before the sky
const stand = (x, y, z, nbt = STAND) => `summon armor_stand ${x} ${y} ${z} {${nbt}}`;
const villager = (x, name = NAME.replace('1b', '0b')) => `summon villager ${x} -60 3 {NoAI:1b,Silent:1b,${name}}`;
const sign = (z, nbt = '') => `summon text_display 0.5 -58.5 ${z} {text:{text:"Tag",color:"#ff00ff"},billboard:"center"${nbt}}`;
const put = (z, ...more) => [`tp ${FRIEND} 0.5 -60 ${z}`, ...more];
const far = (z) => [`tp ${FRIEND} 4.5 -60 ${z}`, DARK]; // not on the crosshair, which would cover the tag
const SNEAKS = { sneak: true };

const SECRET = { secret: true };

/** Each: whether a tag shows, what is there, and more: {sneak, hidden_gui, text: what it says, secret: nothing at all may leave the mod about the friend}. */
const RULES = {
    'a creature whose name always shows': [true, [stand(0.5, -60, 8.5)]],
    'behind a wall': [true, [stand(0.5, -60, 8.5), WALL]],
    'one whose name does not': [false, [villager(3.5)]],
    'one whose name does not, with the crosshair on them': [true, [villager(0.5)]],
    'beside the screen': [false, [stand(12.5, -60, 2.5)]],
    'a player': [true, put(8.5)],
    'a player behind a wall': [true, put(8.5, WALL)],
    'a player who sneaks': [true, put(8.5), SNEAKS],
    'a player who sneaks behind a wall': [false, put(8.5, WALL), { ...SNEAKS, ...SECRET }],
    'a player behind our back': [false, put(-7.5), SECRET],
    'a creature behind our back': [false, [stand(0.5, -60, -7.5)]],
    'a player 62 blocks away': [true, far(62.5)],
    'a player 67 blocks away': [false, far(67.5)],
    'a player who sneaks 30 blocks away': [true, far(30.5), SNEAKS],
    'a player who sneaks 35 blocks away': [false, far(35.5), SNEAKS],
    'an invisible player': [false, put(8.5, `effect give ${FRIEND} invisibility infinite 0 true`), SECRET],
    'an invisible player behind a wall': [false, put(8.5, `effect give ${FRIEND} invisibility infinite 0 true`, WALL), SECRET],
    'a team that shows no names': [false, put(8.5, 'team modify tags nametagVisibility never')],
    'a team that shows no names, behind a wall': [false, put(8.5, 'team modify tags nametagVisibility never', WALL), SECRET],
    'a team that hides them from other teams, for one in none': [true, put(8.5, 'team modify tags nametagVisibility hideForOtherTeams')],
    'a team that hides them from other teams, for one in such': [false, put(8.5, 'team modify tags nametagVisibility hideForOtherTeams', `team join others ${ME}`)],
    'a creature, after F1': [false, [villager(1.5, NAME)], { hidden_gui: true }],
    'an armour stand, after F1': [true, [stand(0.5, -60, 8.5)], { hidden_gui: true }],
    'a player in a team, after F1': [true, put(8.5), { hidden_gui: true }], // the game asks the team first, and then no more. Of armour stands it asks neither
    'a name in the air, over a stand that is not seen': [true, [stand(0.5, -60, 8.5, `Invisible:1b,Marker:1b,${STAND}`)]],
    'a name in scrambled letters': [true, [stand(0.5, -60, 8.5, STAND.replace('text:"Tag"', 'text:"Tag 1",obfuscated:true'))], { text: '??? ?' }],
    'a sign with scrambled letters in it': [true, [sign(6.5).replace('text:{text:"Tag",', 'text:{text:"Tag",extra:[{text:"Bob",obfuscated:true}],')], { text: 'Tag???' }],
    'an empty item display with a name': [false, [`summon item_display 0.5 -58.5 6.5 {${NAME}}`]],
    'an empty block display with a name': [false, [`summon block_display 0.5 -58.5 6.5 {${NAME}}`]],
    'an item display with a name': [true, [`summon item_display 0.5 -58.5 6.5 {item:{id:"minecraft:stick"},${NAME}}`]],
    'a sign in the air': [true, [sign(6.5)]],
    'a sign behind a wall': [false, [sign(8.5), WALL]],
    'a sign behind a wall that shows through': [true, [sign(8.5, ',see_through:1b'), WALL]],
    'a sign that is turned to us': [true, [sign(6.5, ',Rotation:[180f,0f]').replace('center', 'fixed')]],
    'a sign seen from its back': [false, [sign(6.5, ',Rotation:[0f,0f]').replace('center', 'fixed')]],
    'a sign for those who are close, from afar': [false, [sign(20.5, ',view_range:0.1f')]],
    'a sign for those far away': [true, [sign(80.5, ',view_range:2f,transformation:{translation:[0f,0f,0f],left_rotation:[0f,0f,0f,1f],right_rotation:[0f,0f,0f,1f],scale:[8f,8f,8f]}')]],
    'a sign as faint as glass': [false, [sign(6.5, ',text_opacity:10b')]],
};

/** A picture that was begun after this was called. */
function newPicture(width) {
    let first = null;
    return until('a new picture', async () => {
        const now = await driver('view', { width, fps: 30 });
        if (now.wait) return false;
        first ??= now.n;
        return now.n >= first + 2 && now;
    }, 20);
}

/** Whether the picture shows letters in the colour of the tags. Only the bar at the bottom has it too, where other players are dots. */
async function drawnTag() {
    const picture = await newPicture(1920);
    const image = await loadImage(Buffer.from(picture.jpeg, 'base64'));
    const canvas = createCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, Math.floor(image.height * 0.85));
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (Math.min(data[i], data[i + 2]) - data[i + 1] > 35) count++;
    return { count: count < 4 ? 0 : count, jpeg: picture.jpeg };
}

/**
 * The dead stand for a second more, so they are put behind our back first. At noon, since at dusk the sky is as pink as the tags, and they are too dim to be counted.
 */
async function setRule([, commands, { sneak = false } = {}]) {
    for (const line of ['time set noon', `tp ${ME} 0.5 -60 0.5 0 0`, `tp ${FRIEND} 30.5 -60 -20.5`, 'tp @e[type=!player] 0.5 -60 -30', 'kill @e[type=!player]', 'fill -6 -60 5 6 -50 5 air', DARK.replace('black_concrete', 'air'),
        `effect clear ${FRIEND}`, `team leave ${ME}`, 'team modify tags nametagVisibility always', ...commands]) await server(line);
    friend.bot.setControlState('sneak', sneak);
    await sleep(700); // until all of it has reached the game
}

async function rules() {
    section('name tags: those the game draws, and no other');
    doing('Names are put up one after the other, to see whether the bot reads exactly those that show');
    await server('team add tags');
    await server('team add others');
    await server('team modify tags color light_purple');
    await server(`team join tags ${FRIEND}`);
    const said = {};
    const wrong = { undrawn: [], drawn: [], picture: [], secret: [] };
    const own_id = friend.bot.entity.id;
    // once while the game draws nothing, and once while it does: in a test game without a window these are not the same
    for (const way of Array(rounds).fill(['undrawn', 'drawn']).flat()) {
        for (const [name, rule] of Object.entries(RULES)) {
            const [shows, , { hidden_gui = false, secret = false, text: says } = {}] = rule;
            await setRule(rule);
            if (hidden_gui) await tap(F1);
            await sleep(200);
            let picture = way === 'drawn' ? await drawnTag() : null;
            // a busy game draws a wall that is gone for a while longer. What is there stands still, so what is really wrong stays wrong
            for (let i = 0; picture && picture.count > 0 !== shows && i < 3; i++) {
                await sleep(1000);
                picture = await drawnTag();
            }
            const from = relay.from_mod.length;
            await sleep(400);
            const { tags, entities } = told(from);
            if (hidden_gui) await tap(F1);
            const names_them = relay.from_mod.slice(from).some(({ text }) => text.includes(FRIEND));
            if (secret && (names_them || tags.has(own_id) || entities.has(own_id))) wrong.secret.push(`${name}, ${way}`);
            said[name] = [...tags.values()].map(tag => tag.text).join();
            if (tags.size !== (shows ? 1 : 0) || says && said[name] !== says) wrong[way].push(`${name}: told of "${said[name]}" ${JSON.stringify([...tags.values()])} ${JSON.stringify([...entities.values()])}`);
            if (!picture) continue;
            if (picture.count > 0 !== shows) wrong.picture.push(`${name}: ${picture.count} coloured dots`);
            if (picture.count > 0 !== tags.size > 0 && film) writeFileSync(path.join(film, `${name}.jpg`), Buffer.from(picture.jpeg, 'base64'));
        }
    }
    friend.bot.setControlState('sneak', false);
    const count = Object.keys(RULES).length;
    check(`the pictures of the game show the tags that these ${count} should, and no other`, !wrong.picture.length, wrong.picture.join('; '));
    check('the mod tells of the same while they are drawn', !wrong.drawn.length, wrong.drawn.join('; '));
    check('and while nothing is drawn', !wrong.undrawn.length, wrong.undrawn.join('; '));
    check('nothing at all leaves the mod of a friend who is not seen and shows no name', !wrong.secret.length, wrong.secret.join('; '));
    console.log(`      each ${rounds} times`);
}

/** What leaves the mod of somebody who is only a tag, and what the bot makes of it. */
async function words() {
    await setRule(RULES['a player behind a wall']);
    const from = relay.from_mod.length;
    await sleep(400);
    const { tags, entities } = told(from);
    const tag = [...tags.values()][0] ?? {};
    check('of a player behind a wall only the tag leaves the mod', tag.player === FRIEND && tag.seen === false && tag.behind === true && !entities.has(tag.id)
        && Object.keys(tag).sort().join() === 'behind,id,player,seen,text,x,y,z', JSON.stringify(tag));
    const off = Math.hypot(tag.x - 0.5, tag.z - 0.5) / 8;
    check('with the direction exact and the distance rounded', Math.abs(tag.x - 0.5) < 0.05 && Math.abs(off - 1) < 0.06, `${tag.x} ${tag.z}`);
    const { text } = await app.call('view');
    check('and the bot is told in words', /behind a wall/.test(text) && text.includes(FRIEND), text.slice(0, 600));
}

/** A tag in a closed cave shows only once the game has drawn that part of the world. */
async function cave() {
    // where the player has not been, so that nothing of it was drawn
    const [x, z] = [1000, 1000];
    await server(`forceload add ${x - 40} ${z - 40} ${x + 40} ${z + 40}`);
    await sleep(1500);
    for (const [from, to] of [[-60, -54], [-53, -47], [-46, -40]]) await server(`fill ${x - 33} ${from} ${z - 33} ${x + 33} ${to} ${z + 33} stone`);
    await server(`fill ${x - 3} -60 ${z + 5} ${x + 3} -57 ${z + 11} air`);
    await server(`summon armor_stand ${x} -60 ${z + 8} {${STAND}}`);
    await server(`tp ${ME} ${x} -39 ${z - 2} 0 40`);
    const shows = async () => {
        await sleep(2500);
        const from = relay.from_mod.length;
        await sleep(400);
        return told(from).tags.size;
    };
    const closed = await shows();
    const closed_picture = (await drawnTag()).count;
    await server(`fill ${x - 3} -56 ${z + 5} ${x + 3} -39 ${z + 11} air`);
    const open = await shows();
    const picture = await drawnTag();
    const open_picture = picture.count;
    if (film) writeFileSync(path.join(film, 'cave.jpg'), Buffer.from(picture.jpeg, 'base64'));
    check('a tag in a closed cave below does not show, and does once one looks into it', !closed && !closed_picture && open === 1 && open_picture > 0,
        `told of ${closed} and ${open}, ${closed_picture} and ${open_picture} coloured dots`);
    await server('kill @e[type=!player]');
    await server(`forceload remove ${x - 40} ${z - 40} ${x + 40} ${z + 40}`);
}

// ---- following ----

const [X, Y, Z] = [500, -112, 500]; // from the places of the simulator to those here
const NEAR = 6;
const STILL = 0.02; // blocks in a tick
const LONGEST = 15000; // ms after the friend stands

/** Makes the hill that all scenes stand on or are dug into, while nobody is near, so that the game has drawn nothing of it yet. */
async function buildScene({ build }) {
    friend.bot.clearControlStates();
    await app.call('stop');
    await server(`tp ${ME} 0.5 -60 0.5 0 0`);
    const lines = [];
    for (let x = -96; x < 48; x += 24) {
        lines.push(`fill ${X + x} -60 ${Z - 16} ${X + x + 23} -50 ${Z + 63} stone`, `fill ${X + x} -49 ${Z - 16} ${X + x + 23} -49 ${Z + 63} grass_block`,
            `fill ${X + x} -48 ${Z - 16} ${X + x + 23} -40 ${Z + 63} air`);
    }
    build({ fill: (x1, y1, z1, x2, y2, z2, block) => lines.push(`fill ${X + x1} ${Y + y1} ${Z + z1} ${X + x2} ${Y + y2} ${Z + z2} ${block}`) });
    for (const line of lines) await server(line);
    await sleep(500);
    await server(`tp ${FRIEND} ${X + 0.5} ${Y + 64} ${Z + 4.5}`);
    await server(`tp ${ME} ${X + 0.5} ${Y + 64} ${Z + 0.5} 0 0`);
    await until('the friend to stand at its place', () => Math.hypot(friend.position().x - X - 0.5, friend.position().z - Z - 4.5) < 0.3, 10);
    await friend.bot.waitForChunksToLoad();
    await sleep(3000); // the bot looks at the place
}

/** Has the friend walk as in the simulator. Says when they have arrived. */
function walks(points) {
    const { bot } = friend;
    const drive = route(points);
    const like_there = { pos: null, yaw: 0, keys: [], arrived: false };
    const step = () => {
        const { x, y, z } = friend.position();
        like_there.pos = { x: x - X, y: y - Y, z: z - Z };
        drive(like_there);
        bot.look(Math.PI - like_there.yaw * Math.PI / 180, 0, true).catch(() => {});
        for (const key of ['forward', 'sprint', 'sneak']) bot.setControlState(key, like_there.keys.includes(key));
        if (like_there.arrived) bot.off('physicsTick', step);
    };
    bot.on('physicsTick', step);
    return { over: () => like_there.arrived, stop: () => bot.off('physicsTick', step) };
}

async function drawAgain(folder, way) {
    mkdirSync(folder, { recursive: true });
    await focus();
    const place = ({ x, y, z }, yaw, pitch) => [x, y, z, yaw, pitch].map(n => n.toFixed(3)).join(' ');
    for (let ms = 0, n = 0; ms <= way.at(-1).ms; ms += 100) {
        const { me, them, yaw } = way.findLast(at => at.ms <= ms) ?? way[0];
        await server(`tp ${FRIEND} ${place(them, yaw, 0)}`);
        await server(`tp ${ME} ${place(me, me.yaw, me.pitch)}`);
        await sleep(200); // the game moves others there in three ticks
        const { jpeg } = await newPicture(854);
        writeFileSync(path.join(folder, `${String(n++).padStart(4, '0')}.jpg`), Buffer.from(jpeg, 'base64'));
    }
}

/** Follows the friend through a scene: {behind: seconds after they stood until it was with them and saw them, or null, stops, turned, ended}. */
async function followed(name, tags, i) {
    const scene = SCENES[name];
    relay.tags = tags;
    await buildScene(scene);
    await focus();
    await app.call('resume', { restart_task: false });
    const started = app.call('follow', { target: { player: FRIEND } });
    let ended = null;
    started.then(({ text }) => { if (!text.includes('STILL RUNNING')) ended = text; }, error => { ended = error.message; });
    await until('the bot to follow', async () => ended !== null || (await status()).bot, 15);
    await driver('focus_event', { focused: false });
    await driver('motion'); // forgets what was before
    const walk = walks(scene.points(times < 2 ? 0 : i / (times - 1) - 0.5));
    const entity = Object.values(friend.bot.players).find(({ username }) => username === FRIEND).entity.id;
    let stops = 0, still = 0, stood = null, behind = null, was = null, seen_from = relay.from_mod.length, seen_at = 0, tag_at = 0;
    const way = [];
    const began = Date.now();
    while (ended === null) {
        const me = await status();
        const now = Date.now(), them = friend.position();
        const gap = Math.hypot(me.x - them.x, me.y - them.y, me.z - them.z);
        const new_there = told(seen_from);
        if (new_there.entities.has(entity)) seen_at = now;
        if (new_there.tags.has(entity)) tag_at = now;
        way.push({ ms: now - began, me, them, tag: now - tag_at < 300, yaw: 180 - friend.bot.entity.yaw * 180 / Math.PI });
        seen_from = relay.from_mod.length;
        // without a step for 0.3 s, as in the simulator
        if (!was || Math.hypot(me.x - was.x, me.z - was.z) > STILL || gap <= NEAR) {
            was = me;
            still = now;
        } else if (still && now - still > 300) {
            stops++;
            still = 0;
        }
        if (walk.over()) stood ??= now;
        if (stood && behind === null && gap < NEAR && now - seen_at < 300) behind = (now - stood) / 1000;
        if (stood && now - stood > (behind === null ? LONGEST : behind * 1000 + 2000)) break;
        if (now - began > 90000) break;
        await sleep(40);
    }
    walk.stop();
    friend.bot.clearControlStates();
    const early = ended;
    const { samples: motion } = await driver('motion');
    let turned = 0;
    for (let j = 3; j < motion.length; j += 3) if (!(motion[j + 2] & 2)) turned += Math.abs(((motion[j] - motion[j - 3] + 180) % 360 + 360) % 360 - 180);
    await app.call('stop');
    relay.tags = true;
    if (film) {
        const file = path.join(film, `${name.replaceAll(' ', '-')}-${tags ? 'now' : 'before'}-${i + 1}`);
        const round = (n) => Math.round(n * 100) / 100;
        writeFileSync(`${file}.txt`, way.map(({ ms, me, them, tag }) => [ms, me.x - X, me.y - Y, me.z - Z, me.yaw, me.pitch, them.x - X, them.y - Y, them.z - Z].map(round).join(' ') + (tag ? ' tag' : '')).join('\n'));
        if (i === 0) await drawAgain(file, way);
    }
    return { behind, stops, turned: Math.round(turned), ended: early };
}

const mean = (list) => list.length ? (list.reduce((a, b) => a + b, 0) / list.length).toFixed(1) : '-';

async function following() {
    section('name tags: following somebody behind something');
    await server(`forceload add ${X - 96} ${Z - 16} ${X + 47} ${Z + 63}`);
    await sleep(2000);
    for (const name of scenes) {
        for (const tags of process.env.TAGS_BEFORE === '1' ? [false, true] : [true]) {
            const runs = [];
            for (let i = 0; i < times; i++) {
                doing(`${DOES[name]}${tags ? '' : '. The bot may not use the name this time, to compare'}`);
                const run = await followed(name, tags, i);
                runs.push(run);
                console.log(`      ${name}, ${tags ? 'tag' : 'no tag'}, time ${i + 1}: ${run.behind === null ? 'not with them' : `with them after ${run.behind.toFixed(1)} s`}, ` +
                    `${run.stops} stops, ${run.turned} degrees${run.ended ? `, ended: ${run.ended.replaceAll('\n', ' ').slice(0, 300)}` : ''}`);
            }
            const there = runs.filter(run => run.behind !== null);
            const numbers = `with them ${there.length} of ${times}, after ${mean(there.map(run => run.behind))} s, ${mean(runs.map(run => run.stops))} stops, ` +
                `${mean(runs.map(run => run.turned))} degrees, ended early ${runs.filter(run => run.ended).length}`;
            if (tags) check(`${name}: ${numbers}`, there.length === times, numbers);
            else console.log(`      ${name}, without tags: ${numbers}`);
        }
    }
    await server(`tp ${ME} 0.5 -60 0.5 0 0`);
    await server(`tp ${FRIEND} 3.5 -60 0.5`);
    await sleep(1000);
    await server(`forceload remove ${X - 96} ${Z - 16} ${X + 47} ${Z + 63}`);
}

export async function run() {
    app = await connectApp();
    friend = await friendJoins();
    if (film) mkdirSync(film, { recursive: true });
    try {
        await server('gamerule send_command_feedback false'); // it would cover the picture
        await server('gamemode creative @a'); // nothing hurts, and nobody flies: only a key pressed twice does that
        if (rounds) {
            await rules();
            await words();
            await cave();
        }
        await server('gamemode survival @a');
        if (scenes.length) await following();
    } finally {
        relay.tags = true;
        friend.leave();
    }
    await focus();
}
