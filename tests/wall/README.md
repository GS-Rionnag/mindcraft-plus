# The page with every running test

```
npm run wall          then open http://127.0.0.1:8600

/          the running tests, and the films from the first big run on
/film      films of the bot, the big run first
/live      every running test
/asked     what the owner asked for, and how far it is
```

For whoever watches the client tests rather than reads their output. `/live` shows each test that runs, who waits, what ended and why,
and one test big and live, with the keys the bot holds, its messages and the checks so far. It follows the system's dark or light theme.
It is for testing only: nothing of it is in the mod or the bot, and it cannot act in a game.

**What the agent should know.** "Send" mails what was written to an open test to the Home chat of the bot mindcraft+, which passes it on.
With it goes the one picture that was on the screen when the writing began, with its time and the part of the test. The answer shows under
"What you said". Each note is a folder in `%LOCALAPPDATA%\mindcraft-plus-tests\feedback`, with that picture and what was known of the test.
They stay until someone deletes them. Words that are begun and not sent stay in the browser, by test, film and note, those to a test with their picture, until they are sent
or deleted by hand. Orca takes mail only from one of its own terminals, so the page uses the terminal it was started
in, or makes one named "Test wall (mail)". Close that one only if you no longer wait for an answer.

## The big run

`/` shows the running tests until the big run was played: until there is a filmed run whose `run.json` does not say `"trial": true`. From then on it shows
the films. `/film` and `/live` always lead to the one and the other.

`/film` opens on the newest run that was filmed, or on a film with notes that are not sent. Above it stands how far the run came, its time without
thinking, and how that compares with the last run of the same scenario (not when both are of one commit, or one was not clean); below it are its chapters. Play jumps over thinking and being stuck, and
says so on the picture. `N` stops the film, marks the last 3 seconds and goes to the text. `F` shows the picture in the whole window.

- A run is a folder in `%LOCALAPPDATA%\mindcraft-plus-tests\recordings` (`TEST_WALL_RECORDINGS`). [client/recording](../client/recording/README.md)
  writes it and says what is in it. `shown.json` beside the runs names the latest and the best one.
- A note is a folder `notes/<number>` in its run. "Send" also puts there what the bot did in the marked stretch, tick by tick, and a clip.
- What became of a note is said with `node tests/wall/note.mjs <number> <state> "<text>" [--picture <file>] [--run <id>]`. The states are
  `understood`, `changing`, `look` (with the newer run to look at) and `kept`. Only the owner says "Good", "Not yet" and "Not what I meant", on the page.
  "Not what I meant" can be said at any time, since the agent may have moved the note on while it was written. An answer whose mail did not go out says so at the note.
- A number is never given twice. A deleted note is `notes/dropped-<number>` until the next one is deleted, then that folder is empty.
- "Show me what changed" plays before and now side by side, from the nearest place in the same chapter, and says when it did something else there (`client/recording/moment.js`).

These folders hold the owner's words and pictures. They never go to another computer or into the repository; there a note is only its number.

## What the owner asked for

The list is `~/.orca/bots/mindcraft/memory/training/wishes.json` (`TEST_WALL_WISHES`):
`[{"id", "say": "<a plain sentence>", "about": ["dig", "walk"], "state": "being built" | "being checked" | "in main", "commit", "since": "2026-12-25"}]`.

- Above a film and a big test stands in one line how many are not in that version yet, still being worked on, and in it. A click shows them. A tile says
  "Older version" when the test lacks something with the state `in main`.
- "Not in this version" and "in it" come from `git merge-base --is-ancestor` with the wish's `commit`. A wish without one is "still being worked on",
  because the test may be the very branch that tries it. Give it its commit as soon as a branch has it. `commit` can be a list, when
  branches have the same thing as different commits: any one of them counts.
- The version of a test is the commit its folder was at when it started, from the log git keeps of each folder. Changes that were not committed are
  not seen. A run on another computer has a folder of its own for its commit. When versions are compared, `part({ commit })` says which one plays.
- A wish concerns a test when a word of its `about` is in the test's sentences or topics, whatever its ending ("dig" and "digging"). `all` concerns every test.

## Films

Films that are no such run are in the same list and play in the same way. Drag over the frames to mark a stretch, draw on the picture, write what a person would
do, and keep as many notes as you like; "Send" mails the new ones together to the same Home chat. The keys are listed on the page.

