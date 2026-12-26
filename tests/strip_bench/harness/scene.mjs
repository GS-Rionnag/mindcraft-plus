// One scene for a test, with the repository's own SimBody: steps of one block along a slanting line, a trench one wide and 12 deep at the foot of each.
// node harness/scene.mjs <version> <up|down> <every> <angle> [show]
const [version, way, every, angle, show] = process.argv.slice(2);
const { SimBody, SimWorld } = await import(`../${version}/tests/unit/helpers/sim_body.js`);
const { travel } = await import(`../${version}/src/body/skills/travel.js`);
let think = 0; performance.now = () => think += 0.2;
const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180), sign = way === 'up' ? 1 : -1;
const level = (x, z) => 110 + sign * Math.max(0, Math.floor((z * c + x * s - 4) / every + 1));
const foot = (x, z) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => level(x + dx, z + dz) === level(x, z) + 1);
const hole = (x, z) => foot(x, z) && Math.hypot(x, z) > 3;
let fell = 0, n = 0, got = 0; const at = [];
for (const x of [0.2, 0.35, 0.5, 0.65, 0.8]) for (const z of [0.2, 0.5, 0.8]) for (const [gx, gz] of [[0, 30], [8, 30], [-8, 30]]) {
    const goal = [gx, gz]; while (hole(...goal)) goal[1]++;
    const body = new SimBody(new SimWorld((x, z) => hole(x, z) ? level(x, z) - 12 : level(x, z)), { x, y: 111, z, pitch: 10 });
    let left = 900, down = null;
    body.on_tick = () => { const st = body.state; if (!down && st && st.y < level(Math.floor(st.x), Math.floor(st.z)) - 1.5) down = body.trace.length; };
    const ctx = { body, check() {}, nextState: () => left-- > 0 && !down ? body.nextState() : Promise.reject(new Error('enough')) };
    await body.takeControl();
    try { if (!(await travel(ctx, () => ({ x: goal[0] + 0.5, y: level(...goal) + 1, z: goal[1] + 0.5, radius: 1 }))).reason) got++; } catch (e) { if (e.message !== 'enough') throw e; }
    body.stop(); n++;
    if (down) { fell++; at.push(`${x},${z}>${gx}`); }
}
console.log(version.padEnd(5), way, `every ${every} at ${angle} degrees: fell in ${fell} of ${n}, got there ${got}`, show ? at.join(' ') : '');
