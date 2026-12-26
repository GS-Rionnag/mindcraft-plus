/** Random numbers from 0 to 1, the same ones for the same seed. */
export function random(seed) {
    let a = seed >>> 0;
    const next = () => {
        a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    next.copy = () => random(a); // the same numbers from here on
    return next;
}

/** One from the bell curve with a spread of 1. */
export const normal = (chance) => Math.sqrt(-2 * Math.log(1 - chance())) * Math.cos(2 * Math.PI * chance());
