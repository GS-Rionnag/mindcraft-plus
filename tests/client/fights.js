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
import { ClientModes, Reflexes } from '../../src/body/reflexes.js';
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
/** A task that does nothing, for so many seconds. */
async function stay(ctx, { seconds: time }) {
    for (let i = 0; i < time * 20; i++) await ctx.nextState();
}
const modes = new ClientModes();
const runner = new TaskRunner(body, { ...TASKS, stay: { run: stay } }, new Reflexes(body, modes));
const told = []; // what reflexes did between tasks
runner.on('reflex', text => told.push(text));
let trace = [];
body.on('state', state => { if (body.has_control) trace.push(state); });

const G = -60;
const ask = async (command) => (await driver('console', { command })).text;
const run = (name, params) => {
    runner.allow();
    return runner.run(name, /^(attack|hitOnce|shoot|raiseShield)$/.test(name) ? { min_health: 6, ...params } : params);
};
const FASTER = 5;
/** Dusk, after which the time goes on. */
async function night() {
    await server('time set 13000');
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
    return server(`summon ${kind} ${x.toFixed(2)} ${G} ${z.toFixed(2)} {${NBT[kind] ?? ''}${extra}PersistenceRequired:1b,Tags:["${extra ? 'other' : 'foe'}"],equipment:{${EQUIPMENT[kind]?.() ?? ''}}}`);
}
const left = async (kind) => Number(/\d+/.exec(await ask(`execute if entity @e[type=${kind},tag=foe]`))?.[0] ?? 0);
const deaths = async () => Number(/has (\d+)/.exec(await ask('scoreboard players get @p deaths'))?.[1] ?? 0);

