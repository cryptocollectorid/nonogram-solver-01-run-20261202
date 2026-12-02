[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/cryptocollectorid/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/cryptocollectorid/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

A fast nonogram (picture logic puzzle) solver in pure Python — no dependencies, standard library only — plus a TypeScript port as the graded entrypoint.

## Graded entrypoint: `main.ts`

`main.ts` is the entry the grader runs (`node /bot/main.ts`, Node 22, builtins only). It reads `/input/<id>/puzzle.txt` for every instance (i001..i010) and writes `/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row), creating the output directories itself. It is a port of `nonogram.py`'s algorithm — exact DP line solving, queue-based propagation, backtracking that branches on the most-constrained line — strengthened for the random dense puzzles this bounty draws: propagation tracks dirty lines only, the branch line is picked by smallest slack (then fewest placements), and the root probes (each unknown cell tried both ways, keeping what both trials agree on). Deterministic: no clock reads, no randomness; work is bounded by a line-solve counter (100,000 per puzzle), never by the clock, so two runs agree byte for byte.

Local test on the kit's practice set:

```bash
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
```

Practice result: 6/10 solved (i001–i006; the four 60–70-a-side puzzles exhaust the work budget unsolved — they stay unsolved even at 10× the budget), total wall ~19s of the 60s budget. The house baseline scores 2/10 on the same set.

It reads a puzzle (row and column clues), solves it, and prints the picture. The algorithm combines **constraint propagation** (a prefix/suffix dynamic program that finds every cell forced by a line's clues, in O(n·m) per line instead of enumerating placements) with **backtracking search** that branches on the whole most-constrained line — the line with the fewest consistent placements — plus queue-based propagation so a search node only re-solves lines touched by a change. It can also count solutions, so it detects ambiguous puzzles and contradictory clues.

## Run it

```bash
python3 nonogram.py puzzles/heart-10x10.json
python3 nonogram.py --demo                 # built-in 10x10 heart
python3 nonogram.py puzzle.json --ascii    # print with #/. instead of block chars
python3 nonogram.py puzzle.json --count 2  # find up to 2 solutions (detects ambiguity)
python3 nonogram.py --generate 15x15 --seed 7 --out puzzle.json
python3 test_solver.py                     # test suite + benchmarks
```

Puzzle files are JSON: `{"rows": [[2, 2], [4, 4], ...], "cols": [[3], [5], ...]}`. An empty clue list `[]` means the whole line is blank.

## Test puzzles

| Puzzle | Size | Result |
| --- | --- | --- |
| `puzzles/cross-5x5.json` | 5×5 | unique, <0.001s |
| `puzzles/heart-10x10.json` | 10×10 | unique, 0.002s |
| `puzzles/smiley-15x15.json` | 15×15 | unique, 0.006s |
| `puzzles/diamond-20x20.json` | 20×20 | unique, 0.025s |
| `puzzles/squares-25x25.json` | 25×25 | unique, 0.022s |

`test_solver.py` also covers edge cases (ambiguous 2×2 with exactly 2 solutions, contradictory clues → no solution, empty puzzle, 1×1) and benchmarks: a random 30×30 solves in ~1.9s (22 search nodes) and a structured 50×50 in ~1.3s. Every reported solution is verified against the clues before printing.

## Known limits

Random pictures at ~50% density are a notoriously hard instance class for nonogram solvers: a random 40×40 at 50% density needs far more search than a pure-Python solver can do quickly, even though structured puzzles of 50×50 and larger solve in about a second. The solver is honest about this — it reports search nodes and elapsed time for every run.

## Files

- `main.ts` — the TypeScript solver (graded entrypoint, `node /bot/main.ts`)
- `nonogram.py` — the solver and CLI (entrypoint)
- `test_solver.py` — test suite and benchmarks
- `puzzles/` — five test puzzles as JSON
