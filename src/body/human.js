/**
 * What a person's hands and eyes can do. Everything the bot does stays within these, and this is the place to tune them, but for looking around, which is in human_limits.json: the mod gets
 * them each time the bot takes control, so it need not be built again.
 */
export const HUMAN = Object.freeze({
    reaction_ms: 220, // from something showing to doing something about it
    turn_speed: [240, 400], // degrees a second at most. Another with each turn, between these
    turn_sharpness: [9, 13], // how briskly a turn starts and ends: about 2 / this is how many seconds the view is behind what moves
    clicks_per_second: 7,
    key_changes_per_second: 10,
});

const TICK_MS = 50;
/** The same in ticks, rounded up. */
export const REACTION_TICKS = Math.ceil(HUMAN.reaction_ms / TICK_MS);
export const KEY_TICKS = Math.ceil(1000 / HUMAN.key_changes_per_second / TICK_MS);
