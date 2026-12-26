# Recordings of runs

What the owner watches and marks, and what an agent gets when they wrote a note. A folder for each run, `<date-time-4 letters>`, in
`%LOCALAPPDATA%/mindcraft-plus-tests/recordings/` (`MINDCRAFT_RECORDINGS` names another), never in git.

| File | Holds |
| --- | --- |
| `run.json` | What was played and by which code, `began` and `ended` in ms since 1970, `clean`, `film`, and the `chapters` with their first and last row. `ended: null` is a run that still goes on or broke off |
| `ticks.json.gz` | `{fields, ticks}`: a row for each tick of the client, row n the n-th. The fields are `FIELDS` in `store.js` |
| `events.jsonl` | `{n, tick, wall, kind, text, data}`: chapter, task, report, question, answer, stuck, died, aim, blow, harm, broke, order |
| `mouse.json.gz` | n, wall, yaw and pitch of every frame |
| `seen.jsonl.gz` | What the mod told the bot |
| `film.mp4` | Picture p belongs to row floor(p / per_tick). `film.error` in `run.json` says why one is not whole, and `film.pictures` how many it has. Such a run is not `clean` |
| `notes/<number>/` | The owner's notes, written by the page |

The world's tick can repeat or jump, so rows are counted from 0, and an event belongs to the last row before its `wall`.

- `store.js` begins, finishes and reads a recording. One whose process is gone is packed by the next who reads it.
- `live.js` reads the rows while the game still writes them.
- `moment.js` finds the same moment in another run.
- `tell.js` tells a stretch in lines. It says what was, and never guesses why.
- `package.js` puts `note.md`, `ticks.tsv`, `clip.mp4` and pictures into the folder of a note.
- `who_asked.js` writes down which code of the bot gave each order to its hands. The bot's code stays as it is.
- `shown.json` beside the folders names the `latest` and the `best` run, and `by` whom the best was picked: `rule` or `owner`. `show` in `store.js` writes it.
- `trial.js` made the first recording, from the film of the low tunnel.
