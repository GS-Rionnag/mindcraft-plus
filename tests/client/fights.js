// Fights in a real client in survival on normal difficulty, with the skills but no agent, and tells for each case how often it won and died.
//
// Usage: node tests/client/fights.js [--times 5] [--trace] [--plain] [case ...]   --plain: without jumps for critical hits
//        node tests/client/fights.js --list
//
// A case is a scene, or a creature with when and with what, such as zombie:night:sword. Whether the player died and the creature fell is
// the server's word, not the bot's. The exit code is 1 when the player died in a case, or a case did not go as it should.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { ClientBody } from '../../src/body/client_body.js';
import { ClientLink } from '../../src/body/client_link.js';
import { Meetings } from '../../src/body/meetings.js';
import { ClientModes, Reflexes } from '../../src/body/reflexes.js';
import { HABITS } from '../../src/body/skills/fight.js';
import { TASKS } from '../../src/body/skills/index.js';
import { useVersion } from '../../src/utils/mcdata.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { killAll, seconds, sleep, until } from './lib/checks.js';
import { KEY, driver, endGame, newWorld, press, release, removeWorld, server, startGame, status, type } from './lib/game.js';
import { gaze } from './lib/gaze.js';
import { nod } from './lib/nod.js';
import { RELAY_PORT, game, removeTemp, token } from './lib/places.js';
import { about, checked, part, watchRunner } from './lib/wall.js';

const args = process.argv.slice(2);
const tracing = args.includes('--trace') && args.splice(args.indexOf('--trace'), 1).length > 0;
if (args.includes('--plain')) HABITS.criticals = args.splice(args.indexOf('--plain'), 1).length === 0;
const times = args.includes('--times') ? Number(args.splice(args.indexOf('--times'), 2)[1]) : 1;

const link = new ClientLink({ port: RELAY_PORT, token });
useVersion('26.1'); // the names of all blocks, which ClientAgent gives the skills in play
const body = new ClientBody(link);
/** A task that does nothing, for so many seconds. */
async function stay(ctx, { seconds: time }) {
    for (let i = 0; i < time * 20; i++) await ctx.nextState();
}
const modes = new ClientModes();
const reflexes = new Reflexes(body, modes);
const runner = new TaskRunner(body, { ...TASKS, stay: { run: stay } }, reflexes);
const told = []; // what reflexes did between tasks
runner.on('reflex', text => told.push(text));
watchRunner(runner);
// creatures by standing orders. They count for this driver only, so the other cases go without
const BRAIN = { name: 'fights' };
const shown = []; // what the owner is shown
let shown_by_then = []; // when the walk ended
const meetings = new Meetings(runner, { isKind: kind => /^(zombie|spider|skeleton|creeper)$/.test(kind), show: line => { shown.push(line); body.say(line).catch(() => {}); } });
function order(text) {
    const { ok, text: answer } = meetings.write(BRAIN.name, text);
    if (!ok) throw new Error(answer);
    shown.length = 0;
}
const walkByOrder = () => {
    runner.allow();
    return runner.run('goTo', { target: { block_loc: [0, G, 24] }, closeness: 2 }, BRAIN);
};
let trace = [];
body.on('state', state => { if (body.has_control) trace.push({ ...state, foes: enemiesOf(state) }); });
/** The enemies in view, the nearest first. */
function enemiesOf(state) {
    const now = Date.now();
    return body.memory.entities.filter(({ living, dying, enemy, seen_at }) => living && !dying && enemy && now - seen_at < 300)
        .map(({ id, type, x, y, z, height, swelling }) => ({ id, type, x, y, z, height, swelling, away: Math.hypot(x - state.x, z - state.z) })).sort((a, b) => a.away - b.away);
}

const G = -60;
const ask = async (command) => (await driver('console', { command })).text;
const run = (name, params) => {
    runner.allow();
    return runner.run(name, /^(attack|hitOnce|shoot|raiseShield)$/.test(name) ? { min_health: 6, ...params } : params);
};
const near = (from, to) => from + Math.random() * (to - from);

// what a summoned creature lacks that one of the wild has. By day the undead burn, and a helmet keeps them from it
const HELMET = 'head:{id:"minecraft:leather_helmet",count:1}';
const EQUIPMENT = { zombie: () => HELMET, skeleton: () => `${HELMET},mainhand:{id:"minecraft:bow",count:1}` };
const NBT = { zombie: 'IsBaby:0b,CanBreakDoors:0b,' };

/** Puts a creature somewhere, on the ground, and gives its place. */
function summon(kind, x, z, extra = '') {
    return server(`summon ${kind} ${x.toFixed(2)} ${G} ${z.toFixed(2)} {${NBT[kind] ?? ''}${extra}PersistenceRequired:1b,${/Tags:/.test(extra) ? '' : `Tags:["${extra ? 'other' : 'foe'}"],`}equipment:{${EQUIPMENT[kind]?.() ?? ''}}}`);
}
const left = async (kind) => Number(/\d+/.exec(await ask(`execute if entity @e[type=${kind},tag=foe]`))?.[0] ?? 0);
/** How many arrows the server says the player shot. */
const arrowsShot = async () => Number(/has (\d+)/.exec(await ask('scoreboard players get @p arrows'))?.[1] ?? 0);
const deaths = async () => Number(/has (\d+)/.exec(await ask('scoreboard players get @p deaths'))?.[1] ?? 0);

const KIT = {
    sword: ['item replace entity @p hotbar.0 with iron_sword'],
    axe: ['item replace entity @p hotbar.0 with iron_axe'],
    shield: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p weapon.offhand with shield'],
    bow: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p hotbar.1 with bow', 'item replace entity @p inventory.0 with arrow 64'],
    crossbow: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p hotbar.1 with crossbow', 'item replace entity @p inventory.0 with arrow 64'],
    fists: [],
    bucket: ['item replace entity @p hotbar.2 with water_bucket'],
    miner: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p hotbar.1 with iron_pickaxe'],
};

async function calm() {
    if (body.has_control) await body.releaseControl();
    await driver('focus_event', { focused: false });
    for (let i = 0; i < 3 && (await status()).screen; i++) {
        await press(KEY.ESCAPE);
        await release(KEY.ESCAPE);
        await sleep(60);
    }
}

/**
 * It remembers nothing of these blocks any more. What a scene builds out of its view it would remember as it was before, and grass does not
 * turn into lava behind one's back in a world. Before they are built: the mod tells of a block that is in view when that changes.
 */
function forgetBlocks(x1, y1, z1, x2, y2, z2) {
    for (const { x: sx, y: sy, z: sz, types } of body.memory.place.sections.values()) {
        for (let x = x1; x <= x2; x++) for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) {
            if (x >> 4 === sx && y >> 4 === sy && z >> 4 === sz) types[(y & 15) << 8 | (z & 15) << 4 | x & 15] = 0;
        }
    }
}

