# Plan: practice courses in the real client

Implements the training loop of milestone 4 of [the design](../specs/2026-12-25-custom-client-design.md), before the
movement it is to train. The guide for using it is [tests/client/courses/README.md](../../../tests/client/courses/README.md).

## Pieces

| Piece | Where | Does |
| --- | --- | --- |
| Harness | `tests/client/lib/` | Starts the test client, the relay, mindcraft and an MCP client; checks and waits |
| Topics | `tests/client/topics/` | The client test, a file per topic. `run.js` finds them by itself |
| Console | `client-mod/src/dev/`, op `console` | Runs a command in the client's own world and gives back what it said |
| Runner | `tests/client/courses/run.js`, `lib/play.js` | Builds, plays and scores courses |
| Candidates | `lib/candidate.js` | Copies a version of the code, and runs its mindcraft |
| Comparison | `lib/stats.js`, `lib/report.js` | The difference between candidates, its interval, and whether luck explains it |

## Decisions

- **The code of `tests/challenges` runs and scores the courses.** `lib/cell.js` and `lib/job.js` there need only a console
  with a `run` function and something that takes commands. The first is the client's own world instead of RCON, so there is
  no server and no EULA to accept, and both kinds of body are scored by the same rules. This departs from the design, which
  had a local Paper server.
- **Candidates play in turns, in one game.** Each has its own mindcraft, and the relay puts the mod through to the one
  whose turn it is. Whatever else the PC is doing then meets all of them alike.
- **A candidate with another mod needs its game started anew**, once per repeat. Its mod is built by our own `client-mod`
  (`-PmodSource`), so the driver and the scoring are ours, and has to pass the input-only check.
- **Every run is at a place of its own**, 256 blocks from the last, so a bot that remembers what it saw cannot know a
  course from the run before.
- **Errors are not failures.** Crashes, lost connections, a touched window and a PC that is too slow are counted apart, and
  tried again once.
- **A permutation test decides** whether a difference is one, within courses, and the summary says when there are too few
  runs to tell.
