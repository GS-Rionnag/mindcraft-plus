# Practice courses in the real client

For agents that improve the bot that plays through a real Minecraft client (`src/body/`, `client-mod/`). The runner builds a
course in a test client, gives the bot the goal, scores how it does, and tells whether one version of the code does better
than another. It needs no server, account or model: the world is the test client's own.

Read the human's goals in [tests/challenges/AGENTS.md](../../challenges/AGENTS.md) first, and the design's rules in
[AGENTS.md](../../../AGENTS.md): the bot acts only through input, and knows only what it saw.

## Run

```
node tests/client/courses/run.js                                              the basic courses, once each
node tests/client/courses/run.js --courses steps_up,one_gap --repeats 5
node tests/client/courses/run.js --suite pathfinder --tags jump --repeats 3
node tests/client/courses/run.js --suite pathfinder --list                    what there is
node tests/client/courses/run.js --suite round --seeds 1,2                    stairs, tunnels, trunks and ridges, two of each
```

- `basic` ([basic/index.js](basic/index.js)) is a few simple courses for this body. Every other suite is one of
  `tests/challenges/courses`, played and scored by the same code as there.
- `round` ([round/index.js](round/index.js)) is for training rounds. It makes its courses from numbers: `stair_down` (dig 20 steps down),
  `tunnel_dig` and `tunnel_run` (two high, 20 blocks, with a bend), `trunk` (six logs) and `ridge` (natural ground). There is no command
  to dig a tunnel, so `tunnel_dig` is a seam of coal in that shape, which the bot is told to collect.
- `flat_walk` and `walled_off` check the runner. When the first ever fails, or the second ever passes, trust nothing else in
  that run before you know why.
- On a PC others test on too, go through its queue, and hold it for a few minutes at a time: with `--name` and `--add` the
  runs of several short turns come together in one folder. The code has to be the same each time.
- The game has no window, unless `CLIENT_TEST_WINDOW=1` gives it one. Leave that alone: a click or key in it takes the controls from the bot, and the run is counted as an error.
- Several runs at a time in a worktree need a `CLIENT_TEST_SLOT` each, which is a game folder and ports of its own. The queue gives one.
- One run at a time in a worktree without a slot, and not together with `npm run test:client`: they share the game's folder. For more
  games at the same time there is `--games`.

## Compare

```
node tests/client/courses/run.js --candidates base,idea=../my-worktree --courses parkour,thin --suite pathfinder --repeats 8
node tests/client/courses/run.js --candidates old=main,new=base --repeats 8
```

A candidate is `base` (this worktree as it is now, uncommitted changes too), a folder, or a commit or branch, with `name=`
before it if you like. The others are compared with the first. There can be 16 in all.

- A folder needs `main.js`. Of `src/`, `client-mod/src/main/` and the rest it uses its own where it has them, and this
  worktree's where it does not, so a folder with only `main.js` and a changed `src/` will do. Packages always come from this
  worktree's `node_modules`.
- The code is copied when the run begins, so you can go on editing.
- `--games 4` plays in four games at once. A course is played by all candidates before any goes far ahead, and candidates change
  games, so that none gets a quieter moment or a better game. `summary.md` says what company each had. A candidate with a mod of its
  own needs a game started with that mod, and its mod has to pass the input-only check.
- **Fast counts once it is safe.** Of two runs of a course the better is the one that got there, then the one that died less, then the one
  that was hurt less, and only between two that are alike in this the faster, to the tick. Failures and deaths are also counted by themselves, over all
  runs and course by course: a candidate with two or more of them more is not better, however much it gains elsewhere. A single one where the first had none is `not settled`:
  play more runs. Harm is compared course by course as well: more than luck gives, or a heart a run, is not better. A course that got worse in any way is
  named in the verdict.
- The same code on both sides is named as that and is never better. `luck.js` takes such a race and tells how often the judge would call one side
  better or worse by luck alone, with races drawn from its runs. The start of the file says how to use it. The verdict comes from a permutation test on these places, within each course.
  `better` and `worse` mean that luck alone gives such a difference in fewer than 1 of 20 comparisons, or fewer still with several
  candidates. `too few runs` means that no result could have shown anything: one course needs at least 4 runs of each candidate.
- What no person could do is not better: more presses of a key in a second, or faster turns, than `human_limits.json` of the first
  candidate allows (7 and 400° a second if it does not say). All candidates play with the file of the first, so none gets faster by
  changing it. A version from before there was such a file has hands of its own, so a race of one with a newer one stops with a message.
- An idea that will be used by more than you belongs in an `IDEA.md` in the candidate's folder, with the lines `By: ...` and `Idea: ...`.
- **Fix the number of repeats before you begin**, and read the verdict when all are done. A race that is stopped has no verdict; `--add` plays
  what was left out first. If you look after every `--add` and stop
  when you like what you see, two copies of the same code come out different in 1 of 6 comparisons instead of 1 of 20.