async function reset({ when = 'night', kit = 'sword', health = 20 }) {
    await calm();
    for (const { name } of modes.getList()) modes.setOn(name, true);
    told.length = 0;
    reflexes.players.clear(); // who hit it is told once in 10 seconds
    reflexes.choose(null); // or the bot goes on with what the scene before chose
    for (const command of ['kill @e[type=!player]', 'clear @p', 'effect clear @p', `tp @p 0.5 ${G} 0.5 0 0`, `fill -30 ${G} -30 30 ${G + 7} 30 air`, `fill -30 ${G - 1} -30 30 ${G - 1} 30 grass_block`,
        `time set ${when === 'day' ? 'noon' : 'midnight'}`, 'effect give @p instant_health 1 20', 'effect give @p saturation 1 20', ...KIT[kit]]) {
        // a fill that is too large does nothing, and says so only here
        const said = await ask(command);
        if (/too many|unknown|incorrect|invalid/i.test(said)) throw new Error(`${command}: ${said}`);
    }
    // it may burn or be short of air from the round before
    await server(`execute at @p run setblock ~ ~ ~ water`);
    await until('the fire to be out', () => !body.state.on_fire, 5);
    await server(`fill -1 ${G} -1 2 ${G + 1} 2 air`);
    await until('its breath', () => body.state.air === 300 && !body.state.in_water, 10);
    await sleep(500);
    await server('kill @e[type=!player]'); // what fell to the ground
    await server('effect clear @p');
    if (health < 20) await server(`damage @p ${20 - health}`);
    await until('the health', () => Math.abs(body.state.health - health) < 0.6, 5);
    for (const { id } of body.memory.entities) body.memory.forgetEntity(id);
    await sleep(200);
}

/** How the head moved: {nod: degrees up and down again at most, turns: how often a second it went back by 3 degrees or more}. */
function head(states) {
    const aimed = states.filter(({ creature }) => creature);
    let back = 0, way = 0, extreme = aimed[0]?.yaw ?? 0;
    for (const { yaw } of aimed) {
        const off = ((yaw - extreme + 180) % 360 + 360) % 360 - 180;
        if (way * off > 0 || !way && Math.abs(off) >= 3) [way, extreme] = [Math.sign(off), yaw];
        else if (Math.abs(off) >= 3) [way, extreme, back] = [-way, yaw, back + 1];
    }
    return { nod: nod(aimed.map(({ pitch }) => pitch)), turns: back / Math.max(aimed.length / 20, 1) };
}

/** Fights what is there. num: how many of the kind there are. */
async function fight(kind, num, { may_flee = false, task = 'attack', ...params } = {}) {
    const { status: end, message } = await run(task, { target: { entity_type: kind }, num, ...params });
    const alive = await left(kind);
    if (end !== 'done' && !may_flee) throw new Error(`${end}: ${message}`);
    if (end === 'done' && alive) throw new Error(`it says it is done, and ${alive} are alive: ${message}`);
    if (end === 'interrupted') return `not won, the owner or somebody at this PC stopped it: ${message}`;
    if (!alive !== (end === 'done')) return `not won: ${message}`;
    return end === 'done' ? '' : `not won: ${message}`;
}

const river = async () => {
    await server(`fill -30 ${G - 2} -4 30 ${G - 2} 5 stone`);
    await server(`fill -30 ${G - 1} -4 30 ${G - 1} 5 water`);
    await sleep(500);
};
const around = () => [near(-5, 5), near(8, 11)];

