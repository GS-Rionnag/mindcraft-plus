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
  brought back when the command changes it. What does not come stays there for six hours, as with `--no-back`, and you are told where.
- **`--candidates` and `--against`** in the command mean what they mean here: a branch, `HEAD` or another workspace goes along as the commit
  it is on this PC, also inside a line for a shell. A folder in this workspace stays a folder, and goes along when git ignores it.
- **`--memory`** is what the command needs in GB, 4 if not given and 3 for a game. One that takes more than twice as much is ended with
  code 76 and says so, since others wait or run by what each asked for.
- **`--cores`** is the most the command gets, 4 if not given. It starts with fewer when only those are free. `npm test` needs 2: it waits for its longest file. A script that asks how many processors there are is told
  twice that many, since each core has two threads. Commands share cores with each other. Commands wait for each other there when there is no room, first the
  workspace that has waited longest since its last run, and `--last` after all others.
- **`--games <n>`** is for client tests: `node tests/remote/remote.mjs --games 1 -- npm run test:client -- walk`. Test games there have no
  window. They go before everything else on all cores, and the simulations get what they leave: at most half of the cores while a game
  waits. Another game starts as long as those that play keep even ticks and frames, which each of them writes down, and there is memory
  for it.
- **Stopping it** here, by Ctrl+C, by killing it or by losing the connection, ends everything the command started there.
- The machine is somebody's own. One of its cores, 8 GB of memory and 40 GB of disk stay free, everything is in `~/mindcraft-tests` and
  runs with a low priority, nothing listens for connections from outside. A game uses its graphics card
  only while somebody watches its video or while it is filmed, 250 MB each, 290 with a film, and 300 for the one encoder, four games at most of which
  three films. Neither begins unless 2 GB of it stay free, and a video ends when they do not. A film that has begun goes on to its end (`tests/client/lib/card.js`). The run that is watched goes before the others. To take it all away again,
  delete that folder.

## Working on that machine itself

For agents whose workspace is on NZXT. Once in each new workspace, and again when `package.json` or `patches/` have changed:

```
node tests/remote/agent.mjs
```

Then put `node tests/remote/agent.mjs --` before everything heavier than reading and linting:

```
node tests/remote/agent.mjs --cores 2 -- npm test
node tests/remote/agent.mjs -- npm run test:client -- walk
node tests/remote/agent.mjs --cores 8 --minutes 60 -- node tests/unit/path_timing.js
```

It takes the options of `remote.mjs` and does the same without ssh: the run is a copy of the workspace as it is now, waits in the same
queue as the runs from the PC, gets Java and Gradle from the shared folder, and its files are put in the workspace. You can go on
editing. A command that starts test games gets `--games 1` by itself. For more at once, or behind a script of your own, say `--games <n>`.

- **`node_modules`** holds hard links to one copy for all workspaces, so its files are read-only: never `chmod` one. To
  change a package for a patch, give it files of its own first:
  `p=node_modules/<name>; cp -r $p $p.own && rm -rf $p && mv $p.own $p && chmod -R u+w $p`. Runs do not see the change until
  `npx patch-package <name>` has written it to `patches/`. When those files have changed, `agent.mjs` replaces `node_modules`, so write the patch before.
- **Write only** in your workspace and in `~/mindcraft-tests`. No sudo, no system-wide installs, nothing in shell files, services,
  `~/.claude`, `~/.config` or `~/.ssh`.
- **Others work here.** Never look into, change or stop what belongs to the user shyam, nor containers, services or the model on the
  graphics card. Do not use the graphics card, except through a client test that films.
- **Heavy work goes through the queue**, never beside it: it keeps the priority low and leaves memory and disk free. What you must run
  without it gets `nice -n 10`. Listen on 127.0.0.1 only.
- **Keys:** the shell holds those of other projects. Never print the environment, and never read, use, pass on or log a key. No calls to
  an LLM API. Runs in the queue do not get the environment of your shell.
- **Offline test worlds only:** no Minecraft account, no public server, no accepting the server's EULA.

The npm packages are installed there once for each `package.json` with its patches. What nobody uses is deleted after some days.
