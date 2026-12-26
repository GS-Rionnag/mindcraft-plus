# The test client

A real Minecraft client with the mod of `client-mod/` and a second one, `client-mod/src/dev`, that plays the owner and serves the tests.
What the tests are: [tests/README.md](../README.md).

## Without a window

The game has no window, unless `CLIENT_TEST_WINDOW=1` asks for one. It is the same game: only what nobody would see is left out.

| | |
| --- | --- |
| As always | Ticks, 60 frames a second, the mouse curve of each frame, keys and clicks through the game's own callbacks, screens and their layout, what the crosshair is on, chunks, entities, the world's server |
| Left out | Drawing the world and the screens, the meshes of chunks, moving textures, showing the frame. Sound goes nowhere |
| Different | A frame takes less work, so a game that would be too slow for 60 frames with a window may reach them without. A part of the world gets no shapes, only the answer from where to where one can see through it, which the game makes along with them. So what "is drawn", which decides which name tags show, is the same |

On a machine with a desktop it is a hidden window that never gets the focus. On Linux without a screen there is no window system at all, and
pictures are drawn by the processor.

**Needs a window**, and so a desktop:

- `real_focus`: the computer's real focus, Alt-Tab, clicking into the game
- the last part of `background`: a minimized window. It is skipped without one
- anything about how it looks while it moves, how fast it draws, or a graphics driver
- the real mouse and keyboard. The tests call the window's callbacks, with a window or without, so no test ever covers the way from the
  hardware to there. Only the owner's playing does

## Pictures

**Films.** `startGame({ film: true })` and then the op `tape` with `film: { width, height, per_tick }` film a game beside its rows, two
pictures a tick at 960x540 without a cost that shows in the ticks (`node tests/client/film.js` measures it). On a machine without a screen
these games have the graphics card from their start, up to 290 MB each, and `lib/card.js` lets three at once, so that all of ours stay below
1.5 GB with those somebody watches. A fourth waits, and so does any film while less than 2 GB would stay free for others. One that has begun keeps the card to its end, also
when others need it by then: it cannot go on without. A filmed game can be watched like any other.

**Video.** On the machine without a screen the processor draws, a picture now and then, since each takes a tenth of a second of the game.
Whoever opens a test on the page of all tests sees it as a smooth video, 1280x720 at 60 pictures a second, or 30 when the game cannot keep
up. For that the running game changes to the graphics card, which takes some seconds in small steps and lets it stand still for a moment
only, up to 50 ms (`Change.java` in the test mod). It goes back 5 seconds after the video was closed, and 8 MB stay on the card until the game
ends.
Up to four games can be there at once, filmed ones included, if enough of the card is free (`lib/card.js`), and they leave it when less than 2 GB are free for
others. Then, or if the change fails, the test goes on with the processor. The card's own encoder makes the video, for one game at a time, and x264 if it is taken or does not start. While it is watched
the run goes before all others on the machine, and its frames come on a grid of 60 a second instead of by the game's own limit, which loses
a little with each frame that is late. It begins with 30 pictures a second and takes 60 as soon as the frames come well: beside 13 other
games that is 59. Nothing of a video is made while nobody watches. `node tests/client/video.js` checks all this and measures what it costs
the game.

A picture is drawn only when somebody asks for it, through `driver` in `lib/game.js`:

- `screenshot` as before, a file in the game folder.
- `view` with `width` and `fps` gives the latest picture as JPEG with the number of the game tick it shows. The game draws up to `fps` times a
  second while it is asked again and again, and stops soon after nobody asks. Drawing gets at most a fifth of the time. On this
  PC that changes little. On nzxt the processor draws, and a test watched on a large picture (960 wide or more, several a second) has uneven
  ticks, 95% within 68 to 95 ms: watch it small, or do not trust its times. `pace` tells how many pictures were drawn.

## Speed

`pace` tells how long ticks and frames took. The runners print it for each topic, and
`courses/run.js` for each run as `ticks 52/71 ms`: 95% of the ticks, and the longest. A tick should take 50 ms: when 95% of them are not within
about 60, the machine was too busy, and a failure may say nothing about the code.

The game is built once for each state of `client-mod/` and then started directly, without Gradle. Where the time goes is in the line
`started ... in`.

`node tests/client/crowd.js 1 2 4` plays the same in that many games at once and says how they ran. Each game needs a `CLIENT_TEST_SLOT` of its
own, which gives it a game folder and ports.

A higher tick rate does not make the tests quicker. The client never does more than 20 ticks a second, so only the world would run ahead of
it. And much of the bot goes by the clock and not by ticks: the mouse curve, timeouts, how long it looks for a way, how old a memory is.