- `TEST_WALL_FILMS` names films and folders of them, separated by `;` (`:` on Linux). If it is not set, that is
  `%TEMP%\mindcraft-plus-tests\films`. Only MP4: its index tells when each frame shows, which a browser does not.
- A small file beside a film, `film.json` for `film.mp4`, says what the page cannot know: `{"commit": "7caa8e10", "about": "walk", "older": true, "newer": "calm.mp4"}`,
  all of it optional. Without `commit` the page says "Version not known". `about` is needed when the film's name does not say what it shows. An `older` one at the end of the list, and says so above the picture with a link to the newer one.
- What an agent found in a film goes into the same small file, see below.
- Notes are in `%LOCALAPPDATA%\mindcraft-plus-tests\film-notes` (`TEST_WALL_NOTES`), by what is in the film, so that a copy or a new
  name keeps them. The first note also puts a copy of the film there (up to 300 MB), since films are often made again under the same name:
  the old one then stays in the list among the older versions, and the letter names the copy. A note has frames counted from 0 and seconds, lines from 0 to 1 across the picture, and the pictures drawn on.
- A key frame every second or two (`-g 20` in ffmpeg for a film with a frame a tick) keeps going backwards quick in a long film.

### What an agent found in a film

`film.json` can also hold this, all of it optional, with times in seconds of the film:

```json
{
  "chapters": [{ "title": "Down to the lakes", "from": 0, "to": 41.2 }],
  "findings": [{ "from": 12.4, "to": 15.0, "title": "You look where you go next", "text": "Two or three plain sentences.",
                 "draw": [{ "line": [[0.41, 0.52], [0.58, 0.47]] }, { "circle": [0.5, 0.5, 0.06] }] }],
  "report": "your-walk.md"
}
```

- Points are parts of the picture, 0 to 1 from the left and the top. A circle is its middle and its radius, and the radius is a part of the picture's **width**.
- "What was found" beside the film lists the findings. A click plays that stretch once. While the film is in one, its words stand below the picture and its
  drawing is on it. "Write about this" begins a note for that stretch, and the letter names the finding. "Show what was found" puts all of it away.
- `report` is a `.md` file beside the film: headings, paragraphs, lists, tables, and pictures that are `.png` files beside it, each on a line of its own. "Read the whole study" opens it at `/study`. No html
  is drawn from it, and links are only their words.
- `node tests/wall/findings.js film.mp4` says what the page will show and what is wrong. What is wrong is left out, and the page says so.
- A page that is open shows a changed file within ten seconds. Put the film there first and its `.json` last: while a film is being copied it is not in the list.
- A film that was made again under the same name leaves its notes with the older version, but not its findings: the file beside it is about the new one.
- **The public page shows nothing of this.** It would need the owner's yes and the check of words, as answers do.

## The public page

```
npm run wall:public   then open http://127.0.0.1:8610
```

The same films, running tests, prompts and wishes for everyone, to look at only. `public.js` is a program of its own, and the only one that
may be reached from the internet; the owner's page on 8600 never is. `start.mjs public`, which this runs, starts it with `public_copies.js` beside it. Everything that comes through a tunnel looks as if it came from
this PC, so neither program ever decides by a visitor's address what they may see.

**What keeps it safe**

- It answers GET and HEAD for a fixed list of addresses, and 404 to everything else. It loads no code that writes notes, sends mail or
  gives orders to a game. It reads the owner's page as a browser on this PC does. Nothing a visitor sends is passed on or used as a path.
- `public_view.js` names each field that goes out and its kind. A new field inside does not show until it is written there.
- Films, pictures and letters have made-up names. The copies of films lose their sound, chapters and other data, and pictures all that is not the picture.
- **Nothing the owner wrote and no film goes out before they said yes**, on their own page. A yes holds for what they saw: the words, and the
  whole file of a film. A new answer or a film made again waits for a new yes, and what was allowed stays as it was. `public_yes.js`
  has the rules; the public program checks them itself, and does not even copy a film without a yes. A yes to a text that stays off does not count any more once that text would be shown.
- **Live test games wait for one yes for all of them**, "Show live tests publicly", since they show the chat in the game. It is off until the owner clicks it.
- **The page is on only when the owner pressed "Turn on" themselves**: `on` and `sure` are both true. A new `settings.json` has neither, and no other change to it, such as a first name in `names`, turns the page on.
  While `names` is empty nothing holds their own name back. The list on their page says so, above "Turn on".
