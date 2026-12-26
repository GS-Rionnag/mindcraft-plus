import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Aside } from '../../src/body/skills/aside.js';
import { SimWorld } from './helpers/sim_body.js';

const ME = { x: 0.5, y: 64, z: 0.5 }, TO = { x: 0.5, z: 30.5 }, SPEED = 0.28;
const flat = () => new SimWorld();

/** Where it heads for past a creature at x, z, in a world that it has all seen, or has not where unseen says. */
function heads(world, [x, z], { room = 3, unseen = () => false, aside } = {}) {
    const memory = { entity: () => ({ id: 1, x, y: 64, z, seen_at: Date.now() }) };
    aside ??= new Aside({ get: (bx, by, bz) => unseen(bx, by, bz) ? undefined : world.kind(bx, by, bz).seen }, memory);
    return aside.point(ME, TO, SPEED, [{ id: 1, room }]);
}

test('passes on the side that is nearer, as far away as was asked for', () => {
    const [left, right] = [heads(flat(), [-0.5, 12.5]), heads(flat(), [1.5, 12.5])]; // x grows to the left of someone who looks south
    assert.ok(left.x > 2.4 && left.x < 3.2, `${left.x}`);
    assert.ok(right.x < -1.4 && right.x > -2.2, `${right.x}`);
    assert.ok(Math.abs(left.z - 12.5) < 1);
});

test('goes straight on past what is far enough away, behind it or beyond the end', () => {
    for (const at of [[4.5, 12.5], [0.5, -3], [0.5, 33.5], [0.5, 20.5]]) assert.equal(heads(flat(), at), null, String(at));
});

test('never over ground that is a drop, hurts or was not seen: the other side then, or straight on', () => {
    const [here, there] = [(x) => x > 0, (x) => x < 0];
    const drop = (where) => new SimWorld((x) => where(x) ? 50 : 63);
    assert.ok(heads(drop(here), [-0.5, 12.5]).x < 0.5);
    assert.equal(heads(drop((x) => here(x) || there(x)), [-0.5, 12.5]), null);
    const lava = flat();
    lava.fill(2, 63, -5, 6, 63, 35, 'lava');
    assert.ok(heads(lava, [-0.5, 12.5]).x < 1.8);
    // what was not seen may still come in view on the way there, until it is near
    assert.equal(heads(flat(), [-0.5, 12.5], { unseen: here }), null);
    assert.ok(heads(flat(), [-0.5, 5.5], { unseen: here }).x < 0.5);
});

test('does not begin steeper than a run allows, and keeps the side it chose', () => {
    const near = heads(flat(), [0.4, 2.5]);
    assert.ok(Math.abs(near.x - 0.5) <= 0.7 * (near.z - 0.5) + 1e-6);
    let x = 0.6;
    const memory = { entity: () => ({ id: 1, x, y: 64, z: 12.5, seen_at: Date.now() }) };
    const aside = new Aside({ get: (bx, by, bz) => flat().kind(bx, by, bz).seen }, memory);
    const side = Math.sign(aside.point(ME, TO, SPEED, [{ id: 1, room: 3 }]).x - 0.5);
    x = 0.4; // which alone would be a reason for the other side
    assert.equal(Math.sign(aside.point(ME, TO, SPEED, [{ id: 1, room: 3 }]).x - 0.5), side);
});

test('with little space it passes closer, but never heads for the creature itself', () => {
    for (const edge of [3, 4, 5, 6]) { // the far side ends there, and nothing was seen on the near one
        const to = heads(flat(), [2.5, 12.5], { unseen: (x) => x < 0 || x > edge });
        if (to) assert.ok(Math.abs(to.x - 2.5) >= 1.4, `${to.x} with free ground to ${edge}`);
    }
});

test('the ground beyond the creature may come in view later, and close by it does not run across in front', () => {
    const later = heads(flat(), [2.5, 12.5], { unseen: (x, y, z) => z > 13 });
    assert.ok(later.x < 0.5, `${later?.x}`);
    // the nearer side ends in a drop, and there is no time left for the other one
    const drop = new SimWorld((x) => x < 0 ? 50 : 63);
    assert.ok(!(heads(drop, [1.5, 5])?.x > 0.5));
    assert.ok(heads(drop, [1.5, 12.5]).x > 2.5);
});
