// Nonogram solver — graded entrypoint (main.ts, Node 22, builtins only).
//
// Port of the Python solver in nonogram.py (same algorithm, rewritten here
// in TypeScript): exact line solving with a prefix/suffix dynamic program,
// queue-based propagation to a fixed point, and depth-first backtracking
// that branches on the most-constrained line. Strengthened for the random
// dense puzzles this bounty draws (line solving alone cannot finish them):
// propagation tracks dirty lines only, so a search node re-solves just the
// lines a branch touched, and the root probes — trying each unknown cell
// both ways with line solving only and keeping what both trials agree
// on — which prunes the tree far more than line solving alone.
//
// Deterministic: no clock reads, no randomness, no network. Work is
// bounded by counters, never by the clock, so two runs agree byte for byte.
//
// Reads /input/<id>/puzzle.txt for every directory present (i001..i010)
// and writes /output/<id>/solution.txt ('#' filled, '.' empty, one line
// per row). MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override the paths
// for local testing, as the kit's starter does.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Line solving: prefix/suffix DP over one line.
// ---------------------------------------------------------------------------

// Tables for one line, or null when no placement fits `line`.
// fwd[k*(n+1)+i]: the first i cells can hold exactly the first k clues.
// bwd[k*(n+2)+i]: cells [i, n) can hold clues k..m-1.
function lineTables(
  line: Int8Array,
  n: number,
  clues: number[],
): { fwd: Uint8Array; bwd: Uint8Array; m: number; emptyBefore: Int32Array } | null {
  const m = clues.length;
  const emptyBefore = new Int32Array(n + 1);
  const filledBefore = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b] - emptyBefore[a] === 0;
  const noFilled = (a: number, b: number): boolean => filledBefore[b] - filledBefore[a] === 0;

  const w1 = n + 1;
  const fwd = new Uint8Array((m + 1) * w1);
  for (let i = 0; i <= n; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let k = 1; k <= m; k++) {
    const c = clues[k - 1];
    const base = k * w1;
    const prevBase = (k - 1) * w1;
    for (let i = 1; i <= n; i++) {
      let ok = line[i - 1] !== FILLED && fwd[base + i - 1] === 1;
      if (!ok) {
        const s = i - c;
        if (s >= 0 && noEmpty(s, i)) {
          if (k === 1) ok = fwd[s] === 1;
          else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prevBase + s - 1] === 1;
        }
      }
      fwd[base + i] = ok ? 1 : 0;
    }
  }
  if (fwd[m * w1 + n] !== 1) return null;

  const w2 = n + 2;
  const bwd = new Uint8Array((m + 1) * w2);
  for (let i = 0; i <= n; i++) bwd[m * w2 + i] = noFilled(i, n) ? 1 : 0;
  for (let k = m - 1; k >= 0; k--) {
    const c = clues[k];
    const base = k * w2;
    const nextBase = (k + 1) * w2;
    for (let i = n - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
      if (!ok) {
        const e = i + c;
        if (e <= n && noEmpty(i, e)) {
          if (k === m - 1) ok = bwd[m * w2 + e] === 1;
          else ok = e < n && line[e] !== FILLED && bwd[nextBase + e + 1] === 1;
        }
      }
      bwd[base + i] = ok ? 1 : 0;
    }
  }
  return { fwd, bwd, m, emptyBefore };
}

