# Plan: a test client without a window, on a second machine

Test games took turns on one PC: each has a window, draws 60 frames a second nobody looks at, and lags when another runs beside it. The
aim is many at once with nothing lost: the real game, not one written anew.

## Pieces

| Piece | Where | Does |
| --- | --- | --- |
| No drawing | `client-mod/src/dev`: `Drawing` and mixins | Decides for each frame what is drawn. Ticks, mouse, camera, crosshair and the layout of screens stay |
| Pictures | `Drawing.view`, `screenshot` | Draws a frame when one is asked for, for at most a fifth of the time |
| How it ran | `Pace`, printed by the runners | How long ticks, frames and the world's ticks took |
| Quick start | `devClient` in `client-mod/build.gradle`, `tests/client/lib/build.js` | Builds once for each state of the mod, then starts Java directly |
| Second machine | `tests/remote/` | Runs any command of a workspace there, brings output, exit code and files back |
| Crowds | `tests/client/crowd.js` | Plays the same in 1, 2, 4 ... games and says how they ran |
| Queue | `client-slot.mjs` of the bot mindcraft+, not in this repository | Sends what needs no window there by itself. What needs one waits here |

## Decisions

- **All of it is in the test mod.** The shipped jar and its check for input only are as before.
- **The layout of screens is still made** each frame, though nobody sees it: the game's own code and the mod's hooks run in it.
- **A hidden window** on Windows, since the game wants a graphics context to load. On Linux no window system and pictures by the
  processor, so that the graphics card there is left alone.
- **Still 60 frames.** The bot moves the mouse once a frame, so more or fewer would be another bot.
- **Games go first** on the second machine, on all cores, and simulations get what is left. `nice` does not do that there: each ssh
  connection is a group of its own to the processor. So the runs go into two groups of the user's own systemd, with weights.
- **As many games as run evenly**, instead of a number. Each writes down how long its ticks and frames take, and the next starts only
  while those are as they should be.
- **Runs wait only behind runs with the same rules** there. Every workspace brings its own copy of the script. When two copies
  each let the other go first, nothing started for ten minutes on an idle machine.
- **Not faster than real time.** The client does at most 20 ticks a second (`Minecraft.getTickTargetMillis`), so a higher tick rate
  only lets the world run ahead of it. Changing that in the test mod is possible, but much goes by the clock: in the mod the mouse
  curve, the cursor's way and the double click, the time to look around in each tick and the link's timeouts; in Node how old a view or
  a memory is, how long a way is searched, and the waits in digging, looking and menus. Each would have to go by ticks first.
