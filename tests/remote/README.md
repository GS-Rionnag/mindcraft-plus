# Tests on another machine

```
node tests/remote/remote.mjs -- npm test
node tests/remote/remote.mjs --cores 8 --minutes 60 -- node tests/unit/path_timing.js
```

runs a command there as if it ran here: the output comes as it is written, the exit code is the command's own, and the files it made are put in this
workspace. It costs about two seconds more than the command. The machine is `nzxt` over SSH, or what `--host` or `MINDCRAFT_TEST_HOST`
names: Linux with Node 22 and git, and nothing else installed. All options are at the top of `remote.mjs`.

- **What runs** is the workspace as it is now, with changes and new files, or with `--from` another folder or a commit. It is sent as a git
  commit nobody sees. What git ignores is not sent; name it with `--with` if the command needs it.
- **What comes back** are the new files the command made, also those git ignores, up to 300 MB. A file that belongs to the code is not
  brought back when the command changes it; you are told.
- **`--cores`** is the most the command gets, 4 if not given. It starts with fewer when only those are free. `npm test` needs 2: it waits for its longest file. A script that asks how many processors there are is told
  twice that many, since each core has two threads. Commands share cores with each other. Commands wait for each other there when there is no room, first the
  workspace that has waited longest since its last run, and `--last` after all others.
- **`--games <n>`** is for client tests: `node tests/remote/remote.mjs --games 1 -- npm run test:client -- walk`. Test games there have no
  window. They go before everything else on all cores, and the simulations get what they leave. Another game starts as long as those that play
  keep even ticks and frames, which each of them writes down, and there is memory for it.
- **Stopping it** here, by Ctrl+C, by killing it or by losing the connection, ends everything the command started there.
- The machine is somebody's own. One of its cores, 8 GB of memory and 40 GB of disk stay free, everything is in `~/mindcraft-tests` and
  runs with a low priority, nothing listens for connections from outside, and nothing uses the graphics card. To take it all away again,
  delete that folder.

The npm packages are installed there once for each `package.json` with its patches. What nobody uses is deleted after some days.
