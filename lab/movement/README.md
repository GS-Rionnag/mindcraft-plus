# Movement lab

An experiment: can a learner that knows only the keys, the mouse and "arrive sooner without getting hurt" find faster ways to
move? Nothing the bot uses imports this folder.

| File | What it is |
| --- | --- |
| `limits.js` | What a human hand can do, with the source of each number or "guess" |
| `physics.js` | How a player moves in 26.1.2, tick by tick. About 2.5 million ticks a second |
| `courses.js`, `way.js` | The practice courses, the held-out variants, and the straight ways on them |
| `tape.js` | Turns wishes into key presses and mouse steps a hand could make |
| `play.js`, `learn.js` | Timing a run, and the learner |
| `rule.js`, `learned_rule.json` | The rule made from the learner's tapes, and its numbers |
| `client/` | The same tapes and the rule in the real client |

## Repeat it

Offline, one after the other. All take under two minutes and at most 6 threads. Results go to `results/movement-lab/`.

```
node lab/movement/train.js                  the learner: no help, plain sprinting, with a hint, slower fingers
node lab/movement/claims.js                 is it the ceiling that makes it fast?
node lab/movement/distil.js                 the rule: reads the rhythm from the tapes, tunes the rest on the practice courses
node lab/movement/distil.js --held-out      the rule on the courses kept apart. Do not tune after looking at this
node lab/movement/corners.js                corners: the learner that goes on learning while it runs, on practice courses
node lab/movement/corners.js --held-out     the same on the ways with corners kept apart. Do not tune after looking at this
node lab/movement/corners.js --others       the same on the courses the rule was tested on
node lab/movement/page.js out.html          the page
```

In the real client, each through the queue for test clients where others test too:

```
node lab/movement/client/compare.js 3           the same tapes in the simulator and in the game
node lab/movement/client/race.js low high       plain sprinting against the rule, 5 times each
node lab/movement/client/race.js bends_1 --plans    the same, and also the learner that goes on learning while it runs
node lab/movement/client/film.js out.mp4        before and after, side by side. Needs ffmpeg
node lab/movement/client/stop.js                does the owner still stop it at once?
```

## How the learner works

It keeps 40 tapes. A new one is a copy of a good one, or two spliced, with one to three random changes: a random key held or let go
for a random time, the view turned by a random angle, or the rest of the tape moved earlier or later. It replaces a random other
tape if it is no worse. The score is the time to the goal, and for a tape that does not arrive, the way that was left. All keys are
treated alike, and it begins with random tapes.

## Corners

The rule made from tapes wins nothing at corners. A table for the learner to fill in (what to do, by how far and how sharp the
next corner is) was slower than plain sprinting; it is in commit f176ea7. `corners.js` makes no rule at all: in every tick it
changes its plan for the next 22 ticks at random 300 times, tries each in the simulator from where the player must be by now,
and does the first tick of the best. It has the same hands and the same reaction delay. It needs the simulator to be right and
the blocks to be known, and it does not see farther than its plan: with the goal behind it, it walks backwards all the way.

## In the mod

The op `play` takes steps, one a tick: the keys that are down and the pixels the mouse moves. It goes through `InputOut` like
everything else and needed nothing new in `input-only-allowed.txt`. The owner's input, an open screen and a lost connection
end it. `PROTOCOL` stayed the same, because nothing that was there changed. The op belongs to this experiment only.
