/** How far a value goes one way and back again at most: for the pitch, how much the head nods, in degrees. */
export function nod(values) {
    let most = 0;
    for (const way of [1, -1]) {
        let low = Infinity, there = 0; // the furthest it went up from its lowest so far
        for (const value of values.map(v => v * way)) {
            low = Math.min(low, value);
            there = Math.max(there, value - low);
            most = Math.max(most, Math.min(there, there - (value - low)));
        }
    }
    return most;
}
