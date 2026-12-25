// What a human hand can do, which every tape the learner tries has to respect. One tick is 50 ms.

export const TICK_MS = 50;

export const LIMITS = {
    // Shortest time a key is down. People hold a typed key 116 ms on average, SD 24 ms, slow and fast typists alike: Dhakal
    // et al., "Observations on Typing from 136 Million Keystrokes", CHI 2018. Two ticks are 100 ms.
    min_press_ticks: 2,
    // Shortest time a key is up between two presses. Guess: the shortest the game can notice.
    min_release_ticks: 1,
    // Most presses of one key in any second. Guess, for a practised player in a short burst. A press and a release of the
    // lengths above allow 6.7 a second, so what the learner finds is also tried with 5 a second.
    max_presses_per_second: 7,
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
