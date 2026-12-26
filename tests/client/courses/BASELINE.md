# Baseline of 2026-12-25

Tick rate 20, `--patience 5`, Windows 11, 60 frames a second. How to read it: [README.md](README.md).

To compare with one of these versions, play it again beside the new one (`--candidates old=f048c4f,new=base`), and do not compare
with the numbers here: another PC, or the same one with more to do, gives others.

## basic, with the walking of PR 10

18 of 20, score 89.3, 2 runs a course, no errors. `walled_off` has to fail. So `basic` now only shows whether something broke, and
progress has to be looked for in `pathfinder`. Commit f048c4f (src 9155f0d97a, mod e350e00b3e).

| course | base |
| --- | --- |
| flat_walk | 2/2, 99.0 ± 0.0, 4.1 s, turned 35°, 0.0 nods, jitter 0.0 |
| walled_off | 0/2, 0.9 ± 0.1, 18.8 of 20 blocks left, turned 396°, 0.0 nods, jitter 0.0 |
| diagonal | 2/2, 98.8 ± 0.1, 4.8 s, turned 60°, 0.0 nods, jitter 0.0 |
| flowers | 2/2, 99.0 ± 0.0, 4.0 s, turned 35°, 0.0 nods, jitter 0.0 |
| around_wall | 2/2, 99.3 ± 0.0, 4.3 s, turned 105°, 0.0 nods, jitter 0.0 |
| around_corner | 2/2, 99.3 ± 0.0, 4.0 s, turned 206°, 0.0 nods, jitter 0.0 |
| steps_up | 2/2, 99.4 ± 0.0, 3.6 s, turned 47°, 1.0 nods, jitter 0.0 |
| steps_down | 2/2, 99.2 ± 0.0, 5.1 s, turned 39°, 0.0 nods, jitter 0.0 |
| one_gap | 2/2, 99.3 ± 0.1, 4.5 s, turned 39°, 0.0 nods, jitter 0.0 |
| doorway | 2/2, 99.3 ± 0.0, 4.0 s, turned 85°, 0.0 nods, jitter 0.0 |

## pathfinder, with the walking and digging of main

10 of 35, score 28.9, no errors, on the second machine in three games. Every course once: **one run says little about a course**. Commit d8b8911d (src 8f65bfc576, mod 4221972e1b).

Got there: parkour, thin (died 3 times), water_maze, weird_blocks, hazard_blocks, crowd, monsters, collect_logs, collect_obsidian and farm_house.
Most others need what it does not do yet: to build, to dig its way, or to dig under water. Before the movement work it was 0 of 41.
The machine was overloaded during the last ten runs, from `mine_waterfall` on, so what failed among them (all but collect_obsidian and farm_house) has to be
played again before it says anything.

# The courses for rounds, on two machines

The branch dig-down, which digs with the button held. Seconds of each run, on Windows with a window and on the second machine without one
(`tests/remote/`). Few runs, so this only shows that no course goes quite differently there. Do not compare a time of one machine with one of the other.

| course | this PC | nzxt |
| --- | --- | --- |
| stair_down.1 | 45.00, 45.95 | 45.7, 45.8 |
| tunnel_dig.1 (1) | 53.45, 53.20 | 51.6, 51.9 |
| tunnel_run.1 (1) | 4.65, 4.55 | 4.65, 4.65 |
| trunk.1 | 10.15 | 8.55, 8.60 |
| ridge.1 | 8.95 | 9.55, 9.70 |

(1) The tunnels have had other shapes since, with two bends, as there were only ten different ones. These times are of the old shape.

# Before the movement work

It could only walk straight to a place in sight over open, level ground, and had no `collectBlocks`.

## basic

6 of 20, score 30.5, 2 runs a course, no errors. Commit a075161 (src ee340e454d, mod 5f8d626db3).

| course | base |
| --- | --- |
| flat_walk | 2/2, 98.6 ± 0.0, 5.6 s, turned 80°, 1.0 nods, jitter 0.0 |
| walled_off | 0/2, 0.0 ± 0.0, 20.0 of 20 blocks left, turned 3°, 0.0 nods, jitter 0.0 |
| diagonal | 2/2, 97.6 ± 0.0, 9.6 s, turned 214°, 2.0 nods, jitter 8.8 |
| flowers | 2/2, 98.6 ± 0.0, 5.6 s, turned 80°, 1.0 nods, jitter 0.0 |
| around_wall | 0/2, 0.0 ± 0.0, 20.0 of 20 blocks left, turned 3°, 0.0 nods, jitter 0.0 |
| around_corner | 0/2, 0.0 ± 0.0, 17.9 of 17.9 blocks left, turned 27°, 0.0 nods, jitter 0.0 |
| steps_up | 0/2, 2.3 ± 0.0, 17.2 of 20.2 blocks left, turned 521°, 5.0 nods, jitter 0.0 |
| steps_down | 0/2, 2.3 ± 0.0, 17.2 of 20.2 blocks left, turned 756°, 10.0 nods, jitter 0.0 |
| one_gap | 0/2, 5.4 ± 0.0, 12.7 of 20 blocks left, turned 833°, 10.0 nods, jitter 0.0 |
| doorway | 0/2, 0.0 ± 0.0, 20.1 of 20.1 blocks left, turned 90°, 0.0 nods, jitter 0.0 |

The same code as a second candidate got the same: difference +0.0 (interval -0.0 to +0.0, p 1.000).

## pathfinder