// Solve one line exactly: write every cell forced by all consistent
// placements into `out` (UNKNOWN where not forced). Returns false on
// contradiction. `line` and `out` are length-n buffers owned by the caller.
function solveLine(line: Int8Array, n: number, clues: number[], out: Int8Array): boolean {
  const t = lineTables(line, n, clues);
  if (t === null) return false;
  const { fwd, bwd, m, emptyBefore } = t;
  const w1 = n + 1;
  const w2 = n + 2;
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b] - emptyBefore[a] === 0;
  // canEmpty[c]: some k with fwd[k][c] and bwd[k][c+1].
  const canEmpty = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    if (line[c] === FILLED) continue;
    for (let k = 0; k <= m; k++) {
      if (fwd[k * w1 + c] === 1 && bwd[k * w2 + c + 1] === 1) {
        canEmpty[c] = 1;
        break;
      }
    }
  }
  // canFilled via a difference array over valid block starts (O(1) per
  // start with the prefix sums, not O(block length)).
  const fillMark = new Int32Array(n + 1);
  for (let j = 0; j < m; j++) {
    const c = clues[j];
    for (let s = 0; s + c <= n; s++) {
      const e = s + c;
      if (!noEmpty(s, e)) continue;
      const left =
        j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * w1 + s - 1] === 1;
      if (!left) continue;
      const right =
        j === m - 1
          ? bwd[m * w2 + e] === 1
          : e < n && line[e] !== FILLED && bwd[(j + 1) * w2 + e + 1] === 1;
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < n; c++) {
    run += fillMark[c];
    const f = run > 0;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// Number of placements of `clues` consistent with `line`, capped at `cap`.
// Counting DP: cnt[i][k] counts ways the first i cells hold the first k clues.
function countLinePlacements(line: Int8Array, n: number, clues: number[], cap: number): number {
  const m = clues.length;
  const stride = m + 1;
  const cnt = new Float64Array((n + 1) * stride);
  cnt[0] = 1;
  for (let i = 0; i < n; i++) {
    const base = i * stride;
    for (let k = 0; k <= m; k++) {
      const ways = cnt[base + k];
      if (ways === 0) continue;
      if (line[i] !== FILLED) {
        const idx = base + stride + k;
        cnt[idx] = Math.min(cap, cnt[idx] + ways);
      }
      if (k < m) {
        const c = clues[k];
        const e = i + c;
        if (e <= n) {
          let ok = true;
          for (let j = i; j < e; j++) if (line[j] === EMPTY) { ok = false; break; }
          if (ok && (e === n || line[e] !== FILLED)) {
            const nxt = e < n ? e + 1 : n;
            const idx = nxt * stride + k + 1;
            cnt[idx] = Math.min(cap, cnt[idx] + ways);
          }
        }
      }
    }
  }
  return cnt[n * stride + m];
}

// All placements of `clues` consistent with `line`, up to `limit`.
// Each placement is an Int8Array of FILLED/EMPTY. Walks the DP tables so
// only consistent placements are ever built.
function enumerateLinePlacements(
  line: Int8Array,
  n: number,
  clues: number[],
  limit: number,
): Int8Array[] {
  const t = lineTables(line, n, clues);
  if (t === null) return [];
  const { bwd, m, emptyBefore } = t;
  const w2 = n + 2;
  const noEmpty = (a: number, b: number): boolean => emptyBefore[b] - emptyBefore[a] === 0;
  const out: Int8Array[] = [];
  const current = new Int8Array(n);
  const walk = (i: number, k: number): void => {
    if (out.length >= limit) return;
    if (i === n) {
      if (k === m) out.push(current.slice());
      return;
    }
    if (line[i] !== FILLED && bwd[k * w2 + i + 1] === 1) {
      current[i] = EMPTY;
      walk(i + 1, k);
      if (out.length >= limit) return;
    }
    if (k < m) {
      const c = clues[k];
      const e = i + c;
      if (
        e <= n &&
        noEmpty(i, e) &&
        (e === n || line[e] !== FILLED) &&
        (e === n ? k + 1 === m : bwd[(k + 1) * w2 + e + 1] === 1)
      ) {
        for (let j = i; j < e; j++) current[j] = FILLED;
        if (e < n) current[e] = EMPTY;
        walk(e < n ? e + 1 : n, k + 1);
        for (let j = i; j < e; j++) current[j] = EMPTY;
        if (e < n) current[e] = EMPTY;
      }
    }
  };
  walk(0, 0);
  return out;
}

// ---------------------------------------------------------------------------
// Puzzle: flat grid, dirty-line propagation, probing, line-branching search.
// ---------------------------------------------------------------------------

type Settle = 'solved' | 'stuck' | 'contradiction';

class Solver {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
  grid: Int8Array;
  solution: Int8Array | null;
  nodes: number;
  lineSolves: number;
  budget: number;
  overBudget: boolean;
  // Reused scratch buffers (no per-call allocation in the hot loop).
  rowBuf: Int8Array;
  rowOut: Int8Array;
  colBuf: Int8Array;
  colOut: Int8Array;
  trialGrid: Int8Array;

  constructor(width: number, height: number, rows: number[][], cols: number[][]) {
    this.width = width;
    this.height = height;
    this.rows = rows;
    this.cols = cols;
    this.grid = new Int8Array(width * height); // all UNKNOWN (0)
    this.solution = null;
    this.nodes = 0;
    this.lineSolves = 0;
    // Deterministic cap on line solves per puzzle; hitting it still
    // leaves a valid (if unsolved) answer instead of blowing the wall.
    // At ~22k line solves a second, 100k is ~4.5 s: four hard puzzles
    // cost ~18 s and the solved ones ~4 s, ~22 s total — inside the
    // 60 s wall with room for a slower grader. The mid-size puzzles
    // need far less (75k at most on practice); the large ones do not
    // solve even at 1M, so a bigger budget only buys wall time.
    this.budget = 100000;
    this.overBudget = false;
    this.rowBuf = new Int8Array(width);
    this.rowOut = new Int8Array(width);
    this.colBuf = new Int8Array(height);
    this.colOut = new Int8Array(height);
    this.trialGrid = new Int8Array(width * height);
  }

  // Line solving to a fixed point on `grid`. Only the lines flagged in
  // `rowDirty` / `colDirty` are solved at first; a change dirties the
  // crossing lines. Pass null for a set to dirty all of it. Returns false
  // on contradiction. Counts every line solve against the budget.
  propagate(grid: Int8Array, rowDirty: Uint8Array | null, colDirty: Uint8Array | null): boolean {
    const W = this.width;
    const H = this.height;
    const rowQ: number[] = [];
    const colQ: number[] = [];
    const inRowQ = new Uint8Array(H);
    const inColQ = new Uint8Array(W);
    for (let r = 0; r < H; r++) if (rowDirty === null || rowDirty[r]) { rowQ.push(r); inRowQ[r] = 1; }
    for (let c = 0; c < W; c++) if (colDirty === null || colDirty[c]) { colQ.push(c); inColQ[c] = 1; }
    let rq = 0;
    let cq = 0;
    while (rq < rowQ.length || cq < colQ.length) {
      while (rq < rowQ.length) {
        const r = rowQ[rq++];
        inRowQ[r] = 0;
        for (let x = 0; x < W; x++) this.rowBuf[x] = grid[r * W + x];
        if (++this.lineSolves > this.budget) { this.overBudget = true; return false; }
        if (!solveLine(this.rowBuf, W, this.rows[r], this.rowOut)) return false;
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            grid[r * W + x] = this.rowOut[x];
            if (!inColQ[x]) { colQ.push(x); inColQ[x] = 1; }
          }
        }
      }
      while (cq < colQ.length) {
        const c = colQ[cq++];
        inColQ[c] = 0;
        for (let y = 0; y < H; y++) this.colBuf[y] = grid[y * W + c];
        if (++this.lineSolves > this.budget) { this.overBudget = true; return false; }
        if (!solveLine(this.colBuf, H, this.cols[c], this.colOut)) return false;
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            grid[y * W + c] = this.colOut[y];
            if (!inRowQ[y]) { rowQ.push(y); inRowQ[y] = 1; }
          }
        }
      }
    }
    return true;
  }

  isComplete(grid: Int8Array): boolean {
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return false;
    return true;
  }

  // One trial: copy `grid`, set `cell` to `value`, propagate from just
  // that cell's row and column. Returns the trial grid and its status.
  trial(grid: Int8Array, cell: number, value: number): { grid: Int8Array; status: Settle } {
    const g = this.trialGrid;
    g.set(grid);
    g[cell] = value;
    const r = (cell / this.width) | 0;
    const c = cell % this.width;
    const dr = new Uint8Array(this.height);
    const dc = new Uint8Array(this.width);
    dr[r] = 1;
    dc[c] = 1;
    if (!this.propagate(g, dr, dc)) return { grid: g, status: 'contradiction' };
    return { grid: g, status: this.isComplete(g) ? 'solved' : 'stuck' };
  }

  // Probing on `grid` (changed in place): line solving, then each unknown
  // cell tried filled and empty; a value that contradicts is ruled out,
  // the cells both trials agree on are set, until a full pass moves
  // nothing. Returns the status. A trial that solves the puzzle copies
  // the solution into `grid`. Probing is capped at 30k line solves:
  // on the largest puzzles one full pass alone costs more than that,
  // and the search still needs budget after the probe.
  probe(grid: Int8Array): Settle {
    // On the largest puzzles one full probe pass alone costs more than
    // the whole budget, so cap the probe there and leave budget for the
    // search; smaller puzzles probe to a fixed point (i005's root probe
    // needs ~75k line solves, and capping it there lost the puzzle).
    const cutoff =
      this.width * this.height > 2500 ? this.lineSolves + 30000 : Infinity;
    if (!this.propagate(grid, null, null)) return 'contradiction';
    if (this.isComplete(grid)) return 'solved';
    for (let moved = true; moved && !this.overBudget; ) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        if (this.overBudget || this.lineSolves >= cutoff) return 'stuck';
        const a = this.trial(grid, cell, FILLED);
        if (a.status === 'solved') {
          grid.set(a.grid);
          return 'solved';
        }
        // Trial grids share one scratch buffer: copy a's result before b
        // overwrites it. (a.grid is this.trialGrid.)
        const aCopy = a.status === 'contradiction' ? null : a.grid.slice();
        const b = this.trial(grid, cell, EMPTY);
        if (b.status === 'solved') {
          grid.set(b.grid);
          return 'solved';
        }
        if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
        if (a.status === 'contradiction') {
          grid.set(b.grid);
          moved = true;
        } else if (b.status === 'contradiction') {
          grid.set(aCopy!);
          moved = true;
        } else {
          let changed = false;
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && aCopy![i] !== UNKNOWN && aCopy![i] === b.grid[i]) {
              grid[i] = aCopy![i];
              changed = true;
            }
          }
          if (changed) {
            moved = true;
            if (!this.propagate(grid, null, null)) return 'contradiction';
            if (this.isComplete(grid)) return 'solved';
          }
        }
      }
    }
    return this.overBudget ? 'stuck' : this.isComplete(grid) ? 'solved' : 'stuck';
  }

  // The incomplete line with the fewest consistent placements, counted
  // for the few lines with the fewest unknown cells (counting every line
  // each node was the v1 bottleneck). Returns null when no incomplete
  // line exists. `placements` is empty when the best count is too large
  // to enumerate, in which case the caller branches on one of its cells.
  branchLine(
    grid: Int8Array,
  ): { axis: number; idx: number; placements: Int8Array[]; cell: number } | null {
    const W = this.width;
    const H = this.height;
    const ENUM_LIMIT = 5000;
    // Collect the lines with the smallest slack — the free cells beyond
    // what the clues minimally need. Placement count grows with slack,
    // so a small-slack line branches on few placements even when it
    // still has many unknown cells (unknown count alone was a poor
    // proxy for that, and missed the strongest branch lines).
    const cands: { axis: number; idx: number; unknown: number; first: number; slack: number }[] = [];
    const consider = (axis: number, idx: number, unknown: number, first: number, slack: number): void => {
      if (unknown === 0) return;
      cands.push({ axis, idx, unknown, first, slack });
      cands.sort((a, b) => a.slack - b.slack || a.unknown - b.unknown);
      if (cands.length > 8) cands.pop();
    };
    for (let r = 0; r < H; r++) {
      let n = 0;
      let first = -1;
      let sum = 0;
      for (const c of this.rows[r]) sum += c;
      for (let x = 0; x < W; x++) {
        if (grid[r * W + x] === UNKNOWN) { n++; if (first < 0) first = r * W + x; }
      }
      consider(0, r, n, first, W - sum - Math.max(0, this.rows[r].length - 1));
    }
    for (let c = 0; c < W; c++) {
      let n = 0;
      let first = -1;
      let sum = 0;
      for (const v of this.cols[c]) sum += v;
      for (let y = 0; y < H; y++) {
        if (grid[y * W + c] === UNKNOWN) { n++; if (first < 0) first = y * W + c; }
      }
      consider(1, c, n, first, H - sum - Math.max(0, this.cols[c].length - 1));
    }
    if (cands.length === 0) return null;
    let best = cands[0];
    let bestCount = Infinity;
    let bestPlacements: Int8Array[] = [];
    for (const cand of cands) {
      let line: Int8Array;
      let n: number;
      let clues: number[];
      if (cand.axis === 0) {
        for (let x = 0; x < W; x++) this.rowBuf[x] = grid[cand.idx * W + x];
        line = this.rowBuf; n = W; clues = this.rows[cand.idx];
      } else {
        for (let y = 0; y < H; y++) this.colBuf[y] = grid[y * W + cand.idx];
        line = this.colBuf; n = H; clues = this.cols[cand.idx];
      }
      const count = countLinePlacements(line, n, clues, ENUM_LIMIT + 1);
      if (count > 1 && count < bestCount) {
        best = cand;
        bestCount = count;
        bestPlacements = count <= ENUM_LIMIT ? enumerateLinePlacements(line, n, clues, ENUM_LIMIT) : [];
        if (count === 2) break; // cannot do better than a binary branch
      }
    }
    return { axis: best.axis, idx: best.idx, placements: bestPlacements, cell: best.first };
  }

  // Depth-first search for one solution. `depth` counts branching levels;
  // probing runs only at the root: with slack-based branching the tree
  // is narrower, and re-probing children cost more than it saved.
  // Returns true when a solution was stored.
  search(grid: Int8Array, rowDirty: Uint8Array | null, colDirty: Uint8Array | null, depth: number): boolean {
    this.nodes++;
    if (this.overBudget) return false;
    let status: Settle;
    if (depth === 0) {
      status = this.probe(grid);
    } else {
      if (!this.propagate(grid, rowDirty, colDirty)) return false;
      status = this.isComplete(grid) ? 'solved' : 'stuck';
    }
    if (status === 'contradiction') return false;
    if (status === 'solved') {
      this.solution = grid.slice();
      return true;
    }
    const branch = this.branchLine(grid);
    if (branch === null) return false; // complete, but propagate said otherwise: cannot happen
    if (branch.placements.length > 0) {
      for (const placement of branch.placements) {
        const g = grid.slice();
        const dr = new Uint8Array(this.height);
        const dc = new Uint8Array(this.width);
        if (branch.axis === 0) {
          // Only the columns whose cell actually changed need solving;
          // the placed row itself is consistent by enumeration.
          for (let x = 0; x < this.width; x++) {
            const v = placement[x];
            if (g[branch.idx * this.width + x] !== v) {
              g[branch.idx * this.width + x] = v;
              dc[x] = 1;
            }
          }
        } else {
          for (let y = 0; y < this.height; y++) {
            const v = placement[y];
            if (g[y * this.width + branch.idx] !== v) {
              g[y * this.width + branch.idx] = v;
              dr[y] = 1;
            }
          }
        }
        if (this.search(g, dr, dc, depth + 1)) return true;
        if (this.overBudget) return false;
      }
      return false;
    }
    // Placements too many to enumerate: branch on one cell of the line.
    const cell = branch.cell;
    const r = (cell / this.width) | 0;
    const c = cell % this.width;
    for (const value of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = value;
      const dr = new Uint8Array(this.height);
      const dc = new Uint8Array(this.width);
      dr[r] = 1;
      dc[c] = 1;
      if (this.search(g, dr, dc, depth + 1)) return true;
      if (this.overBudget) return false;
    }
    return false;
  }

  solve(): boolean {
    const ok = this.search(this.grid, null, null, 0);
    if (ok && this.solution !== null) this.grid.set(this.solution);
    return ok;
  }

  render(): string {
    const lines: string[] = [];
    for (let r = 0; r < this.height; r++) {
      let s = '';
      for (let x = 0; x < this.width; x++) {
        s += this.grid[r * this.width + x] === FILLED ? '#' : '.';
      }
      lines.push(s);
    }
    return lines.join('\n') + '\n';
  }
}

// ---------------------------------------------------------------------------
// puzzle.txt: "<width> <height>", then one clue line a row, then one a
// column; an empty line's clue is "0".
// ---------------------------------------------------------------------------

function readPuzzle(text: string): { width: number; height: number; rows: number[][]; cols: number[][] } {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l: string): number[] => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT).sort()) {
  const puzzle = readPuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
  const solver = new Solver(puzzle.width, puzzle.height, puzzle.rows, puzzle.cols);
  const solved = solver.solve();
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), solver.render());
  // Diagnostics on stderr only; stdout stays clean.
  console.error(`${id}: ${puzzle.width}x${puzzle.height} ${solved ? 'solved' : 'UNSOLVED'} nodes=${solver.nodes} lineSolves=${solver.lineSolves}`);
}
