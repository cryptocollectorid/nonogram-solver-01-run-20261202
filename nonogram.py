#!/usr/bin/env python3
"""Nonogram solver — constraint propagation + backtracking search.

Reads a nonogram puzzle (row and column clues) from a JSON file or from
the command line, solves it, and prints the solved grid.

Puzzle JSON format:
    {"rows": [[3], [1, 1], ...], "cols": [[2], [1, 1], ...]}
An empty clue list [] means the whole line is blank.

Usage:
    python3 nonogram.py puzzle.json
    python3 nonogram.py puzzle.json --ascii
    python3 nonogram.py --demo            # solve a built-in 10x10 puzzle
    python3 nonogram.py puzzle.json --count 2   # count up to 2 solutions
    python3 nonogram.py --generate 15x15 --seed 7 --out puzzle.json
"""

import argparse
import json
import random
import sys
import time

UNKNOWN = -1
EMPTY = 0
FILLED = 1


def _line_tables(known, length, clues):
    """Prefix/suffix DP tables for one line, or None if inconsistent.

    can[i][k]: the first i cells can hold exactly the first k clues.
    suf[i][k]: cells from i onward can hold clues k..m-1.
    """
    n = length
    m = len(clues)
    can = [[False] * (m + 1) for _ in range(n + 1)]
    can[0][0] = True
    for i in range(1, n + 1):
        can[i][0] = can[i - 1][0] and known[i - 1] != FILLED
        for k in range(1, m + 1):
            if known[i - 1] != FILLED and can[i - 1][k]:
                can[i][k] = True  # cell i-1 stays empty
                continue
            c = clues[k - 1]
            if i >= c:
                s = i - c
                block_ok = all(known[j] != EMPTY for j in range(s, i))
                sep_ok = s == 0 or known[s - 1] != FILLED
                prev = can[s - 1][k - 1] if s > 0 else (k - 1 == 0)
                if block_ok and sep_ok and prev:
                    can[i][k] = True
    if not can[n][m]:
        return None
    suf = [[False] * (m + 1) for _ in range(n + 1)]
    suf[n][m] = True
    for i in range(n - 1, -1, -1):
        for k in range(m, -1, -1):
            if known[i] != FILLED and suf[i + 1][k]:
                suf[i][k] = True  # cell i stays empty
                continue
            if k < m:
                c = clues[k]
                e = i + c
                block_ok = e <= n and all(known[j] != EMPTY for j in range(i, e))
                sep_ok = e == n or (e < n and known[e] != FILLED)
                nxt = suf[e + 1][k + 1] if e < n else (k + 1 == m)
                if block_ok and sep_ok and nxt:
                    suf[i][k] = True
    return can, suf


def solve_line(known, length, clues):
    """Propagate one line: return the cells forced by all consistent placements.

    `known` is a list of UNKNOWN/EMPTY/FILLED. Returns a new list with every
    cell that is the same in *all* placements compatible with `known`, or
    None when no placement is compatible (contradiction).

    Uses a prefix/suffix dynamic program instead of enumerating placements:
    enumerating placements is exponential on sparse lines (a 40-cell line
    with many 1-blocks has billions of them), while this DP is O(n * m)
    for a line of n cells and m clues.
    """
    n = length
    m = len(clues)
    tables = _line_tables(known, length, clues)
    if tables is None:
        return None
    can, suf = tables
    result = list(known)
    for i in range(n):
        can_empty = known[i] != FILLED and any(
            can[i][k] and suf[i + 1][k] for k in range(m + 1)
        )
        can_filled = False
        if known[i] != EMPTY:
            for j in range(m):
                c = clues[j]
                for s in range(max(0, i - c + 1), min(i, n - c) + 1):
                    e = s + c
                    if any(known[t] == EMPTY for t in range(s, e)):
                        continue
                    if s > 0 and known[s - 1] == FILLED:
                        continue
                    if e < n and known[e] == FILLED:
                        continue
                    prev = can[s - 1][j] if s > 0 else (j == 0)
                    nxt = suf[e + 1][j + 1] if e < n else (j + 1 == m)
                    if prev and nxt:
                        can_filled = True
                        break
                if can_filled:
                    break
        if can_filled and not can_empty:
            result[i] = FILLED
        elif can_empty and not can_filled:
            result[i] = EMPTY
        elif not can_filled and not can_empty:
            return None
    return result


