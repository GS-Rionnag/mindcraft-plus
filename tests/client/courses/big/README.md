# The big run

One long day in one piece of natural land. The bot is told one thing, `/bot !goal("This is your house. Get ready for your first night.")`, and nearly everything that the
small courses check comes up by itself: a chest, a jump, felling, crafting, rough ground, a mine, digging down, a furnace, and the way home.

**It is easier than a normal game.** No monsters come, also not underground, the sun stands still in the morning, and who dies stands at the house again with everything
it carried. So nothing here shows how the bot fights or what it does when it gets dark.

```
node tests/client/courses/run.js --suite big --courses day --repeats 4 --games 2
node tests/client/courses/run.js --suite big --courses day --repeats 4 --games 2 --starts --name good
node tests/client/courses/run.js --suite big --courses mine,home --repeats 5 --games 2
```

Each day gives a recording in `results/<name>/recordings/` ([recording](../../recording/README.md)) and a line that says how it ended, how long it thought,
which chapters came and what was odd. Only a day without a death that ends at the house counts as home. A day takes 10 to 12 minutes and is ended after 15, when the bot dies twice, or when it gained nothing for 90 seconds.

`--film` films the days, for the page of recordings. It shows the middle one of those that were played, never the luckiest. On another machine they stay in `results/<name>/recordings`,
which comes back with the run: at most 300 MB, so **no more than three filmed days in a run**. `node tests/client/courses/big/to_page.js results/<name>` then puts them on the page.

`--starts` saves the world, the player, what the bot remembered and what it had seen at the start of each chapter. Of the days that came home the one with the
most chapters is kept in `results/land/worlds/starts/`, and its chapters can then be named in `--courses`. One ends when the next begins, and the last lines
compare it with how it went in the whole day.

| File | Does |
| --- | --- |
| `index.js` | the goal, and the chapters: found afterwards in what was written down. Another order, or one that never comes, is a result and no fault |
| `brain.js` | decides in place of a model |
| `listen.js` | writes down what was asked, answered and told, and reads the commands as the bot does |
| `to_page.js` | puts filmed days that came back from another machine on the page |
| `claude.js`, `claude_day.js` | the real model in place of the stand-in, its limits, and the count of its days |
| `questions.js` | counts what a day spent its questions on: `questions.js results/<name>/recordings` |
| `day.js`, `days.js` | play one day in one game, and several at once |
| `starts.js` | saves the starts of chapters, and gives the bot back what it knew |
| `faults.js` | lists what went wrong in a set of days, by chapter and in how many of them, and the chapters that never came: `faults.js results/<name>/recordings` |
| `best.js` | says whether a newer version plays better than the best until now, from the chapters alone and whole days that both have played |
| `survey.js` | makes maps of natural lands: `--seeds 11,12` |
| `search.js` | finds on them a house site, a stream, trees and a hill in a row, each in sight of the one before |
| `land.js` | what people left there: the house, a footbridge with two planks missing, a rock with coal, the old mine, and a path with lanterns to it |
| `world.js` | makes the world, packs it, and opens a copy for each day |
| `legs.js` | makes the world twice to see that it comes out the same, takes a picture of each place, and walks every leg |

## The best version

Play the same chapters and days with the best version until now and with the newer one, each from its own commit, and then compare. The chapters start from the
same saved starts. A version is better when the chapters together say so, by the judge of the small courses, and whole days on no land are worse. How long
it thought does not count.

```
node tests/client/courses/run.js --suite big --courses tree,hill,mine --repeats 8 --games 4 --name chapters-new
node tests/client/courses/big/best.js --best results/chapters-old,results/days-old --new results/chapters-new,results/days-new --show
```

`hill` lasts one minute or six, by whether the bot finds a cow and sees the mine, and that hides small differences in the others. So each chapter is told by itself as
well, with what speaks against a version even when its time does not. To compare single tasks instead, seconds for a block walked or dug, was tried on eight recorded days of
the same code: in 2 of 6 ways to split them it called one half worse, so it is not here.

`--show` names the film of the best for the page: the middle one of its clean days that came home. One that the owner picked stays.

## Who decides

`brain.js` stands in for the model, behind the interface of LM Studio on 127.0.0.1. No model is asked. It gets what a model would get, keeps nothing between two
requests, and writes its notes when the bot shortens the conversation. **It knows how the game is played and nothing about this land.** Every place it
names is in the request, or 20 to 40 blocks away towards something that is; a unit test checks each answer. Do not teach it a place, a seed or a chapter to make
a day go better. How long it thinks is made up, by a fixed list.

It has a clock, as a player has. After five minutes of play without any iron it follows the lanterns it has seen away from its house, from one to the next and once
on past the last, until it comes to the rails, ladder or cobwebs of a mine. When it saw no such lantern, it searches as before.

**The real Claude** plays only filmed days: the owner allowed three on one day of the calendar, over all agents, with 60
questions in each at most and 90 in all.

```
node tests/client/courses/big/claude_day.js
```

That books the day in `claude_days.json` beside the recordings on this PC, refuses a fourth, plays on nzxt through the bot's own class for Claude Code, and writes
down how many questions it took. `there.mjs` on nzxt counts too, when a day begins, in `~/mindcraft-tests/state/claude_days.json`, whoever starts it. The
wrapper through which `claude` is started there sets its flags itself and refuses more questions than are left. These are guards against mistakes. Code in a workspace that
wants around them could get around them.

Of all that runs there only the program `claude` gets the owner's home folder, for its sign-in. If it is not signed in, the day ends: ask the owner, and do not
try another way. What Claude said, which model it was and how long it took are the `answer` events of the recording. `times` in them says how much of
that was the program (`all_ms` less `duration_ms`) and how much the model (`duration_api_ms`). A question without an answer after a
minute has failed. Its event is by `nobody` and says why, and nothing is decided in Claude's place: the stand-in never takes over. After three in a row the day
ends, with the reason as its result.

**What Claude is told of the owner:** the bot's prompt has nothing of them. But Claude Code itself adds the e-mail address of its account to what it sends to
Claude, and there is no documented way to leave it out. The bot's class asks the model not to use it. If it does all the same, that class takes
addresses out of every answer, and `withoutOwner` in `claude.js` home folders and the names of that machine's user, before the bot, the film, the log or the page get it. What stands before the
@ is known only after the whole address was said once, so said alone it can still show on the page while the day plays. `claude_day.js` takes it out of
the results that came back, and says so. Read the answers of a day before its film is shown.

## The land

The maps, the packed worlds and the pictures are in `results/land/`, which is not in git. A world is made from a seed and the script, so it can be made again:

```
node tests/client/courses/big/survey.js --seeds 11,12,13
node tests/client/courses/big/search.js
node tests/client/courses/big/legs.js --site 0 --name a --times 20 --games 3
```

Each leg has to be walked by at least 19 of 20 bots that have never been there, a second try included.
