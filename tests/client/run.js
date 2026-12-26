// Plays in a real Minecraft client, with the real agent, the mock model and a real MCP client.
//
// Usage: npm run test:client                  every topic, but not those that need the computer's focus
//        npm run test:client -- walk look     only these
//        npm run test:client -- --list        the names of all topics
//
// It starts a development client in client-mod/run/dev, offline, with a new flat world, and mindcraft with body
// "client". A second mod in that client (client-mod/src/dev) plays the owner. Between the mod and mindcraft sits a relay
// that keeps everything the mod sends, so that the test can tell what left the client. It joins no server, uses no
// account and no LLM, and gives no input to the operating system.
//
// To add a test, add a file to topics/. It exports run(), and if it needs them:
//   about    what the bot tries to do in one plain sentence, for the page that shows running tests (tests/wall/README.md)
//   tool     true if it checks a tool or the owner taking over, and not how the bot plays. The page leaves it out until asked
//   rules    what the mock model answers, see src/models/mock.js. Every topic's rules are in one list, so match words no
//            other topic uses
//   scene    commands that build what it needs, after the world was put back to lib/scene.js
//   order    a number: higher runs later, 50 if not given. Only for a topic that spoils something for the others
//   manual   true if it runs only when named
//   window   true if it needs a real window, and the focus of the computer for it
//   shows_ore  true if the bot gets to see diamond ore in it. In all others the mod may not send a word of it, since the
//            scene has some behind a wall
// Each topic gets the scene anew, with the player at 0.5 -60 0.5 looking south, the bot stopped and the window focused.

import { readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { agent, connected, openPage, startAgent } from './lib/agent.js';
import { check, count, killAll, seconds, sleep, until } from './lib/checks.js';
import { driver, endGame, newWorld, pace, removeWorld, startGame, status, took, windowless } from './lib/game.js';
import { closeApps } from './lib/outside.js';
import { game, removeTemp } from './lib/places.js';
import { relay, startRelay } from './lib/relay.js';
import { SCENE_RULES, resetScene } from './lib/scene.js';
import { about, part } from './lib/wall.js';

const folder = path.join(path.dirname(fileURLToPath(import.meta.url)), 'topics');

async function topics(names) {
    const all = [];
    for (const file of readdirSync(folder).filter(file => file.endsWith('.js')).sort()) {
        const topic = await import(pathToFileURL(path.join(folder, file)).href);
        all.push({ order: 50, rules: [], scene: [], manual: false, window: false, shows_ore: false, ...topic, name: file.slice(0, -3) });
    }
    if (process.argv.includes('--list')) {
        for (const { name, manual } of all) console.log(name + (manual ? '  (only when named)' : ''));
        process.exit(0);
    }
    const unknown = names.filter(name => !all.some(topic => topic.name === name));
    if (unknown.length) {
        console.error(`No such topic: ${unknown.join(', ')}. There are: ${all.map(({ name }) => name).join(', ')}`);
        process.exit(2);
    }
    const with_window = names.filter(name => all.find(topic => topic.name === name).window);
    if (windowless && with_window.length) {
        console.error(`Only with a window, which CLIENT_TEST_WINDOW=1 gives the game: ${with_window.join(', ')}`);
        process.exit(2);
    }
    return all.filter(({ name, manual }) => names.length ? names.includes(name) : !manual).sort((a, b) => a.order - b.order);
}

function failed(error) {
    count.failures++;
    console.log('FAIL ', error.message);
    return Promise.race([status(), sleep(2000)]).then(now => console.log('     ', JSON.stringify(now)), () => {});
}

async function main(chosen) {
    about(chosen.length === 1 ? chosen[0].about : `The bot plays in the real game, on ${chosen.length} subjects one after the other`);
    startRelay();
    startAgent([...chosen.flatMap(topic => topic.rules), ...SCENE_RULES]);
    await startGame();
    if (!windowless) check('the window opened without taking focus', !(await status()).really_focused);
    await newWorld();
    await connected();
    await openPage();
    console.log(`      started ${windowless ? 'without a window' : 'with a window'} in ${seconds()} s: ${Object.entries(took).map(([what, time]) => `${what} ${time.toFixed(1)}`).join(', ')}`);
    await driver('pace'); // forgets the start
    const leaks = [];
    let from = 0;
    for (const [i, topic] of chosen.entries()) {
        part({ n: i + 1, of: chosen.length, name: topic.name.replaceAll('_', ' '), about: topic.about });
        await resetScene(topic.scene);
        from ??= relay.from_mod.length; // the ore is behind its wall again
        const began = Date.now();
        try {
            await topic.run();
        } catch (error) { // the other topics can still be played
            await failed(error);
        }
        await closeApps();
        if (!topic.shows_ore && relay.from_mod.slice(from).some(({ text }) => text.includes('diamond_ore'))) leaks.push(topic.name);
        from = topic.shows_ore ? null : relay.from_mod.length;
        console.log(`      ${topic.name} took ${Math.round((Date.now() - began) / 1000)} s`);
    }
    check('in no other topic did the mod send a word of the ore behind the wall', !leaks.length, leaks.join(', '));
    console.log(`\n      ${await pace()}`);
    if (relay.view_ms.length) console.log(`      a look over the view took ${Math.min(...relay.view_ms)} to ${Math.max(...relay.view_ms)} ms`);
    const { said, outside_focus } = await status();
    if (outside_focus.length) console.log(`      someone else changed the focus of the window: ${outside_focus.join(', ')}`);
    check('nothing was said to the server', said.length === 0, said.join(' | '));
    agent.page.close();
}

async function run() {
    const chosen = await topics(process.argv.slice(2).filter(arg => arg !== '--list'));
    try {
        await main(chosen);
    } catch (error) {
        await failed(error);
    }
    endGame();
    writeFileSync(path.join(game, 'agent.log'), agent.runs.map(child => child.text).join('\n----\n'));
    killAll();
    await sleep(500);
    removeWorld();
    removeTemp();
    console.log(`\n${count.failures ? `${count.failures} FAILED` : 'All passed'}, ${count.checks} checks in ${seconds()} s. Screenshots: ${path.join(game, 'screenshots')}`);
    process.exit(count.failures ? 1 : 0);
}

run().catch(error => {
    console.error(error);
    process.exit(1);
});