def count_line_placements(known, length, clues, cap=100000):
    """Number of placements of `clues` consistent with `known`, capped at `cap`.

    Counting DP: cnt[i][k] counts ways the first i cells hold the first k
    clues. Used to pick the most constrained line to branch on.
    """
    n, m = length, len(clues)
    cnt = [[0] * (m + 1) for _ in range(n + 1)]
    cnt[0][0] = 1
    for i in range(n):
        for k in range(m + 1):
            ways = cnt[i][k]
            if not ways:
                continue
            if known[i] != FILLED:
                cnt[i + 1][k] = min(cap, cnt[i + 1][k] + ways)
            if k < m:
                c = clues[k]
                e = i + c
                if e <= n and all(known[j] != EMPTY for j in range(i, e)):
                    if e == n or known[e] != FILLED:
                        nxt = e + 1 if e < n else n
                        cnt[nxt][k + 1] = min(cap, cnt[nxt][k + 1] + ways)
    return cnt[n][m]


def enumerate_line_placements(known, length, clues, limit=500):
    """All placements of `clues` consistent with `known`, up to `limit`.

    Each placement is a list of EMPTY/FILLED. Enumerated by walking the
    prefix/suffix tables, so only consistent placements are ever built.
    """
    tables = _line_tables(known, length, clues)
    if tables is None:
        return []
    can, suf = tables
    n, m = length, len(clues)
    out = []
    current = [EMPTY] * n

    def walk(i, k):
        if len(out) >= limit:
            return
        if i == n:
            if k == m:
                out.append(list(current))
            return
        if known[i] != FILLED and suf[i + 1][k]:
            current[i] = EMPTY
            walk(i + 1, k)
        if k < m and len(out) < limit:
            c = clues[k]
            e = i + c
            if (
                e <= n
                and all(known[j] != EMPTY for j in range(i, e))
                and (e == n or known[e] != FILLED)
                and (suf[e + 1][k + 1] if e < n else k + 1 == m)
            ):
                for j in range(i, e):
                    current[j] = FILLED
                if e < n:
                    current[e] = EMPTY
                walk(e + 1 if e < n else n, k + 1)
                for j in range(i, e):
                    current[j] = EMPTY
                if e < n:
                    current[e] = EMPTY

    walk(0, 0)
    return out


