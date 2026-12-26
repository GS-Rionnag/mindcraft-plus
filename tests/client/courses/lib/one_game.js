// One test client and the bots that take turns in it.

import { voxelize } from '../../../challenges/lib/cell.js';
import { setupScoreboard } from '../../../challenges/lib/job.js';
import { killAll, sleep } from '../../lib/checks.js';
import * as client from '../../lib/game.js';
import { removeTemp } from '../../lib/places.js';
import { startRelay } from '../../lib/relay.js';
import { Candidate, MAX_BOTS } from './candidate.js';
import { play, world_console } from './play.js';

// it does not pause without the focus, draws as fast when nobody touches it, and is bright enough in a mine for a picture
export const GAME_OPTIONS = ['pauseOnLostFocus:false', 'inactivityFpsLimit:"minimized"', 'gamma:1.0'];

// as tests/challenges/courses/run.js sets them
const RULES = { spawn_mobs: false, advance_time: false, advance_weather: false, random_tick_speed: 0, immediate_respawn: true, keep_inventory: true,
    mob_griefing: true, spawn_phantoms: false, spawn_wandering_traders: false, spawn_patrols: false };

async function setUpWorld(settings, tick_rate) {
    const problems = [];
    const run = async (command) => {
        const reply = await world_console.run(command);
        if (/^(Unknown|Incorrect|Invalid|Expected)/.test(reply)) problems.push(`${command}: ${reply}`);
    };
    for (const [rule, value] of Object.entries({ ...RULES, mob_griefing: settings.mob_griefing })) await run(`gamerule ${rule} ${value}`);
    for (const command of ['weather clear', `tick rate ${tick_rate}`]) await run(command);
    await setupScoreboard(world_console);
    if (problems.length) throw new Error(`The world could not be set up: ${problems.join('; ')}`);
}

export class OneGame {
    /** @param {{patience, tick_rate, bots}} options - bots is how many are kept up at once. */
    constructor(options) {
        this.options = { ...options, bots: Math.min(options.bots, MAX_BOTS) };
        this.mod = null; // the one the game runs with now
        this.bots = []; // those that are up, the last one used at the end
        this.known = new Map(); // every candidate it played
        startRelay();
    }

    /** The bot of a candidate, with ports that no other has that is up. */
    async botOf(code) {
        let bot = this.known.get(code.name);
        if (!bot) this.known.set(code.name, bot = new Candidate(code, 0, { patience: this.options.patience }));
        if (this.bots.includes(bot)) {
            this.bots.splice(this.bots.indexOf(bot), 1);
        } else {
            while (this.bots.length >= this.options.bots) await this.bots.shift().stop();
            bot.sitAt([...Array(MAX_BOTS).keys()].find(place => !this.bots.some(other => other.place === place)));
        }
        this.bots.push(bot);
        return bot;
    }

    /** Has the game run with the mod of a candidate. */
    async gameWith({ origin, start }, settings) {
        if (this.mod === origin.mod && client.gameRuns()) return;
        if (this.mod) await client.stopGame();
        this.mod = null;
        try {
            await client.startGame({ options: GAME_OPTIONS, ...start });
            await client.newWorld();
            await setUpWorld(settings, this.options.tick_rate);
            this.mod = origin.mod;
        } catch (error) {
            await client.stopGame();
            throw new Error(`the game did not start with its mod: ${error.message}`);
        }
    }

    /** @returns what play() does, with start_failed, game_lost or bot_failed when that is what went wrong. */
    async play({ code, course, repeat, settings }) {
        const failed = (error, more) => ({ row: { candidate: code.name, course: course.name, repeat, error: error.message, seconds: 0 }, trace: [], reports: [], ticks: [], pictures: [], ...more });
        try {
            await this.gameWith(code, settings);
        } catch (error) {
            return failed(error, { start_failed: true });
        }
        let result;
        const bot = await this.botOf(code);
        try {
            await world_console.run(`difficulty ${course.difficulty ?? settings.difficulty}`);
            await world_console.run(`time set ${course.time ?? settings.time}`);
            result = await play({ course, candidate: bot, repeat, template: voxelize(course), tick_rate: this.options.tick_rate });
        } catch (error) {
            result = failed(error);
        }
        return { ...result, game_lost: !client.gameRuns(), bot_failed: bot.failed_starts >= 2 };
    }

    /** What each candidate wrote. */
    async close() {
        for (const bot of this.bots) await bot.stop();
        const logs = Object.fromEntries([...this.known].map(([name, { log }]) => [name, log]));
        client.endGame();
        killAll();
        await sleep(500);
        client.removeWorld();
        removeTemp();
        return logs;
    }
}
