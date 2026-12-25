# Plan: path planner over the known world

Part of milestone 4 of [the design](../specs/2026-12-25-custom-client-design.md): `planPath`, which the movement skills
follow with real keys and a mouse. Plain JavaScript in `src/body/path/`, with no game and no body in it.

## Pieces

| Piece | Where | Does |
| --- | --- | --- |
| Blocks | `src/body/path/blocks.js` | What a block means for a body: footing, height, danger, door, ladder |
| Planner | `src/body/path/plan.js` | A* over places to have the feet in. `planPath` is one call, `Planning` the same spread over several |
| Jump physics | `tests/unit/path_physics.test.js` | Works out from the game's movement that every jump offered has room to spare |
| Validator | `tests/unit/helpers/path_check.js` | Plays the moves with a simulated body in the blocks' real shapes. Shares nothing with the planner |
| Explorer | `tests/unit/helpers/path_explore.js` | Gets to a goal knowing only what came into view |
| Timings | `tests/unit/path_timing.js` | 100 by 100 by 40 known blocks |

## Decisions

- **Unknown** stops the search. The blocks that did are kept, and when no known way leads to the goal the best of them is
  where to look. To choose it, a second search goes on through the unknown as if it could be walked, round what is known to be in
  the way. Rating them by distance alone made it swing between two ends of a wall.
- **A known way wins** unless it costs more than about twice what the way through the unknown might.
- **Drops that cannot be climbed again** count extra on the way to a place to look, not on a known way.
- **Jumps** are offered only when a tick's worth of takeoff spots lands them. A level gap of four fails that, so it is left out.
- **Bounded work:** `planPath` looks at 2,000 places at most, and a way that takes more is partial. `Planning` finishes such ways
  over several states.

## Not in it

Shut trapdoors, iron doors, buttons, boats, digging and placing, crawling and swimming through gaps one block high, currents,
mobs, and drops that cost health.
