// Going from A to B: plays the same routes with several ways of walking, several games at once, and writes a table.
//
//   node tests/client/go_to/run.js --games 4 --times 3                            all routes but those of the exam, all ways
//   node tests/remote/remote.mjs --games 4 -- node tests/client/go_to/run.js --games 4 --times 3      the same on the other machine
//     --ways main,calm      only these, see ways.js              --routes 'meadow|tunnel'   routes whose name or kind fits this
//     --exam                only the routes kept for the exam    --out name                 results/go-to/<name>.json and .md
//     --all                 those too that were kept for an exam that is over
//     --film                films each walk too, into results/go-to/films/<route>/<way>, for film.js. Three games at most
//     --seed 5              the luck of the styles, else another one for each walk

import { fork } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { slotsFor } from '../courses/lib/games.js';
import { buildClient } from '../lib/build.js';
import { root } from '../lib/places.js';
import { byRoute, markdown, table } from './measure.js';
import { ROUTES } from './routes.js';
import { WAYS } from './ways.js';

const argv = yargs(hideBin(process.argv)).option('games', { type: 'number', default: 1 }).option('times', { type: 'number', default: 1 })
    .option('ways', { type: 'string', default: Object.keys(WAYS).join() }).option('routes', { type: 'string', default: '' }).option('exam', { type: 'boolean', default: false })
    .option('all', { type: 'boolean', default: false }).option('film', { type: 'boolean', default: false }).option('out', { type: 'string', default: 'last' }).option('seed', { type: 'number' }).strict().parse();
const RESULTS = path.join(root, 'results/go-to');
const TRIES = 2;

const slug = (name) => name.toLowerCase().replaceAll(' ', '-');

function jobsOf() {
    const ways = argv.ways.split(','), fits = new RegExp(argv.routes, 'i');
    const routes = ROUTES.filter(({ exam, name, kind }) => (argv.all || !!exam === argv.exam) && (fits.test(name) || fits.test(kind)));
    // the ways take turns, so that a busy minute of the machine harms none more than the others
    const jobs = Array.from({ length: argv.times }, (_, time) => routes.flatMap(({ name, seed }) => ways.map((_, i) => {
        const way = ways[(i + time) % ways.length];
        return { route: name, world: seed, way, time, seed: argv.seed, tries: 0, ...argv.film && { film: path.join(RESULTS, 'films', slug(name), argv.times > 1 ? `${way}-${time}` : way) } };
    }))).flat();
    return { ways, jobs: jobs.map((job, i) => ({ ...job, n: i + 1, of: jobs.length })) };
}

/** The next walk for a game: in the world it has open if there is one, else in one that no other game has. */
function take(waiting, lane, lanes) {
    let i = waiting.findIndex(job => job.world === lane.world);
    if (i < 0) i = waiting.findIndex(job => !lanes.some(other => other !== lane && other.world === job.world));
    if (i < 0) i = 0;
    return waiting.splice(i, 1)[0];
}

function play(lane, job) {
    return new Promise(resolve => {
        const child = lane.child ??= fork(fileURLToPath(new URL('game.js', import.meta.url)), [], { env: { ...process.env, CLIENT_TEST_SLOT: String(lane.slot) } });
        const done = (result) => {
            child.removeAllListeners();
            resolve(result);
        };
        child.once('message', done);
        child.once('exit', () => {
            lane.child = null;
            done({ row: { route: job.route, way: job.way, time: job.time, error: 'the game ended' } });
        });
        lane.world = job.world;
        child.send(job);
    });
}

async function main() {
    const { ways, jobs } = jobsOf(), waiting = [...jobs], rows = [], walks = [];
    await buildClient();
    mkdirSync(RESULTS, { recursive: true });
    const lanes = slotsFor(argv.games, Number(process.env.CLIENT_TEST_SLOT ?? 0)).map(slot => ({ slot, child: null, world: null }));
    await Promise.all(lanes.map(async (lane) => {
        while (waiting.length) {
            const job = take(waiting, lane, lanes), { row, ticks, states } = await play(lane, job);
            if (row.error) {
                console.log(`${job.route}, ${job.way}: ${row.error}`);
                lane.child?.send(null); // with a new game
                await new Promise(resolve => { lane.child ? lane.child.once('exit', resolve) : resolve(); });
                Object.assign(lane, { child: null, world: null });
                if (++job.tries < TRIES) {
                    waiting.push(job);
                    continue;
                }
            } else console.log(`${row.route.padEnd(36)} ${row.way.padEnd(8)} ${row.arrived ? `${row.seconds.toFixed(1)} s` : 'NOT THERE'}, hurt ${row.hurt}, turned ${row.turning.toFixed(0)}, small ${row.small.toFixed(0)}, eyes ${row.eyes.toFixed(0)}, stood ${row.stood.toFixed(1)} s, swings ${row.swings.toFixed(1)}, ticks ${row.late} ms${row.arrived ? '' : `: ${row.message}`}${row.calm.map(({ there, why, thinking }) => ` [${there ? 'there' : why}${thinking ? ` ${thinking.ticks}/${thinking.late} late, ${thinking.middle?.toFixed(0)} ms` : ''}]`).join('')}`);
            rows.push(row);
            if (ticks) walks.push({ route: row.route, way: row.way, time: row.time, seed: row.seed, ticks, states });
        }
        await new Promise(resolve => {
            if (!lane.child) return resolve();
            lane.child.once('exit', resolve);
            lane.child.send(null);
        });
    }));
    const good = rows.filter(row => !row.error), text = `${markdown(table(good, ways))}\n\n${markdown(byRoute(good, ways))}\n`;
    writeFileSync(path.join(RESULTS, `${argv.out}.json`), JSON.stringify(rows, null, 1));
    writeFileSync(path.join(RESULTS, `${argv.out}.md`), text);
    writeFileSync(path.join(RESULTS, `${argv.out}.walks.json.gz`), gzipSync(JSON.stringify(walks)));
    console.log(`\n${text}\n${rows.length - good.length} walks could not be played`);
}

main().then(() => process.exit(0), error => {
    console.error(error);
    process.exit(1);
});
