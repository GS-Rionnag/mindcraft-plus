import { test } from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import { F, SCENES } from '../client/works_scenes.js';
import { priceTable } from '../../src/body/works/prices.js';
import { bestOf, made } from './helpers/works_world.js';

// What it would choose in the scenes of the film, with the whole scene known. The real client shows the rest: tests/client/works.js
for (const [name, { build, goal, back, hotbar, fits }] of Object.entries(SCENES)) test(`the scene ${name} gets the right choice`, () => {
    const low = [-50, F - 3, -8], blocks = made([101, 16, 49], (dx, dy, dz) => {
        const [x, y, z] = [low[0] + dx, low[1] + dy, low[2] + dz];
        const piece = build.findLast(({ x1, y1, z1, x2, y2, z2 }) => x >= x1 && x <= x2 && y >= y1 && y <= y2 && z >= z1 && z <= z2);
        return piece?.block ?? (y >= F ? 'air' : y === F - 1 ? 'grass_block' : 'dirt');
    });
    const place = ([x, y, z]) => ({ x: x + 0.5 - low[0], y: y + F - low[1], z: z + 0.5 - low[2] }), ends = [place([0, 0, 0]), place(goal)];
    const [start, to] = back ? ends.reverse() : ends, answer = bestOf(blocks, start, to, priceTable(hotbar)), around = bestOf(blocks, start, to, priceTable(hotbar), { jobs: false });
    const jobs = answer.jobs.map(job => ({ ...job, stand: job.stand.map((v, i) => v + low[i]) }));
    const text = `${Math.round(answer.ticks)} ticks, round ${Math.round(around.ticks)}: ${JSON.stringify(jobs)}`;
    if (process.env.SHOW) console.log(name, text);
    assert.ok(fits(jobs, 0), text);
});
