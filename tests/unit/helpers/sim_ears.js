// What the mod makes of a sound, as Heard.java has it. client-mod/src/test/resources/heard.json holds both to the same.

const sine = (degrees) => Math.sin(degrees * Math.PI / 180);

/**
 * @param {number[]} way - from the eye to the sound, in blocks.
 * @returns {{side: string, away: (string|undefined)} | null} null when it is not heard.
 */
export function hears([x, y, z], yaw, volume, range) {
    const blocks = Math.hypot(x, y, z);
    if (range === Infinity || !(blocks < range) || !(Math.min(volume, 1) * (1 - blocks / range) >= 0.03)) return null;
    const right = blocks === 0 ? 0 : (-x * Math.cos(yaw * Math.PI / 180) - z * sine(yaw)) / blocks;
    const way = right > 0 ? 'right' : 'left', off = Math.abs(right);
    const side = off <= sine(10) ? 'middle' : off <= sine(45) ? `bit ${way}` : way;
    return range > 24 ? { side } : { side, away: blocks <= 5 ? 'near' : blocks <= 11 ? 'mid' : 'far' };
}