class Nonogram:
    def __init__(self, rows, cols):
        self.rows = [list(c) for c in rows]
        self.cols = [list(c) for c in cols]
        self.height = len(rows)
        self.width = len(cols)
        if any(sum(c) + max(len(c) - 1, 0) > self.width for c in self.rows):
            raise ValueError("a row clue does not fit the puzzle width")
        if any(sum(c) + max(len(c) - 1, 0) > self.height for c in self.cols):
            raise ValueError("a column clue does not fit the puzzle height")
        self.grid = [[UNKNOWN] * self.width for _ in range(self.height)]
        self.nodes = 0  # backtracking nodes visited (diagnostics)

    # -- constraint propagation -------------------------------------------
    def propagate(self):
        """Apply line solving until fixpoint. False on contradiction.

        Queue-based: only lines touched by a change are re-solved, so a
        search node costs O(changed lines), not O(all lines).
        """
        from collections import deque

        queue = deque()
        in_queue = set()
        for r in range(self.height):
            queue.append(("row", r))
            in_queue.add(("row", r))
        for c in range(self.width):
            queue.append(("col", c))
            in_queue.add(("col", c))
        while queue:
            axis, idx = queue.popleft()
            in_queue.discard((axis, idx))
            if axis == "row":
                new = solve_line(self.grid[idx], self.width, self.rows[idx])
                if new is None:
                    return False
                if new != self.grid[idx]:
                    self.grid[idx] = new
                    for c in range(self.width):
                        if ("col", c) not in in_queue:
                            queue.append(("col", c))
                            in_queue.add(("col", c))
            else:
                col = [self.grid[r][idx] for r in range(self.height)]
                new = solve_line(col, self.height, self.cols[idx])
                if new is None:
                    return False
                if new != col:
                    for r in range(self.height):
                        self.grid[r][idx] = new[r]
                    for r in range(self.height):
                        if ("row", r) not in in_queue:
                            queue.append(("row", r))
                            in_queue.add(("row", r))
        return True

    def is_complete(self):
        return all(v != UNKNOWN for row in self.grid for v in row)

    def branch_cell(self):
        """Pick the most constrained unknown cell (fewest free neighbours).

        Prefers a cell on a line with the fewest compatible placements,
        which keeps the search tree small.
        """
        best = None
        best_score = None
        for r in range(self.height):
            for c in range(self.width):
                if self.grid[r][c] != UNKNOWN:
                    continue
                # Score: number of unknown cells sharing its row/column.
                row_unknown = sum(1 for v in self.grid[r] if v == UNKNOWN)
                col_unknown = sum(
                    1 for rr in range(self.height) if self.grid[rr][c] == UNKNOWN
                )
                score = row_unknown + col_unknown
                if best_score is None or score < best_score:
                    best, best_score = (r, c), score
        return best

    def best_line(self):
        """The (axis, index, placements) with the fewest consistent placements.

        Branching on a whole line prunes far more than branching on one
        cell: every placement tried fixes an entire row or column at once.
        Returns None when every line is already forced (count <= 1).
        """
        best = None
        for r in range(self.height):
            if UNKNOWN not in self.grid[r]:
                continue
            count = count_line_placements(self.grid[r], self.width, self.rows[r])
            if 1 < count < (best[2] if best else float("inf")):
                best = ("row", r, count)
        for c in range(self.width):
            col = [self.grid[r][c] for r in range(self.height)]
            if UNKNOWN not in col:
                continue
            count = count_line_placements(col, self.height, self.cols[c])
            if 1 < count < (best[2] if best else float("inf")):
                best = ("col", c, count)
        if best is None or best[2] > 500:
            return None
        axis, idx, _ = best
        if axis == "row":
            line = self.grid[idx]
            places = enumerate_line_placements(line, self.width, self.rows[idx])
        else:
            line = [self.grid[r][idx] for r in range(self.height)]
            places = enumerate_line_placements(line, self.height, self.cols[idx])
        return axis, idx, places

    # -- search ------------------------------------------------------------
    def _search(self, limit, solutions):
        self.nodes += 1
        if len(solutions) >= limit:
            return
        if not self.propagate():
            return
        if self.is_complete():
            solutions.append([row[:] for row in self.grid])
            return
        saved = [row[:] for row in self.grid]
        branch = self.best_line()
        if branch is not None:
            axis, idx, places = branch
            for placement in places:
                self.grid = [row[:] for row in saved]
                if axis == "row":
                    self.grid[idx] = list(placement)
                else:
                    for r in range(self.height):
                        self.grid[r][idx] = placement[r]
                self._search(limit, solutions)
                if len(solutions) >= limit:
                    break
            self.grid = saved
            return
        # No line is enumerable cheaply: fall back to single-cell branching.
        cell = self.branch_cell()
        r, c = cell
        for value in (FILLED, EMPTY):
            self.grid = [row[:] for row in saved]
            self.grid[r][c] = value
            self._search(limit, solutions)
            if len(solutions) >= limit:
                return
        self.grid = saved

    def solve(self, limit=1):
        """Find up to `limit` solutions. Returns a list of grids."""
        solutions = []
        self._search(limit, solutions)
        return solutions

    # -- output ------------------------------------------------------------
    def render(self, grid=None, ascii_mode=False):
        grid = grid if grid is not None else self.grid
        filled = "#" if ascii_mode else "█"
        empty = "." if ascii_mode else "·"
        lines = []
        for row in grid:
            lines.append(
                "".join(
                    filled if v == FILLED else empty if v == EMPTY else "?"
                    for v in row
                )
            )
        return "\n".join(lines)


def generate_puzzle(width, height, density=0.45, seed=None):
    """Generate a random puzzle from a random picture.

    Returns (rows, cols, picture). The picture is always *a* solution; the
    caller should check uniqueness with solve(limit=2) — random pictures
    are usually unique, but not guaranteed.
    """
    rng = random.Random(seed)
    picture = [
        [1 if rng.random() < density else 0 for _ in range(width)]
        for _ in range(height)
    ]
    rows, cols = clues_from_grid(picture)
    return rows, cols, picture