- `rough interval` is drawn from the runs there are. With 4 runs of one course the real difference lies outside it in about 15 of
  100 comparisons, with 8 runs of three courses in about 8. Go by the verdict, which does not use it.
- **A candidate that jerks its head about is not better.** The owner wants the head to move only for a reason a person would
  have. Whoever nods more, turns or jitters clearly more, turns back more or lets go of keys more on the courses both pass, does not get
  `better`, however fast it is.
  `not known` means that there were too few runs to tell.

## A training round

```
node tests/client/courses/run.js --suite round --courses stair_down.1,trunk.1 --games 4 --repeats 8 \
    --candidates now=base,hold=tests/client/courses/ideas/hold,look=tests/client/courses/ideas/look --exam 2 --round dig
```

1. Read `rounds/<thing>.md`: what is known, and what was tried in vain.
2. Put each idea in a folder in `ideas/` (not in git), with an `IDEA.md`.
3. Race them. Each agent reads `results/<name>/numbers/<course>.md` for where the time went and `moments/<course>.md` for what was odd, not the
   recordings.
4. `--exam 2` then plays up to three winners on two new courses of each kind, made from random numbers after the code was copied. Only what
   is better there too is good at more than the courses it was made with. An exam that has been played is known: the next one gets new numbers and a
   folder of its own. No course of an exam has the blocks of one that was trained on in this race.
5. `--round dig` adds the race to `rounds/dig.md`. Write under it what was learnt, and bring "What is known" up to date: the next
   round begins there. That file goes into git, the results do not.

The games can run on a PC without a screen ([tests/remote/README.md](../../remote/README.md)), where nothing takes the controls away. Do not compare
the times of one PC with those of another: play the old version beside the new one.

`--stand-in` tries the runner without a game: a candidate's `stand_in.json` says how its made-up runs go ([lib/stand_in.js](lib/stand_in.js)).

## Read the results

[BASELINE.md](BASELINE.md) has the first scores, of 2026-12-25.

