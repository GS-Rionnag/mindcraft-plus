/**
 * Which part of a creature's body a blow goes to: its middle, a little different for each blow. Take it once for a blow, or the
 * crosshair would wander while it lasts. HitPoint.java finds the shortest way there.
 * @param {Object} hands - the person of human_limits.json.
 * @param {function(): number} [random] - from 0 to 1.
 * @returns {{from: number, to: number, width: number}} parts of the hitbox: of its height, from the feet up, and of its width.
 */
export function hitPart(hands, random = Math.random) {
    const height = (random() * 2 - 1) * hands.hit_height_varies;
    const width = (random() * 2 - 1) * hands.hit_width_varies;
    return { from: (hands.hit_height_from + height) / 100, to: (hands.hit_height_to + height) / 100, width: (hands.hit_width + width) / 100 };
}
