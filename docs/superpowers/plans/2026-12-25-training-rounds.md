# Plan: the tools for training rounds

The owner wants many versions of the bot tried at the same time, each in its own test client, several agents studying the same
run, and the best kept. The course runner ([client-courses](2026-12-25-client-courses.md)) and its comparison are the base.
How to use what is built here: [tests/client/courses/README.md](../../../tests/client/courses/README.md).

## Pieces

| Piece | Where, in `tests/client/courses/` | Does |
| --- | --- | --- |
| Games | `lib/games.js`, `lib/lane.js` | A process for each game. The runner hands them runs and gathers what comes back |
| Order | `lib/schedule.js` | Which run a free game plays next |
| Moments | `lib/moments.js`, `lib/pictures.js` | What is worth looking at in the runs, with state, keys and pictures |
| Judge | `lib/judge.js`, `lib/limits.js` | Human limits, unhurt, no odder, then time |
| Courses | `round/index.js` | Families of courses, each made from a seed |
| Record | `lib/record.js`, `rounds/` | One file for each thing that is trained |

## Decisions

- **`run.js` stays the one command.** One game or ten go the same way, so there is one runner to trust.
- **A process for each game.** The harness of the client test keeps its state in modules, one game to a process. It stays so.
- **All candidates play the same course at about the same time.** The runs of one course and repeat are a heat. A free game takes
  a run from the oldest heats, by preference one that needs no new bot or game, and never runs far ahead. How many other games
  played beside each run is written down, so that it can be seen and not only hoped that nobody had it quieter.
- **One test decides**, on the order of the runs of a course: who arrived less hurt is ahead, and of two that arrived alike the
  faster one. So time counts, but only between runs that are as safe. A candidate that arrives worse on the whole is never better,
  however fast.
- **The limits are those of the first candidate, for all.** Else the quickest way to win would be to change `human_limits.json`.
- **Exam courses get their seed after the candidates are copied.** Nobody, the runner included, can know them before.
- **The moments are merged over the runs of a candidate.** That it stops at the same corner in 7 of 8 runs is worth more to a
  reader than seven lists.