const SCENES = {
    async three_zombies() {
        await reset({});
        for (const x of [-5, 0, 5]) await summon('zombie', x + near(-1, 1), near(8, 11));
        return fight('zombie', 3, { may_flee: true, min_health: 10 });
    },
    async zombie_skeleton() {
        await reset({});
        await summon('zombie', ...around());
        await summon('skeleton', near(-6, 6), 12);
        const one = await fight('zombie', 1, { may_flee: true });
        return one || await left('skeleton') && fight('skeleton', 1, { may_flee: true }); // it may have been dealt with already
    },
    /** From the side, over ground that was never in view, where who does not turn round knows no way out when it lights. */
    async creeper_beside() {
        await reset({});
        const side = Math.random() < 0.5 ? -1 : 1;
        await summon('creeper', side * near(6, 8), near(-3, 3));
        const said = await fight('creeper', 1, { may_flee: true });
        return said && body.state.health >= 18 && !await left('creeper') ? `it kept away, and the creeper blew up. Health ${Math.round(body.state.health)}` : said;
    },
    async zombie_creeper() {
        await reset({});
        await summon('zombie', ...around());
        await summon('creeper', near(-6, 6), 11);
        const one = await fight('zombie', 1, { may_flee: true });
        return one || await left('creeper') && fight('creeper', 1, { may_flee: true });
    },
    /** With 10 of 20 health that does not come back, and bare hands, against four: it has to run, and live. */
    async flee() {
        await reset({ kit: 'fists', health: 10 });
        await server('gamerule natural_health_regeneration false');
        for (const x of [-4, -1.5, 1.5, 4]) await summon('zombie', x, near(6, 8));
        const { status: end, message } = await run('attack', { target: { entity_type: 'zombie' }, num: 4, min_health: 9 });
        await server('gamerule natural_health_regeneration true');
        if (end !== 'failed' || !/health was down/.test(message)) throw new Error(`${end}: ${message}`);
        if (!/You backed off/.test(message)) return `not won, it did not get clear: ${message}`;
        return '';
    },
    /** One blow, and it is done. */
    async hit_once() {
        await reset({});
        await summon('zombie', ...around());
        const { strikes } = body.state;
        const { status: end, message } = await run('hitOnce', { target: { entity_type: 'zombie' } });
        if (end !== 'done') throw new Error(`${end}: ${message}`);
        await sleep(3000); // the mod must not go on hitting while nobody asks for anything
        if (body.state.strikes !== strikes + 1 || !await left('zombie')) throw new Error(`${body.state.strikes - strikes} blows, ${await left('zombie')} left: ${message}`);
        return '';
    },
    /** What the mod tells of a creature in view and of the own sword, and nothing of one behind the player. */
    async looks() {
        await reset({ when: 'day' });
        await server('item replace entity @p hotbar.0 with iron_sword[damage=100]');
        await server(`summon zombie 0.5 ${G} 6 {NoAI:1b,PersistenceRequired:1b,Tags:["foe"],Fire:400s,equipment:{head:{id:"minecraft:golden_helmet",count:1},feet:{id:"minecraft:iron_boots",count:1}}}`);
        await server(`summon husk 0.5 ${G} -5 {NoAI:1b,PersistenceRequired:1b,equipment:{chest:{id:"minecraft:iron_chestplate",count:1}}}`);
        await sleep(700);
        // the newest: one of the round before may still be remembered
        const zombie = body.memory.entities.findLast(({ type: kind }) => kind === 'zombie');
        const { uses, uses_left } = (await body.inventory()).items.find(({ name }) => name === 'iron_sword');
        const got = JSON.stringify([zombie?.burning, zombie?.wears, uses, uses_left, body.memory.entities.some(({ type: kind }) => kind === 'husk')]);
        if (got !== '[true,["golden_helmet","iron_boots"],250,150,false]') throw new Error(got);
        return '';
    },
    /** Three zombies: it runs, and none is near when it says so. */
    async run_away() {
        await reset({});
        for (const x of [-3, 0, 3]) await summon('zombie', x, near(5, 7));
        await sleep(600);
        const { status: end, message } = await run('flee', { distance: 16 });
        if (end !== 'done') throw new Error(`${end}: ${message}`);
        return body.state.health < 20 ? `hurt: ${message}` : '';
    },
    /** A zombie that comes for ten seconds and is held off without a blow. */
    async keep_away() {
        await reset({});
        await summon('zombie', ...around());
        await sleep(600);
        const { strikes } = body.state;
        const { status: end, message } = await run('keepAway', { target: { entity_type: 'zombie' }, distance: 5, seconds: 10 });
        if (end !== 'done' || body.state.strikes !== strikes) throw new Error(`${end}: ${message}`);
        return body.state.health < 20 ? `hurt: ${message}` : '';
    },
    /** A villager stands right before the bow, so every arrow would hit it. None leaves when a screen opens and closes, the owner stops it, or the zombie comes near. */
    async bow_held(round) {
        await reset({ kit: 'bow' });
        await summon('villager', 0.5, 5, 'NoAI:1b,'); // out of reach, or the button would open a trade
        await summon('zombie', 0.5, 16, round % 4 === 3 ? '' : 'NoAI:1b,Tags:["foe"],');
        const before = await arrowsShot();
        const way = ['chat', 'escape', 'stop', 'near'][round % 4];
        const task = run('shoot', { target: { entity_type: 'zombie' } });
        if (way !== 'near') {
            await until('the bow', () => body.state.using > 22, 15);
            await driver('focus_event', { focused: true });
            if (way === 'stop') {
                await type('/bot stop');
            } else {
                await press(way === 'chat' ? KEY.T : KEY.ESCAPE);
                await release(way === 'chat' ? KEY.T : KEY.ESCAPE);
                await sleep(500);
                await press(KEY.ESCAPE);
                await release(KEY.ESCAPE);
            }
            await sleep(700);
            if (way === 'chat') {
                await until('the bow again', () => body.state.using > 5, 5);
                runner.interrupt(null);
            }
        }
        const { status: end, message } = await task;
        await sleep(500);
        const shot = await arrowsShot() - before;
        if (shot) throw new Error(`${shot} arrows left (${way}): ${end} ${message}`);
        return `${way}: no arrow`;
    },
    /** With a bow in water three deep, and a skeleton on the bank. */
    async lake_bow() {
        await reset({ kit: 'bow' });
        await server(`fill -30 ${G - 3} -4 30 ${G - 1} 5 water`);
        await summon('skeleton', near(-3, 3), 14);
        await sleep(1500); // it sinks
        const from = trace.length;
        const result = await fight('skeleton', 1, { may_flee: true, task: 'shoot' });
        const under = trace.slice(from).filter(({ air }) => air < 200).length;
        if (under) throw new Error(`${under} states with little air: ${result}`);
        return result;
    },
    /** One with a name is no enemy by its kind. It hits from behind, and the bot gets away from it and tells of it. */
    async from_behind() {
        await reset({});
        await summon('zombie', 0.5, -2.5, 'CustomName:"Bob",');
        const { count = 0 } = body.state.hurt ?? {};
        await until('the blow', () => (body.state.hurt?.count ?? 0) > count, 15);
        const { message } = await run('flee', {});
        // far off and out of view there is nothing to tell of it
        const near_by = /passed/i.test(await ask('execute at @p if entity @e[type=zombie,distance=..12]'));
        if (near_by && !/zombie \(entity/.test(message)) throw new Error(`it is near: ${message}`);
        return message;
    },
    /** The owner takes over with the key of a slot while a bow is drawn: that slot it is, and no arrow leaves. */
    async own_slot() {
        await reset({ kit: 'bow' });
        await summon('villager', 0.5, 5, 'NoAI:1b,');
        await summon('zombie', 0.5, 16, 'NoAI:1b,Tags:["foe"],');
        const before = await arrowsShot();
        const task = run('shoot', { target: { entity_type: 'zombie' } }).catch(() => {});
        await until('the bow', () => body.state.using > 22, 15);
        await driver('focus_event', { focused: true });
        await press(KEY.ONE);
        await release(KEY.ONE);
        await sleep(700);
        await task;
        const { selected } = await body.inventory();
        const shot = await arrowsShot() - before;
        if (selected !== 0 || shot || body.has_control) throw new Error(`slot ${selected}, ${shot} arrows, control ${body.has_control}`);
        return '';
    },
    /** A villager at the shoulder and a zombie that comes close: the sweep must not reach it. */
    async beside() {
        await reset({});
        await summon('villager', 1.6, 1.4, 'NoAI:1b,');
        await sleep(600);
        await summon('zombie', near(0, 1.5), 8);
        await summon('zombie', near(-3, -1), 9);
        const result = await fight('zombie', 2, { may_flee: true });
        const health = Number(/data: ([\d.]+)f/.exec(await ask('data get entity @e[type=villager,limit=1] Health'))?.[1] ?? 0);
        if (health < 20) throw new Error(`the villager has ${health} of 20 health`);
        return result;
    },
    /** In a river one block deep, with a creeper. A good end is that the creeper is gone, killed or blown up, and the bot far enough off to keep most of its health. */
    async river_creeper() {
        await reset({});
        await river();
        await summon('creeper', near(-3, 3), 8);
        const said = await fight('creeper', 1, { may_flee: true });
        if (!/blew up/.test(said)) return said;
        return body.state.health >= 15 ? `it kept away, and the creeper blew up. Health ${Math.round(body.state.health)}` : `not won, it was too near when the creeper blew up: ${said}`;
    },
    /** Out of a river, away from two. */
    async river_flee() {
        await reset({});
        await river();
        for (const x of [-2, 2]) await summon('zombie', x, 6);
        await sleep(600);
        const { status: end, message } = await run('flee', {});
        if (end !== 'done') throw new Error(`${end}: ${message}`);
        return body.state.health < 20 ? `hurt: ${message}` : '';
    },
    /** One in front and one that comes from behind. */
    async behind() {
        await reset({});
        await summon('zombie', near(-2, 2), 7);
        await summon('spider', near(-1, 2), -5);
        const one = await fight('zombie', 1, { may_flee: true });
        return one || await left('spider') && fight('spider', 1, { may_flee: true });
    },
    /** In a closed room there is no way to keep away. It has to say so while there is health left. */
    async room() {
        await reset({});
        await server(`fill -4 ${G} -4 5 ${G + 3} 8 stone outline`);
        await summon('zombie', 0.5, 6);
        await sleep(600);
        const { message } = await run('keepAway', { seconds: 10 });
        if (body.state.health < 14) throw new Error(`${body.state.health} health left: ${message}`);
        return message;
    },
    /** Cows that stand in the middle of a block of fence. One can be hit over the fence, or it says before long that none can. */
    async fenced(round) {
        await reset({ when: 'day' });
        // on ground it has not seen, or only the first round would show what it does at first sight
        const east = 150 * (round + 1);
        await server(`tp @p ${east + 0.5} ${G} 0.5 0 0`);
        await sleep(3000);
        await server(`fill ${east - 2} ${G} 4 ${east + 4} ${G} 10 oak_fence`);
        for (let i = 0; i < 8; i++) await summon('cow', east - 0.5 + i % 4, 6 + 2 * Math.floor(i / 4));
        const began = Date.now();
        const { status: end, message } = await run('attack', { target: { entity_type: 'cow' } });
        const took = Math.round((Date.now() - began) / 1000);
        if (end !== 'done' && !/You cannot (hit|get to)/.test(message) || took > 80) throw new Error(`${end} after ${took} s: ${message}`);
        return end === 'done' ? `${took} s` : `not won after ${took} s: ${message}`;
    },
    /** The zombie comes down a slope of steps two blocks deep. The view must not go up and down with each blow. */
    async slope() {
        await reset({});
        forgetBlocks(-8, G - 1, 3, 8, G + 7, 14); // or it plans on what it did not see go of the slope of the round before
        for (let i = 0; i < 4; i++) await server(`fill -8 ${G + i} ${3 + 2 * i} 8 ${G + i} 14 grass_block`);
        await server(`summon zombie ${near(-3, 3).toFixed(2)} ${G + 4} 11.5 {${NBT.zombie}PersistenceRequired:1b,Tags:["foe"],equipment:{${HELMET}}}`);
        return fight('zombie', 1);
    },
    /** One cow of eight in a pen. */
    async pen() {
        await reset({ when: 'day' });
        await server(`fill -2 ${G} 4 4 ${G} 10 oak_fence`);
        await server(`fill -1 ${G} 5 3 ${G} 9 air`);
        await server(`fill 0 ${G} 4 1 ${G} 4 air`);
        for (let i = 0; i < 8; i++) await summon('cow', -0.5 + i % 4, 6 + 2 * Math.floor(i / 4));
        const began = Date.now();
        const { status: end, message } = await run('attack', { target: { entity_type: 'cow' } });
        if (end !== 'done' || await left('cow') !== 7) throw new Error(`${end}, ${await left('cow')} left: ${message}`);
        return `${Math.round((Date.now() - began) / 1000)} s`;
    },
    /** Asked for three where there is one: it makes up no death. */
    async too_many() {
        await reset({});
        await summon('zombie', ...around());
        const { message } = await run('attack', { target: { entity_type: 'zombie' }, num: 3 });
        if (!/You killed 1 zombie/.test(message) || /by your hand|got away/.test(message)) throw new Error(message);
        return '';
    },
    /** A name is told only when the game shows it: with the crosshair on it. */
    async named() {
        await reset({ when: 'day' });
        await summon('pig', 0.5, 9, 'NoAI:1b,CustomName:"Bob",');
        await sleep(700);
        const pig = () => body.memory.entities.findLast(({ type: kind }) => kind === 'pig');
        const far = pig();
        await server('tp @p 0.5 ~ 7.2 0 38');
        await until('the name', () => pig()?.name_tag === 'Bob', 5);
        if (!far?.named || far.name_tag !== undefined) throw new Error(JSON.stringify(far));
        return '';
    },
    /** Behind the shield, with a skeleton shooting. */
    async behind_shield() {
        await reset({ kit: 'shield' });
        await summon('skeleton', near(-4, 4), 9);
        await sleep(600);
        const { status: end, message } = await run('raiseShield', { seconds: 12 });
        if (end !== 'done') throw new Error(`${end}: ${message}`);
        return body.state.health < 20 ? `hurt: ${message}` : '';
    },
    /** A pet, a villager, a named zombie and a golem in the middle of the fight are not hit. */
    async spare(round, high = 0) {
        await reset({});
        if (high) await server(`fill -14 ${G + high} -10 14 ${G + high} 18 stone`); // a ceiling, which cuts a jump short
        await summon('villager', 1.5, 4, 'NoAI:1b,');
        await summon('wolf', -0.5, 4, 'Sitting:1b,Owner:[I;0,0,0,1],');
        if (high !== 2) await summon('iron_golem', -4, 6, 'NoAI:1b,'); // which does not fit in
        await summon('zombie', 3, 5, 'NoAI:1b,CustomName:"Bob",');
        const health_of = async (kind) => Number(/data: ([\d.]+)f/.exec(await ask(`data get entity @e[type=${kind},tag=other,limit=1] Health`))?.[1] ?? 0);
        const before = [];
        for (const kind of ['villager', 'wolf', ...high === 2 ? [] : ['iron_golem'], 'zombie']) before.push([kind, await health_of(kind)]);
        if (before.some(([, health]) => !health)) throw new Error(`not all are there: ${before}`);
        await summon('zombie', near(-3, 3), 9);
        const result = await fight('zombie', 1);
        for (const [kind, health] of before) {
            const has = await health_of(kind);
            if (has < health) throw new Error(`the ${kind} to spare has ${has} of ${health} health`);
        }
        return result;
    },
    spare_three_high: (round) => SCENES.spare(round, 3),
    spare_two_high: (round) => SCENES.spare(round, 2),
    /** Its back to a drop of five blocks, and a villager stands where the zombie comes. It is not thrown down. */
    async ledge() {
        await reset({});
        const top = G + 5;
        await server(`fill 0 ${G} -8 14 ${top - 1} 8 stone`);
        await server(`summon villager 2.2 ${top} 0.6 {NoAI:1b,PersistenceRequired:1b,Tags:["other"]}`);
        await server(`summon zombie 7 ${top} ${near(-3, 3).toFixed(2)} {${NBT.zombie}PersistenceRequired:1b,Tags:["foe"],equipment:{${HELMET}}}`);
        await server(`tp @p 0.6 ${top} 0.5 -90 0`);
        await until('it to stand up there', () => body.state.y > top - 0.1, 5);
        const start = trace.length;
        const result = await fight('zombie', 1);
        const low = Math.min(...trace.slice(start).map(({ y }) => y));
        if (low < top - 0.5) throw new Error(`it fell down to ${low.toFixed(1)}`);
        if (!Number(/\d+/.exec(await ask('execute if entity @e[type=villager]'))?.[0] ?? 0)) throw new Error('the villager is gone');
        return result;
    },
    /** One that sits in a boat: the rim is in the way of a blow at its lower half. */
    async boat() {
        await reset({});
        await server(`summon oak_boat 0.5 ${G} 5 {Passengers:[{id:"minecraft:zombie",IsBaby:0b,PersistenceRequired:1b,Tags:["foe"],equipment:{${HELMET}}}]}`);
        await sleep(400);
        return fight('zombie', 1);
    },
    /** An enderman that stands by stays calm. */
    async enderman() {
        await reset({});
        await summon('enderman', 1.5, 7, 'NoAI:0b,');
        await summon('zombie', -1, 9);
        const result = await fight('zombie', 1);
        const angry = body.memory.entities.some(entity => entity.type === 'enderman' && entity.angry);
        if (angry) throw new Error('the enderman is angry');
        return result;
    },
    /** It digs, a zombie comes, it hits that, and digs on. The button it holds for digging is up during the fight, and no block breaks. */
    async dig() {
        await reset({ kit: 'miner' });
        await server(`fill -3 ${G} 3 3 ${G + 2} 5 stone`);
        await sleep(500);
        const stones = async () => Number(/\d+/.exec(await ask(`execute if blocks -3 ${G} 3 3 ${G + 2} 5 -3 ${G} 3 masked`))?.[0] ?? 0);
        const all = await stones();
        const digs = run('collectBlocks', { type: 'stone', num: 30 });
        await until('the first blocks to be gone', async () => await stones() < all - 1, 20);
        await summon('zombie', near(-4, 4), -7);
        await sleep(700 + Math.random() * 600); // somewhere in the middle of a block
        await driver('digging');
        const result = await fight('zombie', 1);
        const { ticks } = await driver('digging');
        const { status: end } = await digs;
        if (end !== 'interrupted') throw new Error(`the digging was ${end}`);
        const held = [], broke = [];
        for (let i = 0; i < ticks.length; i += 5) {
            held.push(ticks[i]);
            broke.push(ticks[i + 2]);
        }
        const up = held.indexOf(0);
        if (up < 0 || up > 10) throw new Error(`the button came up after ${up} ticks`);
        if (held.includes(1, up) || broke.includes(1, up + 1)) throw new Error(`in the fight the button was held for ${held.slice(up).filter(Boolean).length} ticks, and ${broke.slice(up + 1).filter(Boolean).length} blocks broke`);
        if (!trace.some(({ strikes }) => strikes > trace[0].strikes)) throw new Error('it did not hit');
        const before = await stones();
        const { message } = await run('collectBlocks', { type: 'stone', num: 5 }); // it breaks fewer when some from before the fight still lie there
        if (before - await stones() < 2) throw new Error(`it did not dig on: ${message}`);
        return result;
    },
    /** The owner's hand in the middle of a fight, each in turn. Every key and button must be let go at once. */
    async owner(round) {
        const hands = {
            async key() { await press(KEY.W); await release(KEY.W); },
            async click() { await driver('button', { button: 0, action: 1 }); await driver('button', { button: 0, action: 0 }); },
            async scroll() { await driver('scroll'); },
            async mouse() { for (const x of [500, 503, 509]) await driver('move', { x, y: 300 }); },
            async stop() { await type('/bot stop'); },
        };
        const names = Object.keys(hands), hand = names[round % names.length], kit = ['fists', 'bow', 'shield'][Math.floor(round / names.length) % 3];
        await reset({ kit });
        await summon(kit === 'shield' ? 'skeleton' : 'zombie', ...around());
        const task = run(kit === 'bow' ? 'shoot' : 'attack', { target: { entity_type: kit === 'shield' ? 'skeleton' : 'zombie' } });
        await until('the fight', () => kit === 'fists' ? body.state.strikes > (trace[0]?.strikes ?? 0) : body.state.using > 4, 15);
        await sleep(Math.random() * 300);
        await driver('focus_event', { focused: true });
        const flying = await arrowsShot() - body.state.shots;
        const asked = Date.now();
        await hands[hand]();
        await until('the owner to have control', async () => !(await status()).bot, 2);
        const took = Date.now() - asked;
        const down = new Set();
        for (let i = 0; i < 20; i++) {
            (await status()).down.forEach(key => down.add(key));
            await sleep(25);
        }
        const { status: end } = await task;
        if (down.size) throw new Error(`after ${hand} with ${kit}: held ${[...down]}`);
        if (end !== 'interrupted') throw new Error(`after ${hand} the task was ${end}`);
        if (kit === 'bow' && await arrowsShot() - body.state.shots > flying) throw new Error(`an arrow left the bow after ${hand}`);
        return `stopped by ${hand} with ${kit}, ${took} ms`;
    },
    // ---- reflexes, on the way to a place 24 blocks off ----

    /** The ground burns under its feet, with water near by, with a bucket, and with neither. */
    async fire(round) {
        await reset({ kit: round % 3 === 1 ? 'bucket' : 'fists' });
        if (round % 3 === 0) await server(`fill 5 ${G - 1} 9 7 ${G - 1} 11 water`);
        const task = run('goTo', { target: { block_loc: [0, G, 24] }, closeness: 2 });
        await until('it to walk', () => body.state.z > 6, 10);
        await server('execute at @p run fill ~-1 ~ ~-1 ~1 ~ ~2 fire');
        const { status: end, message } = await task;
        if (end !== 'done' || !/fire/.test(message)) throw new Error(`${end}: ${message}`);
        return `${['water', 'bucket', 'neither'][round % 3]}: health ${Math.round(body.state.health)}, ${body.state.on_fire ? 'still burning' : 'out'}. ${message.replaceAll('\n', ' ')}`;
    },
    /** Pushed into a pool of lava, which nobody would walk into. */
    async lava() {
        await reset({ kit: 'fists' });
        await server(`fill -3 ${G - 2} 6 3 ${G - 1} 9 lava`);
        await server(`fill 7 ${G - 1} 4 9 ${G - 1} 8 water`);
        // as anybody does who walks up to a pool
        await server('tp @p 0.5 ~ 2.5 0 20');
        await until('it to see the lava', () => [-3, 0, 3].every(x => [6, 7, 8, 9].every(z => body.memory.get(x, G - 1, z)?.name === 'lava')), 8);
        const task = run('goTo', { target: { block_loc: [12, G, 20] }, closeness: 2 });
        await until('it to walk', () => runner.current && body.state.x > 1, 10);
        await server(`tp @p ${near(-1, 1).toFixed(1)} ${G - 1} 8`);
        const { status: end, message } = await task;
        if (body.state.in_lava || !/lava/.test(message)) throw new Error(`${end}: ${message}`);
        return `${end}, health ${Math.round(body.state.health)}: ${message}`;
    },
    /** At the bottom of a pool, once open and once with a lid that has one hole: up for air before it runs out. */
    /** It stands and waits, and the ground around begins to burn. Two blocks off, on a side by turns, is lava or a pit. */
    async fire_edge(round) {
        await reset({ kit: 'fists' });
        const [dx, dz] = [[1, 0], [-1, 0], [0, 1], [0, -1]][round % 4], pit = round % 2 === Math.floor(round / 4) % 2;
        forgetBlocks(-14, G - 3, -14, 14, G - 1, 14); // also the water of the scene before, or it walks there
        await server(`fill -4 ${G - 1} -4 4 ${G - 1} 4 netherrack`);
        await server(`fill ${3 * dx - 1} ${G - (pit ? 3 : 2)} ${3 * dz - 1} ${3 * dx + 1} ${G - 1} ${3 * dz + 1} ${pit ? 'air' : 'lava'}`);
        await server(`tp @p 0.5 ${G} 0.5 ${Math.floor(Math.random() * 360) - 180} ${[0, 25, 50][round % 3]}`);
        await sleep(500);
        const task = run('stay', { seconds: 12 });
        await sleep(700);
        await server(`fill -1 ${G} -1 1 ${G} 1 fire`);
        const { message } = await task;
        const low = Math.min(...trace.map(({ y }) => y)), hot = trace.some(({ in_lava }) => in_lava);
        await server(`fill -4 ${G} -4 4 ${G} 4 air replace fire`);
        await server(`fill -5 ${G - 3} -5 5 ${G - 2} 5 dirt`);
        if (hot || low < G - 0.5 || !/stepped out of it/.test(message)) throw new Error(`${hot ? 'it was in the lava' : `lowest at ${low.toFixed(1)}`}: ${message}`);
        return `${pit ? 'pit' : 'lava'}: health ${Math.round(body.state.health)}. ${message.replaceAll('\n', ' ')}`;
    },
    async air(round) {
        await reset({ kit: 'fists' });
        const lid = round % 3 > 0, since = round % 3 === 2;
        forgetBlocks(-4, G - 1, 4, 4, G + 8, 12);
        await server(`fill -4 ${G - 1} 4 4 ${G + 7} 12 glass`);
        await server(`fill -3 ${G} 5 3 ${G + 6} 11 water`);
        await server(`fill -4 ${G + 7} 4 4 ${G + 7} 12 ${lid && !since ? 'glass' : 'air'}`);
        if (lid && !since) await server(`setblock 3 ${G + 7} 11 air`);
        await server(`tp @p 0.5 ${G} 8 0 20`);
        await sleep(300);
        if (since) {
            await server('effect give @p water_breathing 60');
            // it has seen that the water is open, and then the lid comes while it looks down, as ice does
            await server(`tp @p 0.5 ${G} 8 0 -90`);
            await until('it to see that it is open', () => body.memory.get(0, G + 7, 8)?.name === 'air', 12);
            await server(`tp @p 0.5 ${G} 8 0 60`);
            await sleep(300);
            await server(`fill -4 ${G + 7} 4 4 ${G + 7} 12 glass`);
            await server(`setblock 3 ${G + 7} 11 air`);
            await server('effect clear @p');
        }
        const least = () => Math.min(...trace.map(({ air }) => air));
        const { status: end, message } = await run('stay', { seconds: 25 });
        const health = Math.min(...trace.map(state => state.health));
        // that it finds out with its last air, and a few hearts are what it costs
        if (!/came up to breathe/.test(message) || !since && (least() <= 0 || health < 20) || health < 12) throw new Error(`${end}, air ${least()} and health ${health.toFixed(0)} at least: ${message}`);
        return `${since ? 'a lid since' : lid ? 'lid' : 'open'}: air ${least()} of 300, health ${health.toFixed(0)} at least`;
    },
    /** A zombie, a spider or a skeleton on the way, and it was said beforehand what to do: the choice is carried out, no other. */
    async chosen(round) {
        await reset({});
        const choice = ['kill', 'away', 'ignore'][round % 3], kind = ['zombie', 'spider', 'skeleton'][Math.floor(round / 3) % 3];
        await summon(kind, near(-2, 2), 11);
        const { strikes } = body.state;
        const task = run('goTo', { target: { block_loc: [0, G, 24] }, closeness: 2 });
        await until('it to have the body', () => body.has_control, 5);
        if (!runner.choose({ do: choice, leave: 6 })) throw new Error('the choice was not taken');
        const { status: end, message } = await task;
        const blows = body.state.strikes - strikes;
        const right = { kill: end === 'done' && blows > 0 && !await left(kind), away: end === 'failed' && !blows, ignore: end === 'done' && !blows }[choice];
        if (!right) throw new Error(`${choice} a ${kind}, ${blows} blows, ${end}: ${message}`);
        return `${choice} a ${kind}, health ${Math.round(body.state.health)}: ${message.replaceAll('\n', ' ')}`;
    },
    /** By a standing order, with nobody asked: a creature on the way is killed, and the walk goes on. */
    order_kill(round) {
        return ordered(round, 'enemy: kill, leave at 6', ({ end, blows, alive }) => end === 'done' && blows > 0 && !alive);
    },
    /** It walks on past it, without a blow, whatever that one does. */
    order_ignore(round) {
        return ordered(round, 'enemy: ignore, leave never', ({ end, blows, alive }) => end === 'done' && !blows && alive);
    },
    /** It walks on until it has 10 health, and then gets away. It starts with 12, and loses the rest on the way if they do not see to that. */
    async order_away(round) {
        await server('gamerule natural_health_regeneration false');
        try {
            const told = await ordered(round, 'enemy: ignore, leave at 10', ({ end, blows, message }) => end === 'failed' && !blows && /health/.test(message), 12);
            const at = trace.findIndex(({ health }) => health <= 10);
            // it does not waver. When it is followed all the way, and hit again, it runs again
            const lines = shown_by_then.map(line => /away/.test(line)), first = lines.indexOf(true);
            if (at < 0 || first < 0 || lines.slice(first).includes(false) || lines.length > first + 1 && !/clear/.test(told)) throw new Error(`shown: ${shown_by_then}. ${told}`);
            return told;
        } finally {
            await server('gamerule natural_health_regeneration true');
        }
    },
    /** It fetches bread from a chest it knows and does not see, and a zombie comes on the way. It gets the bread all the same. */
    async order_chest() {
        await reset({});
        await server(`setblock 3 ${G} 14 chest[facing=north]{Items:[{Slot:0b,id:"minecraft:bread",count:9}]}`);
        await sleep(600);
        forgetBlocks(3, G, 14, 3, G, 14); // it saw that place without one
        await sleep(600);
        const seen = await run('viewChest', { chest: { block_loc: [3, G, 14] } });
        if (seen.status !== 'done') throw new Error(seen.message);
        await runner.release();
        await server(`tp @p 0.5 ${G} -6 180 0`);
        await sleep(500);
        return amid('takeFromChest', { items: { bread: 5 } }, () => body.state.z > -4, () => summon('zombie', near(0, 3), 8), { bread: 5 });
    },
    /** It buys bread, and a zombie comes while the list of the villager is open. It pays for ten in all, and not for one more. */
    async order_trade() {
        await reset({});
        await server(`summon villager 1.5 ${G} 4.5 {NoAI:1b,Invulnerable:1b,VillagerData:{profession:"farmer",level:3,type:"plains"},Xp:80,Offers:{Recipes:[{buy:{id:"emerald",count:1},sell:{id:"bread",count:6},maxUses:99,uses:0,rewardExp:0b,xp:0,priceMultiplier:0f}]}}`);
        await server('give @p emerald 40');
        await sleep(600);
        const trader = await until('the villager', () => body.memory.entities.find(({ type, seen_at }) => type === 'villager' && Date.now() - seen_at < 300));
        return amid('tradeWithVillager', { villager: { entity_id: trader.id }, index: 1, num: 10 }, () => body.state.screen, () => summon('zombie', near(-1.5, -0.5), 4.5), { emerald: 30, bread: 60 });
    },
    /** It makes pickaxes out of logs, and a zombie comes while it is at that. */
    async order_craft() {
        await reset({});
        await server(`setblock 2 ${G} 3 crafting_table`);
        await server('give @p oak_log 12');
        await sleep(500);
        return amid('craftRecipe', { recipe_name: 'wooden_pickaxe', num: 3 }, () => body.state.screen, () => summon('zombie', near(-2, -1), 4.5), { wooden_pickaxe: 3 });
    },
    /** Its way leads up steps and over a bridge three wide, on which a zombie comes at it. */
    async order_steps() {
        await reset({});
        forgetBlocks(-8, G - 1, 3, 8, G + 7, 30);
        for (let i = 0; i < 3; i++) await server(`fill -3 ${G + i} ${4 + 2 * i} 3 ${G + i} 11 grass_block`);
        await server(`fill -1 ${G + 2} 12 1 ${G + 2} 20 stone`);
        await server(`fill -3 ${G} 21 3 ${G + 2} 26 grass_block`);
        const told_so = await amid('goTo', { target: { block_loc: [0, G + 3, 24] }, closeness: 2 }, () => true, () => server(`summon zombie 0.5 ${G + 3} 18.5 {${NBT.zombie}PersistenceRequired:1b,Tags:["foe"],equipment:{${HELMET}}}`), {});
        if (body.state.z < 21 || body.state.y < G + 2.9) throw new Error(`it is at ${body.state.y.toFixed(1)}, ${body.state.z.toFixed(1)}: ${told_so}`);
        return told_so;
    },
    /** The owner takes over at any moment of all that, and has it go on again. Nothing old is pressed: with the creature gone there is not one blow more. */
    async order_owner(round) {
        await reset({});
        order(['enemy: kill, leave at 6', 'enemy: away, leave at 6', 'enemy: ignore, leave at 19'][round % 3]);
        await summon(['zombie', 'spider', 'skeleton'][Math.floor(round / 3) % 3], near(-1, 1), 9);
        const task = walkByOrder();
        await until('it to have the body', () => body.has_control, 5);
        const after = Math.round(near(0, 5000));
        await Promise.race([sleep(after), task.then(() => sleep(100))]);
        if (!body.has_control) return `it was over before the owner came: ${shown}`;
        const doing = `${runner.current?.name ?? 'nothing'}${meetings.busy_since ? `, in the middle of: ${meetings.now?.choice.do}` : ''}`;
        await driver('focus_event', { focused: true });
        const asked = Date.now();
        if (round % 2) await driver('button', { button: 0, action: 1 }).then(() => driver('button', { button: 0, action: 0 }));
        else await press(KEY.W).then(() => release(KEY.W));
        await until('the owner to have control', async () => !(await status()).bot, 2);
        const took = Date.now() - asked;
        const down = new Set(), looks = new Set();
        if (round % 4 < 2) { // in the others it goes on again at once
            for (let i = 0; i < 20; i++) {
                const now = await status();
                now.down.forEach(key => down.add(key));
                looks.add(`${now.yaw} ${now.pitch}`);
                await sleep(25);
            }
            if (down.size || looks.size > 1) throw new Error(`${after} ms, ${doing}: held ${[...down]}, looked ${looks.size} ways`);
        }
        await server('tp @e[type=!player] 0 -200 0');
        await driver('focus_event', { focused: false });
        await task;
        const { strikes } = body.state;
        const again = runner.resume();
        for (const end = Date.now() + 1500; Date.now() < end; await sleep(20)) (await status()).down.forEach(key => down.add(key));
        const result = await again;
        const old = [...down].filter(key => /attack|use/.test(key));
        if (old.length || body.state.strikes !== strikes) throw new Error(`${after} ms, ${doing}: after going on it held ${old}, ${body.state.strikes - strikes} blows`);
        // one it saw a moment ago can still be there for all it knows, and the order may be to get away from it
        if (result && result.status !== 'done' && !/got away/.test(result.message)) throw new Error(`${after} ms, ${doing}: gone on, it ended ${result.status}: ${result.message}`);
        return `after ${after} ms in ${doing}, ${took} ms${result ? ', and went on' : ''}`;
    },
    /** Two zombies come while it digs: it goes on after the fight, and gets as many as it was asked for and no more. */
    async two_come() {
        await reset({});
        await server(`fill -3 ${G} 5 3 ${G} 5 oak_log`);
        const task = run('collectBlocks', { type: 'oak_log', num: 5 });
        await until('it to dig', async () => (await status()).down.includes('key.attack'), 10);
        runner.choose({ do: 'kill', leave: 6 });
        await summon('zombie', 6, 9);
        await summon('zombie', -6, 9);
        const { status: end, message } = await task;
        const got = (await body.inventory()).items.filter(({ name }) => name === 'oak_log').reduce((sum, { count }) => sum + count, 0);
        if (end !== 'done' || got !== 5) throw new Error(`${end} with ${got} logs: ${message}`);
        return `${2 - await left('zombie')} zombies killed. ${message.replaceAll('\n', ' ')}`;
    },
    /** Nobody has said anything about it: it goes on until the creeper hisses, and gets clear of that. */
    async creeper() {
        await reset({});
        await summon('creeper', near(-1, 1), 9);
        const { strikes } = body.state;
        const message = await walk(24, true);
        if (body.state.strikes > strikes) throw new Error(`it hit it: ${message}`);
        return `health ${Math.round(body.state.health)}. ${message}`;
    },
    /** It stands there with something else to do, and the creeper comes up to it and hisses. */
    async creeper_comes() {
        await reset({});
        await summon('creeper', near(-2, 2), 7);
        const { strikes } = body.state;
        const { status: end, message } = await run('stay', { seconds: 12 });
        if (!/creeper was about to blow up/.test(message) || body.state.strikes > strikes || body.state.dead) throw new Error(`${end}: ${message}`);
        return `health ${Math.round(body.state.health)}, creeper ${await left('creeper') ? 'alive' : 'blown up'}. ${message.replaceAll('\n', ' ')}`;
    },
    /** A blow by a player, as the game tells it. No second player is there to be seen. */
    async player() {
        await reset({});
        const task = run('goTo', { target: { block_loc: [0, G, 24] }, closeness: 2 });
        await until('it to walk', () => body.state.z > 4, 10);
        await server('damage @p 1 player_attack by @p');
        const { status: end, message } = await task;
        if (end !== 'done' || !/player.* hit you/i.test(message)) throw new Error(`${end}: ${message}`);
        return message;
    },
    /** While the owner has control nothing happens by itself, and the bot takes nothing. */
    async owners_turn() {
        await reset({});
        if (body.has_control) await body.releaseControl();
        const before = await status();
        await summon('zombie', 0.5, 5);
        await until('it to be hit', () => body.state.health < 20, 12);
        await sleep(1500);
        const now = await status();
        if (now.bot || now.down.length || now.yaw !== before.yaw) throw new Error(`bot ${now.bot}, held ${now.down}`);
        return '';
    },
};

/** Walks 24 blocks with a creature on the way, by an order. right: whether it went as the order says. */
/** Does a job with the order to kill, into which a zombie comes once it is time, and gives what was told. has: what there has to be at the end. */
async function amid(name, params, isTime, comes, has) {
    order('enemy: kill, leave at 6\nunseen attacker: kill, leave at 6');
    const { strikes } = body.state;
    runner.allow();
    let over = false;
    const job = runner.run(name, params, BRAIN).finally(() => { over = true; });
    await until('the moment for the zombie', () => over || isTime());
    await comes();
    const { status: end, message } = await job;
    await sleep(500);
    const { items } = await body.inventory();
    const got = Object.fromEntries(Object.keys(has).map(item => [item, items.reduce((sum, { name: of_it, count }) => sum + (of_it === item ? count : 0), 0)]));
    const said = `shown: ${shown.join(' | ')}. ${message.replaceAll('\n', ' ')}`;
    const blows = body.state.strikes - strikes;
    if (end !== 'done' || !blows || await left('zombie') || JSON.stringify(got) !== JSON.stringify(has)) throw new Error(`${end}, ${blows} blows, ${JSON.stringify(got)}: ${said}`);
    if (body.has_control) await runner.release(BRAIN);
    return said;
}
async function ordered(round, text, right, health = 20) {
    await reset({ health });
    order(text);
    const kind = ['zombie', 'spider', 'skeleton'][round % 3];
    await summon(kind, near(-1, 1), 11);
    if (health < 20 && kind !== 'skeleton') await summon(kind, near(-1, 1), 13); // one arrow is enough to get there
    const { strikes } = body.state;
    const walk = walkByOrder();
    if (health < 20) {
        await until('it to be among them', () => body.state.z > 5 || body.state.health <= 10, 10);
        if (body.state.health > 10) await server(`damage @p ${Math.ceil(body.state.health - 10)}`);
    }
    const { status: end, message } = await walk;
    shown_by_then = [...shown];
    const about = { end, message, blows: body.state.strikes - strikes, alive: await left(kind) };
    const said = `${kind}, health ${Math.round(body.state.health)}, shown: ${shown.join(' | ')}. ${message.replaceAll('\n', ' ')}`;
    if (!right(about) || !shown.length) throw new Error(`${end}, ${about.blows} blows, ${about.alive} left: ${said}`);
    if (body.has_control) await runner.release(BRAIN);
    return said;
}

/** Walks south, and has to arrive. @returns what the task told. */
async function walk(z, may_end = false) {
    const { status: end, message } = await run('goTo', { target: { block_loc: [0, G, z] }, closeness: 2 });
    if (end !== 'done' && !may_end) throw new Error(`${end}: ${message}`);
    return message.replaceAll('\n', ' ');
}
for (const kind of ['zombie', 'skeleton', 'spider', 'creeper']) for (const when of ['day', 'night']) for (const kit of Object.keys(KIT))
    SCENES[`${kind}:${when}:${kit}`] = async () => {
        await reset({ when, kit });
        await summon(kind, ...around());
        return fight(kind, 1, { may_flee: true, .../bow$/.test(kit) && { task: 'shoot', when_near: 'fight' } });
    };

const MAIN = Object.keys(SCENES).filter(name => !/:(axe|shield|bow|crossbow|miner|bucket)$/.test(name));

// what a case is about, for the page with the running tests
const ABOUT = {
    three_zombies: 'Three zombies come at the bot at once',
    zombie_skeleton: 'A zombie comes, and a skeleton shoots at the bot meanwhile',
    creeper_beside: 'A creeper comes from the side, where the bot has not looked yet',
    zombie_creeper: 'A zombie and a creeper come at once',
    flee: 'With little health and bare hands the bot has to run from four, and live',
    hit_once: 'The bot gives one blow, and no more',
    from_behind: 'Something hits the bot from behind',
    beside: 'The bot fights with somebody beside it',
    river_creeper: 'A creeper comes while the bot stands in a river, and in the end the creeper is gone and the bot is well',
    river_flee: 'The bot flees across a river',
    room: 'In a closed room with a zombie the bot has to say that it cannot keep away',
    fenced: 'Cows stand inside a block of fence, and the bot has to see that it cannot get to them',
    ledge: 'The bot fights with its back to a drop, a villager beside the zombie, and must not be thrown down',
    boat: 'The bot hits a zombie that sits in a boat',
    slope: 'A zombie comes down a slope, and the head has to hold still',
    pen: 'The bot is to kill one cow of eight in a pen',
    behind_shield: 'The bot stands behind its shield while a skeleton shoots',
    spare: 'The bot kills a zombie and must not hit the villager, the wolf and the golem beside it',
    spare_three_high: 'The same in a room three blocks high, where a jump is cut short',
    spare_two_high: 'The same in a room two blocks high, where there is hardly a jump',
    enderman: 'The bot fights beside an enderman and must not make it angry',
    dig: 'The bot digs, a zombie comes, the bot fights it and digs on',
    fire_edge: 'The ground burns around the bot, with lava or a pit two blocks off, and it has to step out on a safe side',
    fire: 'The ground burns under the bot, and it has to put itself out',
    lava: 'The bot is pushed into lava and has to get out',
    air: 'The bot stands at the bottom of a pool and has to come up for air',
    chosen: 'An enemy is on the way, and the bot does what was chosen beforehand: kill it, get away or go on',
    two_come: 'Two zombies come while the bot digs, and it digs on after the fight',
    creeper: 'A creeper is on the way, and the bot has to get clear when it hisses',
    creeper_comes: 'A creeper comes up to the bot, which stands there, and it has to get clear when that hisses',
    order_kill: 'The bot was told to kill monsters: it does so on its way, and then walks on',
    order_ignore: 'The bot was told to leave monsters alone: it walks past them without a blow',
    order_away: 'The bot was told to run when it is down to half its health: it does, and nobody dies',
    order_chest: 'The bot was told to kill monsters. One comes while it fetches bread from a chest it knows, and it gets the bread all the same',
    order_trade: 'The bot was told to kill monsters. One comes while it buys bread, and it buys the rest after the fight, and not one too many',
    order_craft: 'The bot was told to kill monsters. One comes while it crafts, and it makes the rest after the fight',
    order_steps: 'The bot was told to kill monsters. One comes at it on the way up steps and over a bridge, and it gets to the end',
    order_owner: 'The owner takes over at a random moment while the bot deals with a monster, and it lets go at once',
    player: 'A player hits the bot, and it must not hit back',
    owners_turn: 'While the owner plays, the bot does nothing by itself',
    owner: 'The owner takes over in the middle of a fight, and every key has to be let go',
};
const HANDS = { sword: 'a sword', axe: 'an axe', shield: 'a sword and a shield', bow: 'a bow', crossbow: 'a crossbow', fists: 'bare hands', miner: 'a sword', bucket: 'bare hands' };
function aboutCase(name) {
    const [kind, when, kit] = name.split(':');
    return ABOUT[name] ?? (kit ? `The bot fights a ${kind} by ${when} with ${HANDS[kit]}` : `A fight: ${name.replaceAll('_', ' ')}`);
}

async function main() {
    const chosen = args.length ? args : MAIN;
    const unknown = chosen.filter(name => !SCENES[name]);
    if (unknown.length) throw new Error(`No such case: ${unknown}`);
    about('The bot fights creatures, or gets away from them, and has to stay alive');
    await link.listen();
    await startGame();
    await driver('pause_unfocused', { on: false }); // the server stands still in a paused game
    await driver('focus_event', { focused: false });
    await newWorld();
    await until('the body', () => body.state, 30);
    for (const command of ['difficulty normal', 'gamemode survival @p', 'gamerule spawn_mobs false', 'gamerule advance_time false', 'gamerule random_tick_speed 0', 'gamerule mob_griefing false',
        'gamerule immediate_respawn true', 'gamerule keep_inventory true', 'weather clear', 'scoreboard objectives add deaths deathCount', 'scoreboard objectives add arrows minecraft.used:minecraft.bow']) await server(command);
    console.log(`the world is ready after ${seconds()} s`);
    let bad = 0;
    for (const name of chosen) {
        const count = { won: 0, died: 0, failed: 0 };
        const lines = [];
        let disturbed = 0;
        for (let round = 0; round < times; round++) {
            part({ n: chosen.indexOf(name) * times + round + 1, of: chosen.length * times, name, about: `${aboutCase(name)}${times > 1 ? `, time ${round + 1} of ${times}` : ''}` });
            const focus_changes = (await status()).outside_focus.length;
            const before = await deaths();
            trace = [];
            let wrong = null, note = '';
            try {
                note = await SCENES[name](round) || '';
            } catch (error) {
                wrong = error.message;
            }
            const died = await deaths() > before;
            // the real mouse and keyboard are the owner's when the window gets the real focus, and that is no fault of the bot
            if ((wrong !== null || died) && disturbed < 5 && (await status()).outside_focus.length > focus_changes) {
                disturbed++;
                round--;
                continue;
            }
            const { nod: nodded, turns } = head(trace), { share, away } = gaze(trace);
            const health = body.state.health;
            if (died) count.died++;
            else if (wrong !== null) count.failed++;
            else if (!note.startsWith('not won')) count.won++;
            lines.push(`${died ? 'DIED' : wrong ? 'FAIL' : note.startsWith('not won') ? 'lost' : 'ok'} ${(trace.length / 20).toFixed(1)}s ${(trace.at(-1)?.strikes ?? 0) - (trace[0]?.strikes ?? 0)} blows hp${Math.round(health)} nod${nodded.toFixed(0)} turns${turns.toFixed(1)} on it${(share * 100).toFixed(0)}% away${away}`);
            if (wrong !== null || note) console.log(`      ${name} ${round + 1}: ${wrong ?? note}`);
            if (tracing) writeFileSync(path.join(game, `fight-${name.replaceAll(':', '-')}-${round + 1}.json`), JSON.stringify(trace));
            if (wrong !== null) await driver('screenshot', { name: `fight-${name.replaceAll(':', '-')}-${round + 1}.png` });
        }
        if (count.died || count.failed) bad++;
        checked(aboutCase(name), !count.died && !count.failed, `won ${count.won} of ${times}, died ${count.died}`);
        console.log(`${count.died || count.failed ? 'FAIL' : 'PASS'}  ${name}: won ${count.won} of ${times}, died ${count.died}  [${lines.join('; ')}]${disturbed ? `, ${disturbed} disturbed and done again` : ''} (${seconds()} s)`);
    }
    return bad;
}

async function play() {
    let bad = 1;
    try {
        bad = await main();
    } catch (error) {
        console.log('FAIL ', error.message);
    }
    endGame();
    killAll();
    await sleep(500);
    removeWorld();
    removeTemp();
    console.log(`${bad ? `${bad} cases FAILED` : 'All passed'}, ${seconds()} s`);
    process.exit(bad ? 1 : 0);
}

if (args.includes('--list')) {
    console.log(Object.keys(SCENES).join('\n'));
    process.exit(0);
}
play().catch(error => {
    console.error(error);
    process.exit(1);
});