def clues_from_grid(grid):
    """Derive row/column clues from a solved picture (for test generation)."""
    rows, cols = [], []
    for row in grid:
        clues, run = [], 0
        for v in row:
            if v:
                run += 1
            elif run:
                clues.append(run)
                run = 0
        if run:
            clues.append(run)
        rows.append(clues)
    for c in range(len(grid[0])):
        clues, run = [], 0
        for r in range(len(grid)):
            if grid[r][c]:
                run += 1
            elif run:
                clues.append(run)
                run = 0
        if run:
            clues.append(run)
        cols.append(clues)
    return rows, cols


def verify(grid, rows, cols):
    """True when `grid` satisfies every row and column clue."""
    r2, c2 = clues_from_grid(grid)
    return r2 == [list(c) for c in rows] and c2 == [list(c) for c in cols]


def load_puzzle(path):
    with open(path) as f:
        data = json.load(f)
    if isinstance(data, dict):
        return data["rows"], data["cols"]
    raise ValueError("puzzle file must be a JSON object with 'rows' and 'cols'")


DEMO = {
    # 10x10 heart (same picture as puzzles/heart-10x10.json)
    "rows": [[2, 2], [4, 4], [10], [10], [8], [6], [4], [2], [], []],
    "cols": [[3], [5], [6], [6], [6], [8], [7], [5], [4], [2]],
}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Nonogram solver")
    parser.add_argument("puzzle", nargs="?", help="puzzle JSON file")
    parser.add_argument("--demo", action="store_true", help="solve the built-in demo puzzle")
    parser.add_argument("--ascii", action="store_true", help="print with #/. instead of block chars")
    parser.add_argument("--count", type=int, default=1, help="find up to N solutions (default 1)")
    parser.add_argument("--quiet", action="store_true", help="print only the grid")
    parser.add_argument("--generate", metavar="WxH", help="generate a random puzzle of this size, e.g. 15x15")
    parser.add_argument("--density", type=float, default=0.45, help="fill density for --generate (default 0.45)")
    parser.add_argument("--seed", type=int, default=None, help="random seed for --generate")
    parser.add_argument("--out", metavar="FILE", help="with --generate, write the puzzle JSON here")
    args = parser.parse_args(argv)

    if args.generate:
        try:
            width, height = (int(x) for x in args.generate.lower().split("x"))
        except ValueError:
            parser.error("--generate takes WxH, e.g. 15x15")
        rows, cols, picture = generate_puzzle(width, height, args.density, args.seed)
        puzzle = Nonogram(rows, cols)
        start = time.perf_counter()
        solutions = puzzle.solve(limit=2)
        elapsed = time.perf_counter() - start
        unique = len(solutions) == 1
        print(f"Generated {height}x{width} (density {args.density}, seed {args.seed}): "
              f"{len(solutions)} solution(s) in {elapsed:.3f}s — "
              f"{'unique' if unique else 'AMBIGUOUS, regenerate with another seed'}")
        if args.out:
            with open(args.out, "w") as f:
                json.dump({"rows": rows, "cols": cols}, f, indent=1)
            print(f"Wrote {args.out}")
        print(puzzle.render(picture, ascii_mode=args.ascii))
        return 0

    if args.demo:
        rows, cols = DEMO["rows"], DEMO["cols"]
    elif args.puzzle:
        rows, cols = load_puzzle(args.puzzle)
    else:
        parser.error("give a puzzle file or --demo")

    puzzle = Nonogram(rows, cols)
    start = time.perf_counter()
    solutions = puzzle.solve(limit=max(1, args.count))
    elapsed = time.perf_counter() - start

    if not solutions:
        print("No solution — the clues are contradictory.")
        return 1
    if not args.quiet:
        n = len(solutions)
        print(f"Solved {puzzle.height}x{puzzle.width} in {elapsed:.3f}s "
              f"({puzzle.nodes} search nodes, {n} solution{'s' if n > 1 else ''} found)")
        if n > 1:
            print("Note: the puzzle is ambiguous — showing the first solution.")
        print(f"Verified: {verify(solutions[0], rows, cols)}")
    print(puzzle.render(solutions[0], ascii_mode=args.ascii))
    return 0


if __name__ == "__main__":
    sys.exit(main())
