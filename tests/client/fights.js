// Fights in a real client in survival on normal difficulty, with the skills but no agent, and tells for each case how often it won and died.
//
// Usage: node tests/client/fights.js [--times 5] [--trace] [case ...]
//        node tests/client/fights.js --list
//
// A case is a scene, or a creature with when and with what, such as zombie:night:sword. Whether the player died and the creature fell is
// the server's word, not the bot's. The exit code is 1 when the player died in a case, or a case did not go as it should.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { ClientBody } from '../../src/body/client_body.js';
import { ClientLink } from '../../src/body/client_link.js';
import { TASKS } from '../../src/body/skills/index.js';
import { TaskRunner } from '../../src/body/task_runner.js';
import { killAll, seconds, sleep, until } from './lib/checks.js';
import { KEY, driver, endGame, newWorld, press, release, removeWorld, server, startGame, status, type } from './lib/game.js';
import { nod } from './lib/nod.js';
import { RELAY_PORT, game, removeTemp, token } from './lib/places.js';

const args = process.argv.slice(2);
const tracing = args.includes('--trace') && args.splice(args.indexOf('--trace'), 1).length > 0;
const times = args.includes('--times') ? Number(args.splice(args.indexOf('--times'), 2)[1]) : 1;

const link = new ClientLink({ port: RELAY_PORT, token });
const body = new ClientBody(link);
const runner = new TaskRunner(body, TASKS);
let trace = [];
body.on('state', state => { if (body.has_control) trace.push(state); });

const G = -60;
const ask = async (command) => (await driver('console', { command })).text;
const run = (name, params) => {
    runner.allow();
    return runner.run(name, /^(attack|hitOnce|shoot|raiseShield)$/.test(name) ? { min_health: 6, ...params } : params);
};
/** From dusk, or later in the night, the time goes on. */
async function night(from = 13000) {
    await server(`time set ${from}`);
    await server('gamerule advance_time true');
    await sleep(300);
}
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
    shield: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p weapon.offhand with shield'],
    bow: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p hotbar.1 with bow', 'item replace entity @p inventory.0 with arrow 64'],
    crossbow: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p hotbar.1 with crossbow', 'item replace entity @p inventory.0 with arrow 64'],
    fists: [],
    miner: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p hotbar.1 with iron_pickaxe'],
};

async function calm() {
    // one that a round which ran out of time left behind
    if (runner.current) {
        const { done } = runner.current;
        runner.interrupt();
        await Promise.race([done, sleep(5000)]);
    }
    if (body.has_control) await body.releaseControl();
    await driver('focus_event', { focused: false });
    for (let i = 0; i < 3 && (await status()).screen; i++) {
        await press(KEY.ESCAPE);
        await release(KEY.ESCAPE);
        await sleep(60);
    }
}

