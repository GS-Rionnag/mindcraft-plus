import assert from 'node:assert/strict';
import test from 'node:test';
import { Gaze, onScreen, partOfScreen, wrap } from '../../src/body/gaze.js';
import { readLimits } from '../../src/body/practice/limits.js';

const { person } = readLimits();
const HALF = 51;
const middle = () => 0.5; // nothing varies

/** A gaze and a head that turns by step degrees in each state, in the origin with the eye at 0. */
function setup({ step = 0, random = middle, yaw = 0 } = {}) {
    const gaze = new Gaze(person, random);
    let at = yaw;
    const next = (by = step) => {
        at += by;
        gaze.state({ x: 0, eye: 0, z: 0, yaw: wrap(at), pitch: 0, half_view: HALF });
        return gaze;
    };
    return { gaze, next };
}

const towards = (yaw, away = 10) => ({ x: -Math.sin(yaw * Math.PI / 180) * away, y: 0, z: Math.cos(yaw * Math.PI / 180) * away });
/** States until something is so, 60 at most. */
const until = (next, is) => { for (let n = 1; n <= 60; n++) { next(); if (is()) return n; } return Infinity; };

test('something new on the screen is braked for first, then looked at, and known only after that', () => {
    const { gaze, next } = setup();
    next();
    gaze.tell('a', { point: towards(30) }, 'chest');
    const seen = { brakes: null, looked: null, known: null };
    for (let ms = 50; ms < 800; ms += 50) {
        next();
        if (gaze.brakeFor(20)) seen.brakes ??= ms;
        if (gaze.on) seen.looked ??= ms;
        if (gaze.known.length) seen.known ??= ms;
    }
    assert.ok(seen.brakes >= 150 && seen.brakes <= 200, `${seen.brakes}`);
    assert.ok(seen.looked >= 150 && seen.looked <= 200, `${seen.looked}`);
    assert.ok(seen.known >= 350 && seen.known <= 450, `${seen.known}`);
});

test('what was known to be there is looked at straight away', () => {
    const { gaze, next } = setup();
    next();
    gaze.tell('a', { point: towards(20) }, 'chest', true);
    const states = until(next, () => gaze.known.length);
    assert.ok(states >= 3 && states <= 5, `${states * 50} ms`);
});

test('what is told of late does not count as seen late', () => {
    const known = [0, 2, 4].map(late => {
        const { gaze, next } = setup({ step: 6, yaw: -90 });
        let n = 0;
        while (!onScreen({ x: 0, eye: 0, z: 0, yaw: -90 + n * 6, pitch: 0, half_view: HALF }, towards(20)) || n * 6 - 90 < 20 - HALF) { next(); n++; }
        for (let i = 0; i < late; i++) { next(); n++; }
        gaze.tell('a', { point: towards(20) }, 'chest');
        return n + until(next, () => gaze.known.length);
    });
    assert.ok(Math.max(...known) - Math.min(...known) <= 1, known.join(' '));
});

test('the times are added up and rounded once', () => {
    const errors = [];
    for (let step = 5; step < 12; step += 0.37) {
        const { gaze, next } = setup({ step, yaw: -100 });
        let n = 0;
        while (-100 + step * n < 40 - HALF) { next(); n++; }
        const came = (40 - HALF + 100) / step * 50; // ms, when it was at the edge
        gaze.tell('a', { point: towards(40) }, 'chest');
        let knows = null;
        for (; !gaze.known.length; n++) { next(); if (gaze.on) ({ knows } = gaze.on); }
        assert.ok(Math.abs(knows - (n * 50)) <= 25.001, `${knows} and ${n * 50}`);
        errors.push(knows - came);
    }
    // the eyes had not gone ahead, so they come from the other edge
    assert.ok(errors.every(ms => ms > 400 && ms < 480), errors.map(Math.round).join(' '));
});

test('others of a kind that is known are known with it, and those of another kind only one after the other', () => {
    const { gaze, next } = setup();
    next();
    for (let i = 0; i < 40; i++) gaze.tell(`chest ${i}`, { point: towards(i - 20, 8 + i) }, 'chest');
    gaze.tell('barrel', { point: towards(5) }, 'barrel');
    const first = until(next, () => gaze.known.length);
    assert.ok(first <= 9, `${first}`);
    assert.equal(gaze.known.filter(({ kind }) => kind === 'chest').length, first && 40);
    assert.ok(gaze.busy);
    const second = until(next, () => !gaze.busy);
    assert.ok(second >= 2 && second <= 6, `${second}`);
    gaze.tell('late', { point: towards(-30) }, 'chest');
    next();
    assert.ok(!gaze.busy);
});

test('with nothing to see they go to the side of the turn first, ride along there and jump ahead again', () => {
    const { gaze, next } = setup();
    const offs = [];
    for (let i = 0; i < 30; i++) {
        if (i === 2) gaze.way = 1;
        const yaw = Math.max(0, i - 5) * 11;
        next(i > 5 ? 11 : 0);
        offs.push(wrap(gaze.shown.yaw - wrap(yaw)));
    }
    const ahead = partOfScreen(HALF, person.eyes_ahead_percent / 100);
    assert.ok(Math.abs(offs[1]) < 1);
    assert.ok(offs[4] > ahead - 1, `they are not ahead of the head: ${offs}`);
    assert.ok(offs.slice(4).every(off => off > -3 && off <= ahead + 0.1), `${offs.map(Math.round)}`);
    const jumps = offs.slice(7).filter((off, i) => off > offs[6 + i] + 10).length;
    assert.ok(jumps >= 3 && jumps <= 5, `${jumps} jumps: ${offs.map(Math.round)}`);
});

test('what leaves the screen before it is known takes longer, and what is gone is forgotten', () => {
    const { gaze, next } = setup();
    next();
    gaze.tell('a', { point: towards(45) }, 'chest');
    for (let i = 0; i < 5; i++) next();
    assert.ok(gaze.on);
    for (let i = 0; i < 10; i++) next(-12);
    assert.equal(gaze.known.length, 0);
    assert.ok(!gaze.busy); // so that nobody waits for it
    assert.ok(gaze.brakeFor(20)); // but the head turns back
    gaze.drop('a');
    assert.equal(gaze.brakeFor(20), null);
    assert.equal(gaze.on, null);
});
