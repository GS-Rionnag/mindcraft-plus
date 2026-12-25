// What a human hand can do, which every tape the learner tries has to respect. One tick is 50 ms.
//
// What the fingers can do is said in human_limits.json at the top of the repository and nowhere else: the owner tunes it
// there, for the bot and for the lab. It says nothing about the view and about seeing, so those limits are here.

import { readFileSync } from 'node:fs';

export const TICK_MS = 50;

const { person } = JSON.parse(readFileSync(new URL('../../../human_limits.json', import.meta.url), 'utf8'));
const ticks = (ms) => Math.max(1, Math.ceil(ms / TICK_MS - 0.001));

export const LIMITS = {
    // Shortest time a key is down. People hold a typed key 116 ms on average, SD 24 ms, slow and fast typists alike: Dhakal
    // et al., "Observations on Typing from 136 Million Keystrokes", CHI 2018. Two ticks are 100 ms.
    min_press_ticks: ticks(person.shortest_press_ms),
    // Shortest time a key is up between two presses. Guess: the shortest the game can notice.
    min_release_ticks: ticks(person.shortest_pause_ms),
    // Most presses of one key in any second. Guess, for a practised player in a short burst. A press and a release of the
    // lengths above allow 6.7 a second, so what the learner finds is also tried with 5 a second.
    max_presses_per_second: person.presses_per_second,
    // Most presses of all keys together in any second. Guess.
    max_all_presses_per_second: 14,
    // Fastest turn, in degrees a second. Guess: the middle of what the bot's own mouse uses (AimCurve.java: 240 to 400).
    max_turn_speed: 320,
    // Fastest change of the turning speed, in degrees a second a second. Guess: full speed after a tenth of a second.
    max_turn_acceleration: 3200,
    // Time before anything that was just seen can change what the hands do. "Good gamer" in the table of Claypool's
    // reaction-time paper (web.cs.wpi.edu/~claypool/papers/reaction-time): 250 ms.
    reaction_ticks: 5,
    // Degrees for one step of the mouse at the game's default sensitivity. From the game.
    degrees_per_step: 0.15,
};

// How far off a person's presses and releases are. The limits above are the same for everyone; this comes on top.
export const PERSON = {
    // Spread (standard deviation) of the moment a key goes down or up, around the moment meant. The project's research
    // reckons with 20 to 30 ms; typists' key holds vary by 24 ms (Dhakal et al., as above).
    spread_ms: person.unevenness_ms,
    // Now and then one comes a whole tick late. How often is a guess.
    slip: person.late_keys_percent / 100,
    // The hand is told this many ticks ahead, as a person gets ready for a beat. Without it nothing could come too early.
    later: 1,
    // How far each tick's part of a mouse movement is off, as a part of it. Measured for people's arms, not for a mouse: the
    // level of the noise that grows with the motor command (k_SDN) in van Beers, Haggard and Wolpert, "The role of execution
    // noise in movement variability", J Neurophysiol 91, 2004. That it holds for a hand on a mouse, and for each 50 ms by
    // itself, is our guess. The noise of a hand at rest, which they found too, is left out: a mouse lies still on the desk.
    mouse_noise: 0.103,
    // Spread of the moment a movement of the mouse begins, around the moment meant. Guess: as the fingers.
    mouse_spread_ms: person.unevenness_ms,
};

/** The two limits for tapping that are shown side by side. Both are guesses. */
export const TAPPING = { fast: LIMITS, slow: { ...LIMITS, max_presses_per_second: 5 } };

/**
 * How the view turns when nobody hurries. LIMITS is what a hand can do, and this is what people do while they walk: a turn of
 * 30 to 60 degrees takes them 350 ms and is fastest halfway, at 270 degrees a second (research/human-likeness.md). To reach
 * that in half of the time takes the acceleration below.
 */
export const CALM = { ...LIMITS, max_turn_acceleration: 1600 };

/**
 * The same for turns of any size: people reach 15 x angle^0.76 degrees a second in the middle of a turn (the same source,
 * 23,000 turns of recorded players). So one of 10 degrees goes at 86 and one of 45 degrees at 271. `slowest` is a guess, or a
 * turn of a degree would take a third of a second.
 */
export const GENTLE = { ...LIMITS, turn_by_size: { peak: 15, power: 0.76, most: LIMITS.max_turn_speed, slowest: 30 } };
