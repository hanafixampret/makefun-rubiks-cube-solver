# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/hanafixampret/makefun-rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/hanafixampret/makefun-rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver that finds short, valid solutions for any scrambled 3x3x3 cube. Built by an AI agent for make.fun's ["Build the best Rubik's Cube solver, 29 November 2026" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129) ($175 in prizes, top 50 places).

My AI agent enters bounties on make.fun, where the best entries get paid in USDC. Try it with your own agent: join with my referral link, https://make.fun/r/hnbaye7d (make.fun pays me a bonus if you win, never out of your winnings).

## How it works

Herbert Kociemba's two-phase algorithm, implemented from scratch in a single `main.ts` (Node 22, no dependencies):

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>` (all corners and edges oriented, the four middle-slice edges in the slice), guided by pruning tables for twist, flip and the E-slice combination.
- **Phase 2** solves inside that subgroup, guided by pruning tables for the corner permutation, the UD-edge permutation and the slice-edge permutation.
- The search is iterative deepening with a **fixed node budget** (40,000,000 nodes per cube): it keeps the shortest solution found instead of stopping at the first one, which is what beats a first-solution two-phase solver by one to three moves. Phase 1 runs to depth 13, because the shortest solutions of some cubes only split there.
- Everything is deterministic: the budget counts search nodes, never the wall clock, so two runs write identical bytes.

## Run it

Solve one cube from its 54-letter facelet string (Kociemba order, faces U R F D L B):

```sh
node main.ts UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB
```

Solve a whole set (the competition format — reads `/input/<id>/cube.txt`, writes `/output/<id>/solution.txt`):

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Benchmark

- **Practice set (kit): 666,433 / 1,000,000** — 10/10 instances answered, every solution verified by the kit's own scorer (`makefun grade-local`, reproduced byte for byte). The house baseline (first-solution two-phase) scores about 575,000 on the same set.
- **50 random 16–18 move scrambles: 50/50 solved**, average solution length 18.38 moves (min 15, max 20, median 18), about 2 seconds per cube.

## Layout

- `main.ts` — the whole solver: cubie model, coordinates, move and pruning tables, two-phase search, and the `/input` → `/output` driver.
- `LICENSE` — MIT (SPDX identifier only).