- If somebody took it over all the same, node (`--permission`, `public_start.js`) lets it read only `tests/wall`, the public folder and the docs of this
  repository, write only `state.json`, and start no program. It is not told the rest of the environment it is started from, in which there may be
  keys. The copies of films need ffmpeg, so `public_copies.js` makes them: it goes by the owner's settings, and the public program cannot tell it
  anything. Node has no such limit for the network here, so other programs that listen on this PC could still be reached from it.
- Besides that, texts go through `public_words.js`. One with a path, file, mail or web address, telephone number, key, commit or a name on the
  list stays off even with a yes, and the owner is told why. Names are found with dashes, spaces or nothing between their parts: the user and
  the computers, all workspaces and projects of Orca, and `names` in the settings. A name that is an ordinary word of our own docs, such as
  `mining`, or a workspace of this project written as normal words, is only marked in the owner's list.
- Only the day of a note or film goes out, never the time.
- A live picture is only of a game that the queue started, and so is the picture kept with a note. What a test was about shows only if the test said it.
- **What stands in a picture or film is not checked.** The chat and the names in the game show as they are.

**The owner's side** is on the pages on 8600. The owner wants the live picture there and little else, so while the page is off there is only a small line at the end
of the main page (what `/` shows): "Public page: off. Set up". While it is on, a short row at the top of each page says how many watch, with "Turn off", which works within half a second and cuts off
films under way. "Set up" or "Open the list" opens the rest: "Turn on", the live tests, the names that are missing, and what waits, with "Show all of these publicly" above it, which asks a second time.
While it is on, each note and film also has a box "Show publicly"; notes that were sent together go together. It writes `%LOCALAPPDATA%\mindcraft-plus-tests\public\settings.json`
(`TEST_PUBLIC_DIR`): `on`, `sure`, `live`, `shown`, `places`, `own`, and by hand `names`, more words that must never show, and `address`, where the link leads. If the file
cannot be read, the page is off.

**Many visitors** (`public_limits.js`): one picture a second of each game for all, 640 pixels wide, and none when nobody looks. A test that a visitor
opens shows the same pictures. The smooth video at `/video` is only for the owner's page, since it takes the graphics card: there is no address for it here, and
`public_owner.js` never asks for it. One visitor gets 15 answers a second after a first 90, all together 900. Live and still pictures get 3 MB a second,
films 3 MB a second and 48 at once, all other answers 1 MB a second and 40 KB for one visitor. A film ends after 5 minutes, or when its visitor takes less
than 50 KB a second for 30 s; the browser asks for the rest. The visitor is the address in `CF-Connecting-IP`, of IPv6 its first 56 bits; without it all count
as one. Who is over it gets an empty 503, and at `/` "Many people are watching, try again in a minute" while there are bytes for it.

**Try it**

- `node tests/wall/public_search.js [port]` gets everything the page has, and searches it for the users, computers, workspaces, branches, commits, agents,
  commands and ids of this PC, for numbers like a telephone's, times of the day and tags in films. It prints all texts that go out: whether one is
  private in ordinary words only a person can tell.
- `node tests/wall/public_crowd.js [visitors] [seconds] [--flood]` sends many visitors; `--flood` adds 20 who ask as fast as they can.
- `node tests/wall/measure.js 2 --crowd`, through the queue, does so while a bot walks. Live tests have to be shown publicly for it, best in a `TEST_PUBLIC_DIR` of its own:

  | page (2026-12-26, a game on this PC that visitors see) | walks that arrived | seconds a walk | ticks of the game: mean, 1 of 100, longest | ticks of the world took: the same |
  | --- | --- | --- | --- | --- |
  | nobody | 4 of 4 | 11.59 | 50.02, 52.2, 62.7 ms | 2.27, 5.3, 41.8 ms |
  | 200 visitors | 4 of 4 | 11.42 | 50.01, 52.0, 53.7 ms | 2.07, 4.7, 7.5 ms |

  The program took 7% of one core and 118 MB. The owner's page answered in 1.3 ms, 1 of 20 in 36 ms, longest 51 ms. The visitors came without Cloudflare,
  which would give most of them its copies: here half of the live pictures were over the limit of 3 MB a second, and a visitor got the next one.
- It runs at a lower priority than all else, so when other work fills every core, visitors wait and nothing else does. With its core taken by one other
  busy program it gave 42 answers in 12 s, some after 9 s, and 1,080 without that.

**After a restart of the PC** `node tests/wall/start.mjs` brings up all pages and brings back one that ends. Nothing registers it. It has to be started from a
terminal of Orca for the owner's page to send mail. Its logs are beside the settings.