0 of 41, score 0.3, no errors, no deaths. Every course once, the first six twice: **one run says little about a course**, and more
are to follow with the new walking. Commit 4e52249 (src 9f89148552, mod 5f8d626db3).

| course | base |
| --- | --- |
| tower_up | 0/2, 0.0 ± 0.0, 34.0 of 34 blocks left, turned 90°, 0.0 nods, jitter 0.0 |
| dig_down_lava | 0/2, 0.0 ± 0.0, 11.0 of 11 blocks left, turned 90°, 0.0 nods, jitter 0.0 |
| materials_wall | 0/2, 0.0 ± 0.0, 14.0 of 14 blocks left, turned 4°, 0.0 nods, jitter 0.0 |
| tunnel_long | 0/2, 0.0 ± 0.0, 35.0 of 35 blocks left, turned 2°, 0.0 nods, jitter 0.0 |
| climb | 0/2, 0.0 ± 0.0, 46.2 of 46.2 blocks left, turned 1312°, 5.0 nods, jitter 12.3 |
| parkour | 0/2, 0.0 ± 0.0, 27.9 of 27.9 blocks left, turned 14°, 0.0 nods, jitter 0.3 |
| thin | 0/1, 0.0 ± -, 20.0 of 20 blocks left, turned 763°, 10.0 nods, jitter 5.3 |
| bridge_lava | 0/1, 0.0 ± -, 37.2 of 37.2 blocks left, turned 8°, 0.0 nods, jitter 0.0 |
| scraps_run | 0/1, 0.0 ± -, 33.1 of 33.1 blocks left, turned 799°, 10.0 nods, jitter 0.0 |
| door_gauntlet | 0/1, 0.0 ± -, 21.0 of 21 blocks left, turned 4°, 0.0 nods, jitter 0.0 |
| swim_long | 0/1, 0.0 ± -, 45.0 of 45 blocks left, turned 1°, 0.0 nods, jitter 0.0 |
| water_maze | 0/1, 0.0 ± -, 28.3 of 28.3 blocks left, turned 32°, 0.0 nods, jitter 0.0 |
| waterfall_gauntlet | 0/1, 0.0 ± -, 31.1 of 31.1 blocks left, turned 16°, 0.0 nods, jitter 0.0 |
| ruins | 0/1, 0.0 ± -, 31.0 of 31 blocks left, turned 2°, 0.0 nods, jitter 0.0 |
| lava_flow | 0/1, 0.0 ± -, 13.0 of 13 blocks left, turned 5°, 0.0 nods, jitter 0.0 |
| weird_blocks | 0/1, 0.0 ± -, 24.2 of 24.2 blocks left, turned 24°, 0.0 nods, jitter 0.0 |
| hazard_blocks | 0/1, 0.0 ± -, 31.0 of 31 blocks left, turned 2°, 0.0 nods, jitter 0.0 |
| crowd | 0/1, 8.5 ± -, 8.9 of 21 blocks left, turned 403°, 5.0 nods, jitter 0.0 |
| monsters | 0/1, 0.3 ± -, 18.1 of 19 blocks left, turned 98°, 1.0 nods, jitter 0.1 |
| gravel_tunnel | 0/1, 0.0 ± -, 11.0 of 11 blocks left, turned 6°, 0.0 nods, jitter 0.0 |
| cave | 0/1, 0.0 ± -, 28.1 of 28.1 blocks left, turned 4°, 0.0 nods, jitter 0.0 |
| cave_dead_ends | 0/1, 0.0 ± -, 29.1 of 29.1 blocks left, turned 14°, 0.0 nods, jitter 0.0 |
| collect_logs | 0/1, 0.0 ± -, 0.0 of 8 items, turned 0°, 0.0 nods, jitter 0.0 |
| collect_ore | 0/1, 0.0 ± -, 0.0 of 4 items, turned 0°, 0.0 nods, jitter 0.0 |
| mine_session | 0/1, 0.0 ± -, 0.0 of 20 items, turned 0°, 0.0 nods, jitter 0.0 |
| collect_seabed | 0/1, 0.0 ± -, 0.0 of 9 items, turned 0°, 0.0 nods, jitter 0.0 |
| mine_waterfall | 0/1, 0.0 ± -, 0.0 of 8 items, turned 0°, 0.0 nods, jitter 0.0 |
| mine_flooded | 0/1, 0.0 ± -, 0.0 of 12 items, turned 0°, 0.0 nods, jitter 0.0 |
| collect_pools | 0/1, 0.0 ± -, 0.0 of 20 items, turned 0°, 0.0 nods, jitter 0.0 |
| collect_sand | 0/1, 0.0 ± -, 0.0 of 10 items, turned 0°, 0.0 nods, jitter 0.0 |
| collect_dam | 0/1, 0.0 ± -, 0.0 of 10 items, turned 0°, 0.0 nods, jitter 0.0 |
| collect_obsidian | 0/1, 0.0 ± -, 0.0 of 5 items, turned 0°, 0.0 nods, jitter 0.0 |
| farm_house | 0/1, 0.0 ± -, 16.5 of 16.5 blocks left, turned 11°, 0.0 nods, jitter 0.0 |
| crop_terraces | 0/1, 0.0 ± -, 49.0 of 49 blocks left, turned 1°, 0.0 nods, jitter 0.0 |
| gauntlet | 0/1, 0.0 ± -, 43.4 of 43.4 blocks left, turned 6°, 0.0 nods, jitter 0.0 |