`results/<name>/` (not in git) has `summary.md`, `results.json` with a row for each run, a trace of
every run that did not succeed (`[seconds, x, y, z]` in the course's coordinates, and what the bot reported), and the end of
each candidate's log. Beside them:

- `moments/<course>.md`: what was odd in the runs of each candidate, the worst first and at most eight: stops, turning back, keys let go
  without need, near falls, damage, jerks of the head, and where time was lost against the best run. Each has the state, the keys, and
  up to three small pictures. Pictures of a dark place are as dark as the bot had it.
- `numbers/<course>.md`: where the time went, the largest loss first, for whoever looks for ideas, and a table of all numbers. The `.json` beside it is the
  same for a program. See [below](#the-numbers-behind-a-run).
- `recordings/`: every tick of every run, packed, a few KB each. Every tick has the world's tick, and so have the pictures in their names, so
  the two can be laid beside each other. `readRun` in [lib/moments_report.js](lib/moments_report.js) reads them.

`minutes` and `seconds` are the PC's time, the rest is the course's.

The score is that of `scoreRun` in `tests/challenges/lib/job.js`: 50 for reaching the goal, up to 25 for not being hurt, 15 for
not standing still and 10 for speed. A failure gets at most 15, for how near it got.

How the head moved, measured by the test client itself from the first command until the bot has stopped:

| | |
| --- | --- |
| `turned` | Degrees the view moved in all |
| `nods` | How often the pitch went down and up again, or up and down, by 15° or more, with nothing dug, placed, used or hit where it turned round. There and back is one |
| `jitter` | How often in a second the yaw or pitch turned back, with less than 2° both before and after. Taken from every frame: the 20 states a second hide about a third of it |

**An error is not a failure.** A crash, a lost connection, a bot that does not start, someone at the keys of the window, or a PC too
slow for the game says nothing about how well the bot plays. Such a run is tried once more, is in no mean, and is listed by
itself. Whose fault it was cannot be told, though: a changed mod can bring the game down, slow the PC, or take its own input for the
owner's. So a candidate with more errors of any kind than the first on any course, or with no valid run of a course the first has one of, is never
called better. When the PC was to blame, run it again. A game that hangs is ended after a minute, and a candidate that lost the game
3 times plays no more.

A bot whose command ended 5 times in a row in the same words at the same place, with nothing gained or lost in what it carries and
no mob hit, is taken to have given up, and the run ends as a
failure. That saves minutes a run while the bot can do little. If your change makes the bot try something new each time without
moving, use `--patience 0`, for all candidates alike.

How steadily it holds the view on the way is counted from the ticks ([lib/view.js](lib/view.js)), and **a candidate that does clearly worse in one of these
than the first is not better, however fast it is**:

| | |
| --- | --- |
| `taken_back`, `taken_back_small` | For 100 blocks, turns to a side of which at least half was taken back within a second, with nothing done there, and those under 15° |
| `turns` | Separate turns for 100 blocks |
| `view_moves` | The part of the walking time in which the view turns at 10° a second or more. People: 0.47, most of them 0.37 to 0.55 |
| `tick_p95`, `tick_most` | How evenly the game ran: 95% of the ticks took at most this many ms, and the longest. They should take 50. Far more means a busy machine, and its times say less |
| `view_still`, `still_share` | The longest time in seconds that the view was held while walking, and as a part of the walking time |
| `looks_down`, `looks_low` | How many degrees below the horizon the view is while walking with nothing done (middle value), and the part of that time in which it is more than 20. People look some 0 to 10 below it |

## The numbers behind a run

[lib/numbers.js](lib/numbers.js) makes them from a recording: `numbersOf(ticks, happenings, { goal })` for one run, and `say` (sentences), `tableOf` (lines for a
table) and `lossesOf` for one run or several. It needs nothing of node, so a page can use it. `node tests/client/courses/numbers.js results/<name>`
writes them anew for a folder of results.

- **Moving.** Each tick is compared with the best speed such ground allows: sprint-jumping in the open, tapped jumps under a low ceiling, ice, water,
  ladders, soul sand. These speeds are computed from the game's rules, not measured. What is missing goes to one cause, so the causes of a run
  add up. Digging, using, a screen and slowness beside a foe are called work, not lost time.
- **Fighting.** Each blow with weapon, charge, damage, whether critical, distance and height on the body; the ticks in which a charged blow
  had a foe in reach and did not come; harm taken and from what; blows to kill against the least that charged critical ones would need.
- **Hands.** Ticks between blocks (the game asks for 5), presses, degrees turned, and time with nothing to do.

**They explain the time and do not replace it.** Nothing here makes a candidate better, or it would learn to hop for the sake of speed. A cause is a
guess from the keys and what the body did just before.

What a tick and a blow hold is written down by the second mod (`DevDriver.java`, `Happenings.java`), never by the one the owner uses.

## How many runs an hour, and why not faster

About 130 to 210 course runs an hour in one game: the start takes 40 seconds, a short walk 13 seconds in all, and a course at which
the bot gives up some 25 to 40. A longer course the bot gets through takes as long as it takes. (Windows 11, 60 frames a second,
2026-12-25.)

**Leave the tick rate at 20.** A faster one saves no time and spoils the results. The game's client never does more than 20 ticks a
second, whatever the server is set to (`Minecraft.getTickTargetMillis`), so the bot walks, turns and digs no faster. Only the
world does: water, lava, mobs, falling blocks and the course's clock run ahead of it. The same code, 4 runs of each course:

| tick rate | flat_walk | diagonal | steps_down | real seconds for a run of flat_walk, diagonal | runs an hour |
| --- | --- | --- | --- | --- | --- |
| 20 | 4/4, 5.6 s | 4/4, 9.8 s | 0/4 | 13, 17 | 172 |
| 40 | 4/4, 10.9 s | 4/4, 19.8 s | 0/4 | 12, 17 | 176 |
| 60 | 4/4, 16.7 s | 4/4, 29.6 s | 0/4 | 12, 16 | 199 |

The few seconds a run at 60 saves are waits of the server between runs, not play. On these courses nothing but the clock is against the bot, so it still passes and fails the same ones. With a zombie or a lava flow
at double speed it would be another course. `--tick-rate` is there to check this again after an update of the game.

What does save time: fewer courses with the right `--tags`, `--patience`, and candidates with the same mod.

## Rules

1. **No special case for a course**, its coordinates, its blocks or its name. The courses are examples of the world.
2. **Several repeats, and no final claim from one run.** The mouse moves a little differently each time. Find ideas with 2 or 3
   repeats, and decide with 8 or more, in a new run and not in the one that gave you the idea.
3. **What you did not look at may have got worse.** Before you hand in a change, compare on all of `basic` and on the courses
   with other tags.
4. The more you try, the sooner one of them looks better by luck. Say how many you tried.
5. Do not change a course, the scoring or the runner to make a change look better. A course of your own goes into `basic`, or
   into the lab of `tests/challenges`.
6. Report the numbers with their interval and errors, and the code they are of: `summary.md` has the hashes.

## How it works

- `lib/play.js` gives `runJob` of `tests/challenges` a console and a bot. The console is an op of the test client's second mod
  (`client-mod/src/dev`) that runs a command in the client's own world. What the scoring knows comes from the world, not from the bot.
- Every run is at a new place, 256 blocks from the last, so the bot cannot remember a course from the run before.
- The bot is given `goTo` with the position of the goal (or what the course names, such as `collectBlocks`) as a command, and
  again whenever it ends, as a model would. A command the body does not have yet ends in a failure.
- Courses are closed in by barrier blocks, which the bot is told of when it looks at them, though a person sees nothing there.
- Suites with several agents in a course (some of `combat`) leave those out.