**Before it goes on the internet**

- The tunnel may lead to `http://127.0.0.1:8610` and nothing else, but for invited guests (below). The page answers only to the hosts in `TEST_PUBLIC_HOSTS` (`mindcraft.rionnag.net`) and
  to this PC.
- Cloudflare keeps `.mp4` and `.jpg` by itself, for as long as the page says: 5 minutes, and a live picture one. It must not keep `/`, `/page.json` or
  `/now.json`. So no rule may set a time of its own ("Ignore cache-control header"), since that also takes away that it has to ask again. Try it once: with the
  page switched off, a film that was watched before has to be gone after 5 minutes.
- "Always Online" stays off. It hands the pages to the Internet Archive and shows them from there.
- Without a paid service for it, Cloudflare's terms do not allow films on its network, and it may slow or stop them. The owner decides: accept that, or put the copies of the films in R2.
- "Always Use HTTPS" is on. The name leads to the tunnel only, with no address of this PC beside it, and the last rule of the tunnel is `http_status:404`.
- cloudflared runs from a Windows user of its own, without rights, and its token stands in no file of this repository.
- `names` in the settings holds the owner's own name and the name they play under, and `places` those of all workspaces, before anything is allowed.
- Cloudflare needs a rate limiting rule for each address, for example 200 requests in 10 s (each live game is one a second, and the free plan counts over 10 s only). A refusal of this program is small, but only Cloudflare keeps
  thousands of them a second off this PC and its line.
- What the owner takes back is gone here at once, at Cloudflare after 5 minutes, and in a browser that has it after an hour. Shown again it has
  new addresses. A visitor may have saved it.
- Cloudflare must not add scripts of its own (Web Analytics, Rocket Loader, email obfuscation, the JavaScript of Bot Fight Mode): the content policy refuses them.

## Invited guests

Anyone watches the public page. Somebody the owner invited can also write: a message, a note at a live test, or one at a film, for a place or a stretch,
with lines drawn on the picture. The owner makes a link for them on 8600 ("Guests" in the list of the public page). It works once, for seven days; with it the
guest's device makes a passkey, and that signs them in from then on. There is no password, and no e-mail address is asked for or kept.

```
cd tests/wall/guests && npm ci --ignore-scripts   once; then start.mjs starts the program for guests with the others
```

| file | what it is |
| --- | --- |
| `guests/guest.js` | the program that takes what guests write, on 8611, at `/guest/` only. `sign_in.js` knows who it is, `notes.js` what a note may be, `lock.js` takes its ways out |
| `guests/page/` | what the page of a guest has more than that for everyone. Watchers do not get it |
| `guests/box.js` | the folder between the two sides, `%LOCALAPPDATA%\mindcraft-plus-tests\public-guests` (`TEST_GUEST_DIR`), and which file is whose |
| `guest_box.js`, `page/guests.js` | the owner's side: invites, limits, mail to the bot, answers |

**What becomes of a note.** It goes to the bot without waiting for the owner, together with all that guest wrote within two minutes. At most 10 notes of a guest and
30 of all guests go in 24 hours; the rest goes when there is room again, or earlier with "Pass on", and the guest is told. The owner can switch "without asking me" off for one guest or
for all, and pause or remove a guest, which works within a second. A guest can write 20 notes an hour and have 100 waiting, all together 1000. The note stands
under "From your guests" with its answer. It is on the public page only when the owner says "Show publicly", like their own.

**What keeps it safe.** What a guest writes comes from the internet and ends at an agent with the owner's rights, so it stays data:

- The mail has a sender of its own, "Guests of the public page (mail)", and a subject that begins "Guest note from <name>:", without a word of the guest. Orca's own frame around it says that it is from the owner's agent, and that cannot be set, so our words have to say it. Its first lines are ours: whose it is,
  that it gives no permission for anything, and how much of the day's limits is used. Each line of the guest begins with `| `, so none can look like one of ours, and signs that are hidden or turn the direction
  are taken out. Whether an agent follows a wish all the same is up to the agent: this makes it plain, not impossible.
- Nothing a guest wrote is ever in a command, a path or html. There are no uploads: a drawing is numbers.
- An answer goes through `public_words.js`. One that is held back is shown to the owner with the reason, and the guest reads "The answer is on its way".
- The program answers a fixed list of requests (`ASKS`), with known fields only, from its own page only. It calls nobody. The owner's page fetches the notes from the
  folder and checks them as if nobody had, limits too.
