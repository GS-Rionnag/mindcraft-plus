# From one place to another

Plays the same routes with several ways of walking, in several real games at once, and writes a table.

```bash
node tests/client/go_to/run.js --games 4 --times 2                      # all practice routes, all ways
node tests/client/go_to/run.js --ways main,weaver --routes 'meadow|forest'
node tests/client/go_to/run.js --exam --times 3                         # the routes kept apart. Never tune by them
node tests/client/go_to/run.js --ways main,calm,weaver --routes meadow --film   # films each, three games at most
node tests/client/go_to/film.js --routes meadow                          # and puts the ways next to each other
```

- `routes.js`: natural ground of several worlds, and what is built on it. `ways.js`: the ways to compare.
- Each walk begins with an empty memory, full health and the same place and view, and is the real task `goTo`.
- `results/go-to/<--out>.md` is the table, `.json` a row for each walk, and `.walks.json.gz` each walk tick by tick.
- turning: degrees that the view turns in 100 blocks. small: turns of less than 15 degrees in a minute. eyes: degrees that
  the view is below straight ahead. stood: seconds without moving after the first step. swings: times in 100 blocks that the view
  goes back the other way.
- `--seed` gives a style the same luck again. A walk is still not quite the same, since games and thoughts take their time.
- For a film to show, walk twice (`--times 2`), with two games, and take the second walks (`film.js --take 1`): in a game's first walk the
  world still loads, and the film jerks.
- Once the exam is over its routes are seen, so they become practice and eight new ones take their place.
- To see what a new route is like, look first whether the usual walk gets there: one began in a hole that nobody gets out of.
