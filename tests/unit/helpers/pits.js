import { SimWorld } from './sim_body.js';
import { random } from './flooded.js';

/**
 * Hills full of pits eleven blocks deep, and something to look for that is buried, so that it searches for long.
 * @returns {{world, start, goal: number[]}}
 */
export function pits(seed) {
    const { next, between } = random(seed);
    const [a, b, c] = [next() * 6, next() * 6, next() * 6];
    const height = (x, z) => 68 + Math.round(2.2 * Math.sin(x / 6 + a) + 2 * Math.sin(z / 5 + b) + 1.2 * Math.sin((x + z) / 4 + c));
    const holes = new Set();
    for (let x = -60; x <= 60; x += 6) {
        for (let z = -60; z <= 60; z += 6) {
            if (Math.hypot(x, z) < 4) continue;
            const from = [x + between(0, 3), z + between(0, 3)], size = [between(1, 3), between(1, 3)];
            for (let i = 0; i < size[0]; i++) for (let j = 0; j < size[1]; j++) holes.add(`${from[0] + i},${from[1] + j}`);
        }
    }
    const angle = next() * 2 * Math.PI, far = between(14, 30);
    const goal = [Math.round(far * Math.cos(angle)), Math.round(far * Math.sin(angle))];
    return {
        world: new SimWorld((x, z) => height(x, z) - (holes.has(`${x},${z}`) ? 11 : 0)),
        start: { y: height(0, 0) + 1, yaw: next() * 360 - 180 },
        goal: [goal[0], height(...goal) - 6, goal[1]],
    };
}
