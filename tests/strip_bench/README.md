# Holes and lava right behind a step down

Walks in which something bad lies behind a step, to compare two versions of the walker. Written by a reviewer of pull request 33.

Put the versions side by side, each a folder with `src/`, `package.json` and `human_limits.json`, next to `harness/`, with `node_modules` beside them:

    VS=main,mine node harness/many.mjs 8 301 341 graze,rows,follow,stops,foot,errands,climb main,mine plain > out.jsonl
    node harness/sum.mjs out.jsonl

Without `plain` the keys come late, as in a busy game. `harness/trace.mjs` shows one walk; for its moves let the constructor of `Traveller` set
`globalThis.__traveller = this`.

Result of 2026-12-26, falls and lava in 280 walks (seeds 301 to 341 with keys in time, 341 to 381 with late ones):

| | in time | late | states a walk, in time |
| --- | --- | --- | --- |
| main (547293d5) | 0 | 32 and 10 | 317 |
| this branch, with the cures of the view | 0 | 30 and 9 | 320 |
| the same view without the guess, as in pull request 33 | 0 | 21 and 8 | 311 |

So the guess is as safe as main here only when each strip is seen before it is stepped on, and then it saves no time.
