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
- **Jumps** are offered only when they land wherever in the run the ticks fall. A level gap of four fails that, so it is left out.
- **Bounded work:** a call of `planPath` looks at 2,000 places or takes 25 ms, whichever comes first. If nothing was seen at
  the goal by then, it goes to look at the most promising place, which always teaches something. Else it says `unfinished`,
  and the next call goes on with the same search. It used to go as near to the goal as it had got, which made it swing or
  give up in front of a wide wall. `Planning` is the same search in the caller's hands.
- **What holds a door or a ladder** counts as a full block when it was not seen, since they hide it and would fall off
  without it. This is the only thing taken for granted about an unseen block.

## Not in it

Shut trapdoors, iron doors, buttons, boats, digging and placing, crawling and swimming through gaps one block high, currents,
mobs, and drops that cost health.