- It is off until the owner turns it on, off while the public page is, and off when it has heard nothing from the owner's page for a minute.
- **If somebody took it over**, they could put false notes into the box, also in the name of a guest, within the same limits for what goes to the bot; read what it knows
  (names of guests, their notes and the answers they may see, public keys); sign guests in or out; and fill the disk with files. They could not read or write anything else, start
  a program, or reach the owner's page, Orca or the internet: node forbids files and programs (`guestFlags`), and `lock.js` takes the network away from
  JavaScript. `tests/unit/guests.test.js` tries it. A fault in node itself would get past both; node says of `--permission` too that it is no wall against that.

- One owner's page looks after the guests of a folder. A second one, on another port, says so on its page and writes nothing there.
- **Nobody has tried to get in from outside yet.** The code was reviewed by reading it and running its tests, and no fault was found in the sign-in, the separation or the marking of the text. That is less than
  an attack. Somebody has to try one before this goes on the internet.

**When a mail may have arrived**, because Orca did not answer in time or the page was closed meanwhile, the note counts for the day and waits for the owner: only they send it again. An answer to that first mail is not found.

**Its packages** are only in `guests/node_modules`, so the bot gets none of them. `@simplewebauthn/server` 14.2.1, pinned, checks the passkeys. It brings 10 of its own:
`@hexagon/base64`, `@levischuck/tiny-cbor` (the format keys come in), `reflect-metadata`, and `@peculiar/x509` and six `@peculiar/asn1-*` (certificates of devices, which we do not ask
for). Below those are 14 more, such as `asn1js`, `pvtsutils`, `tslib` and `tsyringe`. None has an install script, and the lock file holds the hash of each.

**To try it** on this PC, start the programs with `TEST_PUBLIC_HOSTS=localhost:8620` and a `TEST_PUBLIC_DIR` of your own, then `node tests/wall/guests/router.js` and
http://localhost:8620/guest/. The router does what the tunnel will do. Passkeys do not work at 127.0.0.1. `TEST_GUEST_ADDRESS=http://localhost:8620` makes the links lead there.

**Before it goes on the internet**, besides the list above: somebody who knows how tries to get in, with these programs on a computer without anything private. The tunnel has a rule more, before the one for all else, for the path `^/guest/` to `http://127.0.0.1:8611`. Cloudflare must keep
nothing under `/guest/` except by the time the page gives. Try the link inside Discord on an iPhone and an Android phone: where the window there has no
passkeys, the page says to open it in Safari or Chrome before the link is used up. A passkey belongs to the name of the page, so another name means new links for all.

## What a test has to do

Nothing: the library in `tests/client/lib` tells sections, checks, tasks and reports by itself. To say more, use `lib/wall.js`:

| | |
| --- | --- |
| `about('The bot digs a stair down')` | What the bot tries to do in the whole test, in one plain sentence. In a topic: `export const about` |
| `about('...', { tool: true })` | It checks a tool, or the owner taking over, and not how the bot plays. In a topic: `export const tool = true`. The page leaves these out until "also show checks of the tools" is on, and with them unit tests and the runs of the workspaces in `TEST_WALL_TOOLS` |
| `part({ n: 3, of: 8, name, about })` | The part that begins. Its `about` is what a tile says while it runs. `run.js`, courses, terrain and screens do it |
| `part({ ..., attempt: { name, by, score, best } })` | One of several ways to do the same thing, and how it stands against the best |
| `part({ ..., commit })` | The version of the bot that plays, when it is not the one the test runs in |
| `doing('The owner presses a key')` | What happens at this moment, when a section says too little |
| `watchRunner(runner)` | For a test with a `TaskRunner` of its own: tells its tasks and reports |

Write for someone who does not read code: no file names, no numbers without a unit. `TEST_WALL=0` lets a test give no pictures.

A run started through the queue gives its reason with `--why "<one sentence>"`; without it the page shows the title of the task the
agent works on.

## How it works

- The queue (`client-slot.mjs`, here in the version that writes runs down) leaves a record and the output of each run in
  `%TEMP%\mindcraft-plus-tests\runs` (`MINDCRAFT_TESTS_DIR`), and `lib/wall.js` a file for each test in `tests` beside it. Old ones are
  deleted by the next run.
- `source.mjs` reads both, and the queue's tickets and slots. It also asks a running test for its picture and state, on a port of
  127.0.0.1 that only answers to the token in the test's file.
