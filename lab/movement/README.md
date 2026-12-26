# Movement lab

An experiment: can a learner that knows only the keys, the mouse and "arrive sooner without getting hurt" find faster ways to
move? Nothing the bot uses imports this folder. What came of it for the bot is in `src/body/calm/`, off unless the setting
`client_walk` is `calm`; the lab imports it from there.

| File | What it is |
| --- | --- |
| `limits.js` | What a human hand can do and how uneven it is, with the source of each number or "guess". The fingers come from `human_limits.json` |
| `look.js` | How a run looks: how much the view turns and shakes, and how busy the fingers are |
| `hop.js` | The bot's walker with a sprint-jump added, as an opponent |
| `physics.js` | How a player moves in 26.1.2, tick by tick. About 2.5 million ticks a second |
| `courses.js`, `way.js` | The practice courses, the held-out variants, and the straight ways on them |
| `tape.js` | Turns wishes into key presses and mouse steps a hand could make. `Unsteady` makes them come early or late like a person's |
| `play.js`, `learn.js` | Timing a run, and the learner |
| `rule.js`, `learned_rule.json` | The rule made from the learner's tapes, and its numbers |
| `corners.js` | The planner: it changes its plan for the next 22 ticks while it runs. It keeps nothing from run to run |
| `judge.js`, `learned_judge.json` | How long the way still takes from the end of a plan, which it found out by running |
| `sprinter.js`, `sprinter.json` | A corner sprinter without jumps, tuned on the practice courses: what the planner has to beat |
| `mend.js` | The rhythms for ceilings 4 and 5 high, and for a person's hands |
| `person.js` | Everything with exact hands and with a person's, side by side |
| `terrain.js`, `ground_way.js`, `natural.js` | Natural ground, the way over what is known of it, and the comparison of the bot's walker with the planner by sight |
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
node lab/movement/person.js                 exact hands against a person's, 7 and 5 presses a second. Nine minutes
node lab/movement/gaps.js                   gaps: how often each plan has to be tried with hands that slip. --held-out as above
node lab/movement/natural.js                natural ground and tunnels, practice. Needs client/survey.js 11 6 for the ground
node lab/movement/natural.js --held-out     the same on another world's ground and other tunnels. Do not tune after looking at this
node lab/movement/natural.js --second --styles walker,easy --runs 10    a third world, copied after the calm planner was done
node lab/movement/natural.js --cliffs 6 --luck 9    walks of its own at cliffs on every piece of all three worlds. Each luck gives other walks; 1, 5, 6 and 8 have been used. With --shaky a person's hands for the walker too
node lab/movement/natural.js --only 11- --styles easy --variants '{"new": {"of": "easy", "settings": {"keep": 1}}}'    to tune, on practice ground
node lab/movement/page.js out.html          the page
```

In the real client, each through the queue for test clients where others test too:

```
node lab/movement/client/compare.js 3           the same tapes in the simulator and in the game
node lab/movement/client/race.js low high       plain sprinting against the rule, 5 times each
node lab/movement/client/race.js bends_1 --plans    the same, and also the learner that goes on learning while it runs
node lab/movement/client/race.js low --hands person --tapping slow --styles held,learned,plans    with a person's hands
node lab/movement/client/survey.js 11 6         copies natural ground out of the game, and plays the same tapes on it in both
node lab/movement/client/ground_race.js 1 2     the bot's walker against the calm planner, both as the bot walks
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
and does the first tick of the best. This is planning and not learning: nothing is kept from one run to the next. It has the same
hands and the same reaction delay. It needs the simulator to be right and the blocks to be known.

The first version judged the end of a plan by the way that was left. Turning round does not pay within 22 ticks, so with the goal
behind it, it walked backwards all the way. Now a table says how long a way takes by where one looks and how fast one goes. The
planner filled it in by its own runs on open ground, in three rounds.

## A person's hands

`Unsteady` moves each press and release by a random time (25 ms spread) and now and then by a whole tick. The hands are told one
tick ahead, or nothing could come too early. The planner tries its best plans six times with such slips and takes the one that
does best on average.

## Natural ground

What the planner knows is a grid that begins full of `UNKNOWN` and is filled with what the bot's memory gets. A plan that needs an
unknown block, as ground to land on or as a ceiling, ends there and costs more; beside the body an unknown block is a wall. The
way leads through the unknown as if it were open but a little longer, so it goes and looks, and it looks up or down at what it wants
to know. A block it could not see from near by is not asked for again.

## Calm hands

With nothing but time in its score the planner shook: 100 to 150 times in 100 blocks it turned its view straight back. `EASY` in
`src/body/calm/calm_planner.js` is the calm one. In ticks, a degree of turning costs 0.03, turning back at once 1.5, a key press 0.3, a jump 1, a tick
with a key to the side 0.1 and one with the key back 0.3. Switched on one by one, two runs on each of
nine practice walks, the price of turning costs about 4% more time and the others nothing one can see. What else it took:

- **It keeps its plan** unless another is half a tick better, and all plans are tried with the same luck. Alone this changes little.
- **Changes that make a plan calmer**, such as a view that rests. Random changes only ever add something.
- **Plans that look along the way and walk.** Without them it walked backwards for seconds: turning, letting go of one key and
  pressing another are of no use one at a time.
- **It looks before it goes**, or it is in the air over ground it never saw, where every plan looks deadly.
- **The head** goes up or down only for something out of view, or to see what it stands on when it had to guess.
- **No sneak key.** Ducked, it got into gaps where the way knows no floor.

## Ledges, holes and slow ticks

- **Every plan ends where the body can stop**, also if it lets go of the keys only then. A plan that ended a step before ground it
  had not seen looked safe, and its speed carried it over the edge.
- **Coming down has a price** (`downCost` in `ground_way.js`): what cannot be climbed again, and more if nobody has seen how it goes
  on from there. More than 3 blocks is the last way of all.
- **Near a hole each plan is tried with 24 slips** and not 6. With 6 a plan that falls once in ten times looks safe in half of the
  checks. The luck that made one plan fall is tried first on the next, and a plan that cannot win any more is dropped.
- **A tick has a limit of tries** (`work`), and of time in the bot. Before, the number of plans that needed all their slips made some
  ticks take four times as long as others.

## In the mod

The op `play` takes steps, one a tick: the keys that are down and the pixels the mouse moves. It goes through `InputOut` like
everything else and needed nothing new in `input-only-allowed.txt`. The owner's input, an open screen and a lost connection
end it. A step can say from which tick on it
holds (`from`), so that what comes late is not played late.