async function reset({ when = 'night', kit = 'sword', health = 20 }) {
    await calm();
    for (const command of ['tick rate 20', 'gamerule advance_time false', 'kill @e[type=!player]', 'clear @p', 'effect clear @p', `tp @p 0.5 ${G} 0.5 0 0`, `fill -30 ${G} -30 30 ${G + 7} 30 air`, `fill -30 ${G - 1} -30 30 ${G - 1} 30 grass_block`,
        `time set ${when === 'day' ? 'noon' : 'midnight'}`, 'effect give @p instant_health 1 20', 'effect give @p saturation 1 20', ...KIT[kit]]) {
        // a fill that is too large does nothing, and says so only here
        const said = await ask(command);
        if (/too many|unknown|incorrect|invalid/i.test(said)) throw new Error(`${command}: ${said}`);
    }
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
    /** In a river one block deep, with a creeper. */
    async river_creeper() {
        await reset({});
        await river();
        await summon('creeper', near(-3, 3), 8);
        return fight('creeper', 1, { may_flee: true });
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
        const { message } = await run('collectBlocks', { type: 'stone', num: 5 }); // whether it finds all that drops is not for this scene
        if (before - await stones() < 5) throw new Error(`it did not dig on: ${message}`);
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
    // ---- the night ----

    /** A bed in sight, or every other time one it carries. The night goes by at its own speed: the server ends it when all sleep. */
    async bed(round) {
        await reset({});
        await night();
        const carried = round % 2 === 1;
        await server(carried ? 'item replace entity @p hotbar.4 with red_bed' : `setblock 4 ${G} 9 red_bed[facing=south,part=foot]`);
        if (!carried) await server(`setblock 4 ${G} 10 red_bed[facing=south,part=head]`);
        await sleep(300);
        const { status: end, message } = await run('goToBed', {});
        const now = await status();
        if (end !== 'done' || body.state.sleeping || now.screen || body.state.time > 1000) throw new Error(`${end} at ${body.state.time}, ${now.screen}: ${message}`);
        const has = (await body.inventory()).items.some(({ name }) => name === 'red_bed');
        if (carried && !has) throw new Error(`the bed is not back: ${message}`);
        return message.replaceAll('\n', ' ');
    },
    /** The owner's key while the bot lies in bed. */
    async bed_owner() {
        await reset({});
        await night();
        await server(`setblock 4 ${G} 9 red_bed[facing=south,part=foot]`);
        await server(`setblock 4 ${G} 10 red_bed[facing=south,part=head]`);
        const task = run('goToBed', {});
        await until('it to sleep', () => body.state.sleeping, 20);
        await driver('focus_event', { focused: true });
        await press(KEY.W);
        await release(KEY.W);
        await until('the owner to have control', async () => !(await status()).bot, 1);
        const { status: end } = await task;
        if (end !== 'interrupted' || (await status()).down.length) throw new Error(`${end}, held ${(await status()).down}`);
        return '';
    },
    async bed_by_day() {
        await reset({ when: 'day' });
        await server(`setblock 4 ${G} 9 red_bed[facing=south,part=foot]`);
        await server(`setblock 4 ${G} 10 red_bed[facing=south,part=head]`);
        const { status: end, message } = await run('goToBed', {});
        if (end !== 'failed' || !/only sleep at night/.test(message)) throw new Error(`${end}: ${message}`);
        return message;
    },
    /**
     * The last two minutes of the night in a hole, without a block at first, with zombies, a skeleton, a spider and a creeper about. No time
     * runs faster: under the ground the bot counts by the client's ticks, which would not.
     */
    async shelter(round, from = 22000) {
        await reset({ kit: 'fists' });
        // the holes of the round before, of which reset levels only the top
        await server(`fill -30 ${G - 3} -30 30 ${G - 2} 30 dirt`);
        // every other time the hotbar is full, and what it digs out goes into the bag
        if (round % 2) for (let i = 0; i < 9; i++) await server(`item replace entity @p hotbar.${i} with stick`);
        await night(from);
        const task = run('takeShelter', {});
        await until('the lid', () => runner.current?.log.some(line => /over your head/.test(line)) || !runner.current, 60);
        for (const [kind, x, z] of [['zombie', 6, 6], ['zombie', -6, 6], ['skeleton', 8, -5], ['spider', -5, -6], ['creeper', 5, 9]]) await summon(kind, x, z);
        const { health } = body.state;
        await sleep(3000);
        await driver('screenshot', { name: 'shelter.png' });
        await until('the morning', () => body.time < 2000 || !runner.current, (24200 - from) / 20 + 30);
        await server('kill @e[type=!player,type=!item]'); // what does not burn by day is another case
        const { status: end, message } = await task;
        const holes = Number(/\d+/.exec(await ask(`execute if blocks -10 ${G - 3} -10 10 ${G - 1} 10 100 ${G - 3} 100 all`))?.[0] ?? 0);
        if (end !== 'done' || body.state.health < health) throw new Error(`${end}, health ${health} to ${body.state.health}: ${message}`);
        return `health ${Math.round(body.state.health)}, ${holes ? 'level again' : 'the ground is not as before (grass is dirt)'}. ${message.replaceAll('\n', ' ')}`;
    },
    /** The same from dusk, ten minutes a round. */
    shelter_all_night(round) {
        return SCENES.shelter(round, 13000);
    },
};
for (const kind of ['zombie', 'skeleton', 'spider', 'creeper']) for (const when of ['day', 'night']) for (const kit of Object.keys(KIT))
    SCENES[`${kind}:${when}:${kit}`] = async () => {
        await reset({ when, kit });
        await summon(kind, ...around());
        return fight(kind, 1, { may_flee: true, .../bow$/.test(kit) && { task: 'shoot', when_near: 'fight' } });
    };

const MAIN = Object.keys(SCENES).filter(name => !/:(shield|bow|crossbow|miner)$|_all_night$/.test(name));

async function main() {
    const chosen = args.length ? args : MAIN;
    const unknown = chosen.filter(name => !SCENES[name]);
    if (unknown.length) throw new Error(`No such case: ${unknown}`);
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
            const { nod: nodded, turns } = head(trace);
            const health = body.state.health;
            if (died) count.died++;
            else if (wrong !== null) count.failed++;
            else if (!note.startsWith('not won')) count.won++;
            lines.push(`${died ? 'DIED' : wrong ? 'FAIL' : note.startsWith('not won') ? 'lost' : 'ok'} ${(trace.length / 20).toFixed(0)}s hp${Math.round(health)} nod${nodded.toFixed(0)} turns${turns.toFixed(1)}`);
            if (wrong !== null || note) console.log(`      ${name} ${round + 1}: ${wrong ?? note}`);
            if (tracing) writeFileSync(path.join(game, `fight-${name.replaceAll(':', '-')}-${round + 1}.json`), JSON.stringify(trace));
            if (wrong !== null) await driver('screenshot', { name: `fight-${name.replaceAll(':', '-')}-${round + 1}.png` });
        }
        if (count.died || count.failed) bad++;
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