const KIT = {
    sword: ['item replace entity @p hotbar.0 with iron_sword'],
    shield: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p weapon.offhand with shield'],
    bow: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p hotbar.1 with bow', 'item replace entity @p inventory.0 with arrow 64'],
    crossbow: ['item replace entity @p hotbar.0 with iron_sword', 'item replace entity @p hotbar.1 with crossbow', 'item replace entity @p inventory.0 with arrow 64'],
    fists: [],
    bucket: ['item replace entity @p hotbar.2 with water_bucket'],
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

async function reset({ when = 'night', kit = 'sword', health = 20 }) {
    await calm();
    for (const { name } of modes.getList()) modes.setOn(name, true);
    told.length = 0;
    for (const command of ['kill @e[type=!player]', 'clear @p', 'effect clear @p', `tp @p 0.5 ${G} 0.5 0 0`, `fill -30 ${G} -30 30 ${G + 8} 30 air`, `fill -30 ${G - 1} -30 30 ${G - 1} 30 grass_block`,
        'tick rate 20', 'gamerule advance_time false', `time set ${when === 'day' ? 'noon' : 'midnight'}`, 'effect give @p instant_health 1 20', 'effect give @p saturation 1 20', ...KIT[kit]]) await server(command);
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
    if (!alive !== (end === 'done')) return `not won: ${message}`;
    return end === 'done' ? '' : `not won: ${message}`;
}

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
        await sleep(300);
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
        const zombie = body.memory.entities.find(({ type: kind }) => kind === 'zombie');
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
    async spare() {
        await reset({});
        await summon('villager', 1.5, 4, 'NoAI:1b,');
        await summon('wolf', -0.5, 4, 'Sitting:1b,Owner:[I;0,0,0,1],');
        await summon('iron_golem', -4, 6, 'NoAI:1b,');
        await summon('zombie', 3, 5, 'NoAI:1b,CustomName:"Bob",');
        const health_of = async (kind) => Number(/data: ([\d.]+)f/.exec(await ask(`data get entity @e[type=${kind},tag=other,limit=1] Health`))?.[1] ?? 0);
        const before = [];
        for (const kind of ['villager', 'wolf', 'iron_golem', 'zombie']) before.push([kind, await health_of(kind)]);
        if (before.some(([, health]) => !health)) throw new Error(`not all are there: ${before}`);
        await summon('zombie', near(-3, 3), 9);
        const result = await fight('zombie', 1);
        for (const [kind, health] of before) {
            const has = await health_of(kind);
            if (has < health) throw new Error(`the ${kind} to spare has ${has} of ${health} health`);
        }
        return result;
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
        const arrows = async () => Number(/has (\d+) entity/.exec(await ask('execute if entity @e[type=arrow]'))?.[1] ?? 0);
        const flying = await arrows();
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
        if (kit === 'bow' && await arrows() > flying) throw new Error(`an arrow left the bow after ${hand}`);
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
        const task = run('goTo', { target: { block_loc: [12, G, 20] }, closeness: 2 });
        await until('it to walk', () => runner.current && body.state.z > 1.5, 10);
        await server(`tp @p ${near(-1, 1).toFixed(1)} ${G - 1} 8`);
        const { status: end, message } = await task;
        if (body.state.in_lava || !/lava/.test(message)) throw new Error(`${end}: ${message}`);
        return `${end}, health ${Math.round(body.state.health)}: ${message}`;
    },
    /** At the bottom of a pool, once open and once with a lid that has one hole: up for air before it runs out. */
    async air(round) {
        await reset({ kit: 'fists' });
        await server(`fill -4 ${G - 1} 4 4 ${G + 7} 12 glass`);
        await server(`fill -3 ${G} 5 3 ${G + 6} 11 water`);
        await server(`fill -4 ${G + 7} 4 4 ${G + 7} 12 ${round % 2 ? 'glass' : 'air'}`);
        if (round % 2) await server(`setblock 3 ${G + 7} 11 air`);
        await server(`tp @p 0.5 ${G} 8 0 20`);
        await sleep(300);
        const least = () => Math.min(...trace.map(({ air }) => air));
        const { status: end, message } = await run('stay', { seconds: 25 });
        if (!/came up to breathe/.test(message) || least() <= 0 || body.state.health < 20) throw new Error(`${end}, air ${least()} at least: ${message}`);
        return `${round % 2 ? 'lid' : 'open'}: ${least()} of 300 air at least`;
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
    /** Two zombies come while it digs: it goes on after the fight, and gets as many as it was asked for and no more. */
    async dig() {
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
    /** From dusk to morning in a hole, with zombies, a skeleton, a spider and a creeper about. The time runs FASTER times as fast, for them too. */
    async shelter() {
        await reset({ kit: 'fists' });
        await night();
        const task = run('takeShelter', {});
        await until('the lid', () => runner.current?.log.some(line => /over your head/.test(line)) || !runner.current, 60);
        for (const [kind, x, z] of [['zombie', 6, 6], ['zombie', -6, 6], ['skeleton', 8, -5], ['spider', -5, -6], ['creeper', 5, 9]]) await summon(kind, x, z);
        const { health } = body.state;
        await server(`tick rate ${20 * FASTER}`);
        await sleep(3000);
        await driver('screenshot', { name: 'shelter.png' });
        await until('the morning', () => body.time < 2000 || !runner.current, 700 / FASTER);
        await server('tick rate 20');
        await server('kill @e[type=!player,type=!item]'); // what does not burn by day is another case
        const { status: end, message } = await task;
        const holes = Number(/\d+/.exec(await ask(`execute if blocks -10 ${G - 3} -10 10 ${G - 1} 10 100 ${G - 3} 100 all`))?.[0] ?? 0);
        if (end !== 'done' || body.state.health < health) throw new Error(`${end}, health ${health} to ${body.state.health}: ${message}`);
        return `health ${Math.round(body.state.health)}, ${holes ? 'level again' : 'the ground is not as before (grass is dirt)'}. ${message.replaceAll('\n', ' ')}`;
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

const MAIN = Object.keys(SCENES).filter(name => !/:(shield|bow|crossbow|bucket)$/.test(name));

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
        'gamerule immediate_respawn true', 'gamerule keep_inventory true', 'weather clear', 'scoreboard objectives add deaths deathCount']) await server(command);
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
