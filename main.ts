// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Approach: exact line solving by dynamic programming (every placement of the
// blocks consistent with the known cells, intersected), propagated to a fixed
// point over rows and columns, then probing at the root (each unknown cell
// tried both ways; a contradicting value is ruled out) and depth-first
// search. At each search node the most constrained line is branched on: if
// it has only a few placements they are tried one by one, otherwise its
// first unknown cell is tried filled, then empty. Propagation is seeded:
// a grid already at a fixed point only re-solves the lines a change
// touched, so trial propagations cost a handful of line solves.
// Deterministic: no clock, no randomness; the work budget is a count of
// line solves, so two runs write identical bytes.
//
// Plain JavaScript in a .ts file (no TypeScript-only syntax), Node built-ins
// only. Runs as: node main.ts (or node /bot/main.ts in the sandbox), reading
// /input/<id>/puzzle.txt (or $MAKEFUN_INPUT_DIR) and writing
// /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------- parsing

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(p, grid) {
  const out = [];
  for (let y = 0; y < p.height; y++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------- scratch

// Reused working arrays for one puzzle, so the hot line solver allocates
// nothing per call. maxL is the longest line, maxK the longest clue.
function makeScratch(maxL, maxK) {
  return {
    fwd: new Uint8Array((maxK + 1) * (maxL + 1)),
    bwd: new Uint8Array((maxK + 1) * (maxL + 1)),
    prefF: new Int32Array(maxL + 1),
    prefE: new Int32Array(maxL + 1),
    canE: new Uint8Array(maxL),
    diff: new Int32Array(maxL + 1),
    lineBuf: new Int8Array(maxL),
    outBuf: new Int8Array(maxL),
    suf: new Int32Array(maxK + 1),
    dirtyR: new Uint8Array(maxL),
    dirtyC: new Uint8Array(maxL),
  };
}

// ---------------------------------------------------------------- line DP
//
// solveLine(line, clue, out, S): writes into out every cell all placements
// of the blocks agree on, and answers false when no placement fits.
// fwd[j][i] = the first j blocks fit in the first i cells; bwd[j][i] =
// blocks j..k-1 fit in cells [i, L). A cell can be empty when some split
// puts j blocks before it and the rest after it; it can be filled when some
// block placement covers it.

function solveLine(line, clue, out, S) {
  const L = line.length;
  const k = clue.length;
  const stride = L + 1;
  const { fwd, bwd, prefF, prefE, canE, diff } = S;
  for (let i = 0; i < L; i++) {
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noF = (a, b) => prefF[b] - prefF[a] === 0;
  const noE = (a, b) => prefE[b] - prefE[a] === 0;

  for (let i = 0; i <= L; i++) fwd[i] = noF(0, i) ? 1 : 0;
  // Boundary cells the loops below never write: no block fits in zero
  // cells. They must be set explicitly, or a reused scratch keeps stale
  // values from a line of a different length behind them.
  for (let j = 1; j <= k; j++) fwd[j * stride] = 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * stride;
    const prev = (j - 1) * stride;
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      if (line[i - 1] !== FILLED && fwd[base + i - 1]) ok = 1;
      else {
        const s = i - len;
        if (s >= 0 && noE(s, i)) {
          if (j === 1) ok = fwd[s] ? 1 : 0;
          else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1]) ok = 1;
        }
      }
      fwd[base + i] = ok;
    }
  }
  if (!fwd[k * stride + L]) return false;

  for (let i = 0; i <= L; i++) bwd[k * stride + i] = noF(i, L) ? 1 : 0;
  // Same boundary rule: no block fits past the line's end.
  for (let j = 0; j < k; j++) bwd[j * stride + L] = 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * stride;
    const next = (j + 1) * stride;
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      if (line[i] !== FILLED && bwd[base + i + 1]) ok = 1;
      else {
        const e = i + len;
        if (e <= L && noE(i, e)) {
          if (j === k - 1) ok = bwd[k * stride + e] ? 1 : 0;
          else if (e < L && line[e] !== FILLED && bwd[next + e + 1]) ok = 1;
        }
      }
      bwd[base + i] = ok;
    }
  }

  for (let c = 0; c < L; c++) {
    let e = 0;
    if (line[c] !== FILLED) {
      for (let j = 0; j <= k; j++) {
        if (fwd[j * stride + c] && bwd[j * stride + c + 1]) { e = 1; break; }
      }
    }
    canE[c] = e;
  }

  for (let i = 0; i <= L; i++) diff[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    const base = j * stride;
    const next = (j + 1) * stride;
    for (let s = 0; s + len <= L; s++) {
      if (!noE(s, s + len)) continue;
      let left;
      if (j === 0) left = fwd[s] === 1;
      else left = s >= 1 && line[s - 1] !== FILLED && fwd[base + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      let right;
      if (j === k - 1) right = bwd[k * stride + e] === 1;
      else right = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
      if (!right) continue;
      diff[s] += 1;
      diff[e] -= 1;
    }
  }

  let run = 0;
  for (let c = 0; c < L; c++) {
    run += diff[c];
    const f = run > 0;
    const e = canE[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// ---------------------------------------------------------------- verify

function sameClue(grid, start, n, step, clue) {
  let run = 0;
  let j = 0;
  for (let i = 0; i < n; i++) {
    const c = grid[start + i * step];
    if (c === FILLED) run++;
    else if (run > 0) {
      if (j >= clue.length || clue[j] !== run) return false;
      j++;
      run = 0;
    }
  }
  if (run > 0) {
    if (j >= clue.length || clue[j] !== run) return false;
    j++;
  }
  return j === clue.length;
}

function verify(p, grid) {
  const { width: W, height: H, rows, cols } = p;
  for (let y = 0; y < H; y++) if (!sameClue(grid, y * W, W, 1, rows[y])) return false;
  for (let x = 0; x < W; x++) if (!sameClue(grid, x, H, W, cols[x])) return false;
  return true;
}

// ---------------------------------------------------------------- propagate

// Line solving to a fixed point on grid (changed in place), only re-solving
// lines a change touched. Answers 'solved', 'stuck' or 'contradiction'.
// work.count counts the line solves spent; past work.limit it stops stuck.
// Seeds: seedR/seedC mark the lines to start from (-2 = all lines, -1 =
// none, >= 0 = that one line). A grid already at a fixed point except for
// one changed cell only needs that cell's row and column seeded: the
// cascade reaches everything the change affects, and every other line is
// skipped instead of re-solved from scratch. This is what makes trial
// propagations (probing, branching) cheap.
function propagate(p, grid, S, work, seedR = -2, seedC = -2) {
  const { width: W, height: H, rows, cols } = p;
  const dirtyR = S.dirtyR;
  const dirtyC = S.dirtyC;
  dirtyR.fill(0, 0, H);
  dirtyC.fill(0, 0, W);
  if (seedR === -2) dirtyR.fill(1, 0, H);
  else if (seedR >= 0) dirtyR[seedR] = 1;
  if (seedC === -2) dirtyC.fill(1, 0, W);
  else if (seedC >= 0) dirtyC[seedC] = 1;
  const { lineBuf, outBuf } = S;
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!dirtyR[y]) continue;
      dirtyR[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) {
        lineBuf[x] = grid[y * W + x];
        if (lineBuf[x] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      work.count++;
      if (work.count > work.limit) return 'stuck';
      if (!solveLine(lineBuf.subarray(0, W), rows[y], outBuf, S)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (outBuf[x] !== lineBuf[x]) {
          grid[y * W + x] = outBuf[x];
          dirtyC[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!dirtyC[x]) continue;
      dirtyC[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) {
        lineBuf[y] = grid[y * W + x];
        if (lineBuf[y] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      work.count++;
      if (work.count > work.limit) return 'stuck';
      if (!solveLine(lineBuf.subarray(0, H), cols[x], outBuf, S)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (outBuf[y] !== lineBuf[y]) {
          grid[y * W + x] = outBuf[y];
          dirtyR[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(p, grid) ? 'solved' : 'contradiction';
}

// ---------------------------------------------------------------- probing
//
// Probing (singleton consistency): line solving, then every unknown cell
// tried filled and empty; a value that contradicts is ruled out (the other
// set, taking the whole propagated trial grid with it), the cells both
// trials agree on are set, and it goes on until a full pass moves nothing.
// Stronger than plain propagation and the usual way to collapse the search
// tree of a hard puzzle. Only ever run near the root: a pass costs two
// trial propagations an unknown cell. Each trial seeds only its cell's row
// and column, so a trial costs a handful of line solves, not a full pass.
// cap is an absolute work.count ceiling for the whole probe: past it the
// probe stops stuck with whatever it settled (on puzzles where probing
// settles nothing, this bounds the wasted work).
function probe(p, grid, S, work, seedR = -2, seedC = -2, cap = Infinity) {
  let r = propagate(p, grid, S, work, seedR, seedC);
  if (r !== 'stuck' || work.count > work.limit || work.count > cap) return r;
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (work.count > work.limit || work.count > cap) return 'stuck';
      const y = (cell / p.width) | 0;
      const x = cell % p.width;
      const gF = grid.slice();
      gF[cell] = FILLED;
      const sF = propagate(p, gF, S, work, y, x);
      if (sF === 'solved') {
        grid.set(gF);
        return 'solved';
      }
      const gE = grid.slice();
      gE[cell] = EMPTY;
      const sE = propagate(p, gE, S, work, y, x);
      if (sE === 'solved') {
        grid.set(gE);
        return 'solved';
      }
      if (work.count > work.limit || work.count > cap) return 'stuck';
      if (sF === 'contradiction' && sE === 'contradiction') return 'contradiction';
      if (sF === 'contradiction') {
        grid.set(gE);
        moved = true;
      } else if (sE === 'contradiction') {
        grid.set(gF);
        moved = true;
      } else {
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && gF[i] !== UNKNOWN && gF[i] === gE[i]) {
            grid[i] = gF[i];
            changed = true;
          }
        }
        if (changed) {
          r = propagate(p, grid, S, work);
          if (r !== 'stuck') return r;
          moved = true;
        }
      }
    }
  }
  return 'stuck';
}

// ---------------------------------------------------------------- placements

// Every placement of the blocks on one line consistent with its known cells,
// as full line values (FILLED/EMPTY). Answers null when more than cap
// placements exist, so the caller can fall back to branching on one cell.
function enumPlacements(line, clue, cap, S) {
  const L = line.length;
  const k = clue.length;
  const { prefF, prefE, suf } = S;
  for (let i = 0; i < L; i++) {
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noF = (a, b) => prefF[b] - prefF[a] === 0;
  const noE = (a, b) => prefE[b] - prefE[a] === 0;
  suf[k] = 0;
  for (let j = k - 1; j >= 0; j--) suf[j] = suf[j + 1] + clue[j];
  const placements = [];
  const cur = new Int8Array(L).fill(EMPTY);
  let over = false;
  const rec = (j, pos) => {
    if (over) return;
    if (placements.length >= cap) { over = true; return; }
    if (j === k) {
      // pos can pass L when the last block ends exactly at the line's end.
      if (!noF(pos > L ? L : pos, L)) return;
      placements.push(cur.slice());
      return;
    }
    if (pos > L) return;
    if (j > 0 && line[pos - 1] === FILLED) return;
    const len = clue[j];
    const latest = L - (suf[j] + (k - j - 1));
    for (let s = pos; s <= latest; s++) {
      if (s + len > L) break;
      if (!noF(pos, s)) break;
      if (!noE(s, s + len)) continue;
      for (let i = s; i < s + len; i++) cur[i] = FILLED;
      rec(j + 1, s + len + 1);
      for (let i = s; i < s + len; i++) cur[i] = EMPTY;
      if (over) return;
    }
  };
  rec(0, 0);
  return over ? null : placements;
}

// ---------------------------------------------------------------- search

function pickBranch(p, grid) {
  const { width: W, height: H } = p;
  let best = null;
  for (let y = 0; y < H; y++) {
    let unk = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        unk++;
        if (first < 0) first = y * W + x;
      }
    }
    if (unk > 0 && (!best || unk < best.unk)) best = { isRow: true, idx: y, unk, first };
  }
  for (let x = 0; x < W; x++) {
    let unk = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        unk++;
        if (first < 0) first = y * W + x;
      }
    }
    if (unk > 0 && (!best || unk < best.unk)) best = { isRow: false, idx: x, unk, first };
  }
  return best;
}

function applyPlacement(p, grid, b, pl) {
  const { width: W } = p;
  if (b.isRow) {
    for (let x = 0; x < W; x++) grid[b.idx * W + x] = pl[x];
  } else {
    for (let y = 0; y < p.height; y++) grid[y * W + b.idx] = pl[y];
  }
}

function dfs(p, grid, S, work, depth, seedR, seedC, probeCap) {
  // Probing at the root only collapses the tree; deeper nodes rely on plain
  // propagation to stay cheap (a probe pass at every shallow node would
  // cost more than the search it saves). The seed marks the lines the
  // branch just changed, so propagation re-solves only those and their
  // cascade.
  const status = depth === 0
    ? probe(p, grid, S, work, seedR, seedC, probeCap)
    : propagate(p, grid, S, work, seedR, seedC);
  if (work.count > work.limit) return null;
  if (status === 'solved') return grid;
  if (status === 'contradiction') return null;
  if (depth > 2000) return null;
  const b = pickBranch(p, grid);
  if (!b) return null;
  if (b.unk <= 12) {
    const { lineBuf } = S;
    if (b.isRow) {
      for (let x = 0; x < p.width; x++) lineBuf[x] = grid[b.idx * p.width + x];
    } else {
      for (let y = 0; y < p.height; y++) lineBuf[y] = grid[y * p.width + b.idx];
    }
    const len = b.isRow ? p.width : p.height;
    const clue = b.isRow ? p.rows[b.idx] : p.cols[b.idx];
    const placements = enumPlacements(lineBuf.subarray(0, len), clue, 129, S);
    if (placements && placements.length >= 2) {
      // A placed row is fully known, so its row needs no re-solve; the
      // columns it touched do. A placed column is the mirror image.
      const sR = b.isRow ? -1 : -2;
      const sC = b.isRow ? -2 : -1;
      for (const pl of placements) {
        const g = grid.slice();
        applyPlacement(p, g, b, pl);
        const r = dfs(p, g, S, work, depth + 1, sR, sC, probeCap);
        if (r) return r;
        if (work.count > work.limit) return null;
      }
      return null;
    }
  }
  const y = (b.first / p.width) | 0;
  const x = b.first % p.width;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[b.first] = v;
    const r = dfs(p, g, S, work, depth + 1, y, x, probeCap);
    if (r) return r;
    if (work.count > work.limit) return null;
  }
  return null;
}

// ---------------------------------------------------------------- driver

// Work budget in line solves, scaled to the puzzle's size: the big puzzles
// need the most search, the small ones finish fast. No clock is read.
// A line solve on a 60+ grid costs far more than on a 20 grid, and the
// 60+ puzzles' search thrashes (their clues barely propagate), so the
// large budget is deliberately small: burning the whole set's 60 seconds
// on one unsolvable puzzle would score zero. The small and mid puzzles
// solve well inside these budgets.
function budgetFor(p) {
  const cells = p.width * p.height;
  if (cells <= 900) return 300000;
  if (cells <= 2500) return 250000;
  return 60000;
}

// Absolute work ceiling for the root probe: probing settles the small and
// mid puzzles almost completely, but on a puzzle where it settles nothing
// it must not eat the whole search budget.
function probeCapFor(p) {
  const cells = p.width * p.height;
  if (cells <= 900) return 50000;
  if (cells <= 2500) return 100000;
  return 20000;
}

function solvePuzzle(p) {
  const maxL = Math.max(p.width, p.height);
  let maxK = 0;
  for (const c of p.rows) if (c.length > maxK) maxK = c.length;
  for (const c of p.cols) if (c.length > maxK) maxK = c.length;
  const S = makeScratch(maxL, maxK);
  const grid = new Int8Array(p.width * p.height);
  const work = { count: 0, limit: budgetFor(p) };
  const solved = dfs(p, grid, S, work, 0, -2, -2, probeCapFor(p));
  return { grid: solved ?? grid, solved: !!solved, work: work.count };
}

function main() {
  const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(IN).sort()) {
    const text = readFileSync(join(IN, id, 'puzzle.txt'), 'utf8');
    const p = parsePuzzle(text);
    const { grid } = solvePuzzle(p);
    mkdirSync(join(OUT, id), { recursive: true });
    writeFileSync(join(OUT, id, 'solution.txt'), gridText(p, grid));
  }
}

main();