- `server.js` asks only for what a page has on the screen: a tile once a second, the open test up to 12 times. With no page open it
  does nothing. It keeps no pictures of a test but the newest, and that one only while the test runs.
- **Pictures** come from the window of the game, if it has one: `window.ps1` has Windows draw it into a picture (`PrintWindow`), read only,
  without focus and also when it is covered. It takes a window only if its game was started by the build of the mod, is connected to a process
  of the run, and that run's process is not a younger one with the same number. So every branch shows, and the owner's own game never does. A game without a window gives them by the op `view` of the test mod, or, where that is missing, as screenshots.
- **The opened test is a video**, if its game can give one (`"video": true` in the test's file, which every running game on nzxt has; a test
  without that word is from an older branch, and the page says so): H.264 at up to 60 pictures a second, over an
  ssh connection of its own. `page/video.js` decodes it with WebCodecs and holds each picture back for 1.3 to 3 seconds, so that they
  come evenly also when the line does not: the owner prefers that to a short delay. The page says ten times a second what has arrived, and the
  game leaves pictures out before it encodes them when more than 1.5 seconds are on their way. There is one video at a time, `video.js` shares it between pages. It stops when the test is closed or the tab
  is out of sight. Other tiles, and games without a video, have single pictures. A note takes the picture of the video that was on the screen, as sharp as it was seen.
  How well it goes is in `data-video` of the canvas. `pretend_video.mjs` is a made-up test with a video of numbered pictures.
- **Whose a run is** comes from Orca, also from that of paired computers: by the name of the workspace, else by the agent that started it. A
  copy of the code that Orca does not know is called by its folder.
- **Branches without `lib/wall.js`** have a picture on this PC, and none on the other. Part, checks and reason are read from their
  output, if they ran through a queue that writes it down. Otherwise the page knows who runs, the command and for how long.
- **The other machine**, `ssh nzxt`: the page copies `source.mjs` to `~/mindcraft-tests/wall` and talks to it through the input and
  output of ssh. What runs and waits there is in `~/mindcraft-tests/state` (`tests/remote`). Nothing listens there for it, and it ends with the page. `TEST_WALL_FAR` names other machines, or none if empty. ssh
  carries no environment over, so what starts a test there sets `TEST_RUN_BY` (the agent's Orca session), `TEST_RUN_FOR` (its workspace)
  and `TEST_RUN_WHY`.

**Whether looking slows a test** (`measure.js 6` on 2026-12-25, a game with a window, this PC to itself, walks in turns):

| page | walks that arrived | seconds a walk | frames a second | time of a frame: mean, 1 of 100, longest | pictures |
| --- | --- | --- | --- | --- | --- |
| closed | 12 of 12 | 11.67 | 59.8 | 16.7, 23, 54 ms | 0 |
| a tile | 12 of 12 | 11.55 | 59.8 | 16.7, 23, 32 ms | 383 |
| big | 12 of 12 | 11.53 | 59.6 | 16.8, 23, 494 ms | 749 |

The same on nzxt, where the processor draws the pictures of a game without a window, with 20 other runs beside it:

| page | walks that arrived | seconds a walk | frames a second | time of a frame: mean, 1 of 100, longest | pictures |
| --- | --- | --- | --- | --- | --- |
| closed | 12 of 12 | 11.57 | 58.2 | 17.2, 36, 129 ms | 0 |
| a tile | 12 of 12 | 11.61 | 52.1 | 19.2, 100, 213 ms | 132 |
| big | 12 of 12 | 11.70 | 44.8 | 22.3, 130, 286 ms | 363 |

A walk takes as long, but a frame with a picture takes about a tenth of a second there. The game gives pictures at most a fifth of its
time, so the big view gets about two a second. What is judged by single frames, such as how evenly the view turns, is better run with the page closed.

The smooth video, `measure.js 6 closed,video` twice on nzxt, very busy with other tests (load 50 to 100 on 32 threads):

| page | walks that arrived | seconds a walk | frames a second | time of a frame: mean, 1 of 100, longest | pictures |
| --- | --- | --- | --- | --- | --- |
| closed | 24 of 24 | 11.75, 11.62 | 57.3, 57.5 | 17.4, 40, 186 ms | 0 |
| video | 24 of 24 | 11.57, 11.63 | 53.6, 53.9 | 18.7, 56, 224 ms | 4216, 5255 |

`node tests/wall/pretend.js 24` shows a page full of made-up tests on port 8601. `node tests/wall/measure.js`, through the queue, tells
whether looking slows a test.
