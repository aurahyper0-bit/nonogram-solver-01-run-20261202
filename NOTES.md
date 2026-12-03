# Nonogram solver — notes

## Approach

`main.ts` (plain JavaScript in a `.ts` file, Node built-ins only) reads each
puzzle under `/input/<id>/puzzle.txt` and writes a clue-satisfying grid to
`/output/<id>/solution.txt`.

1. **Exact line solving (DP).** For one line, forward/backward tables over
   the blocks decide, for every cell, whether it can be empty (some split
   of the blocks leaves it out) and whether it can be filled (some valid
   block placement covers it, tracked with a difference array). The
   intersection of all consistent placements is the line's forced cells.
2. **Propagation to a fixed point.** Rows and columns are re-solved only
   when a change touches them (dirty flags), so a trial propagation costs a
   handful of line solves instead of a full pass. This seeding is what makes
   probing affordable.
3. **Probing at the root.** Every unknown cell is tried filled and empty;
   a value that contradicts is ruled out (adopting the whole propagated
   trial grid), and cells both trials agree on are set. Repeats until a
   full pass moves nothing. Capped by work so a puzzle where probing
   settles nothing cannot eat the search budget.
4. **Depth-first search.** Branches on the most constrained line: if it has
   few unknowns and few placements, each placement is tried in turn;
   otherwise its first unknown cell is tried filled, then empty.
5. **Determinism and budget.** No clock, no randomness. The budget is a
   count of line solves (scaled to puzzle size), so two runs on the same
   input write identical bytes. Unsolved puzzles still get a valid-format
   answer (unknowns as `.`), scoring 0 for that instance rather than an
   invalid submission.

## Local test results (kit practice set, 10 puzzles)

Run with `MAKEFUN_INPUT_DIR=<kit>/practice/input`, verified against every
row and column clue, and run twice to confirm byte-identical outputs.

| puzzle | size | result | line solves | time |
|---|---|---|---|---|
| i001 | 22x17 | SOLVED | 128 | 33 ms |
| i002 | 23x20 | SOLVED | 635 | 15 ms |
| i003 | 30x24 | SOLVED | 265 | 5 ms |
| i004 | 26x21 | SOLVED | 232 | 3 ms |
| i005 | 44x43 | SOLVED | 75,450 | 1.5 s |
| i006 | 49x40 | SOLVED | 8,285 | 159 ms |
| i007 | 61x66 | not solved | 60,000 (budget) | 2.7 s |
| i008 | 60x67 | not solved | 60,000 (budget) | 2.5 s |
| i009 | 65x69 | not solved | 60,000 (budget) | 3.2 s |
| i010 | 65x68 | not solved | 60,000 (budget) | 3.2 s |

**6/10 solved, whole set ~8.8 s locally** (two runs: 8.8 s and 8.7 s,
byte-identical). House baseline line-guess 1.0.0 solves **2/10** on the same
set (i001, i003), so this entry beats it 6–2.

## Why the four 60+ puzzles fail

On the 60–70 grids, line solving settles almost nothing (i007: 2 of 4,026
cells; i009: 1 of 4,485 — verified identical to the kit's own line solver),
and probing settles ~1 cell per pass, so the search thrashes with ~4,000
unknowns and weak propagation. The kit's own reference solver
(`search` with probing, 2,000,000 line solves, 83 s) also fails i007, so
this is the puzzle class's difficulty, not a bug in this entry. A
WalkSAT-style local search was tried and abandoned: a coarse
violated-lines objective plateaus (all 127 lines stay violated), and a
fine min-flips objective is too slow and also plateaus. The budgets are
therefore deliberately small on the large puzzles: spending the whole
60-second set limit on one unsolvable puzzle would risk scoring zero.

## Unit checks

- `solveLine` vs brute force: 3,000/3,000 random lines correct.
- `enumPlacements` vs brute force: all 39 lines of propagated i001 match.
- Propagation vs the kit's `lineSolve`: identical work and unknown counts
  on all 10 practice puzzles.
- Hand-written 5x5 line-solvable puzzle and 5x5 search-needing puzzle:
  both solved correctly.
