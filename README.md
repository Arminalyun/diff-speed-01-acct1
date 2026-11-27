# diff-speed-01-acct1

A faster drop-in for makefun-diff 1.0.0: `solve.js` returns, for every
case's `{ old, new }`, exactly the patch makefun-diff 1.0.0 returns —
byte for byte — but about 3x faster on the practice set.

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/arminalyun/diff-speed-01-acct1/rank.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/arminalyun/diff-speed-01-acct1/reward.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)

## How it is faster

- Every line is interned to a small int (one shared map per
  newline-ness, so a last line with no newline never collides with a
  line that has one); the diff then compares ints, and the split parts
  are interned raw — no line strings are built up front.
- The common prefix, then the common suffix, are trimmed, exactly as
  makefun-diff does.
- Myers's greedy search runs over typed arrays with one flat
  `Int32Array` V-trace (row `d` at offset `d*d`, diagonal `k` at index
  `k+d`), the row loop over `j = k + d` so the two candidates are the
  previous row's `P[j-2]` and `P[j]` with no index arithmetic in the
  hot loop, and the deletion-first tie-break (no edge pruning) that
  makefun-diff uses. Backtracking replays the same predecessor choice.
- The patch is built with the same rules (3 context lines, runs merged
  at most 6 kept lines apart, deletions before insertions, `%` after a
  line with no trailing newline) and joined once.

## Verification

- Practice set (4 cases): byte-identical to makefun-diff 1.0.0.
- Fuzz: 80 cases drawn from the competition's own generator with fresh
  seeds — byte-identical, 0 mismatches.
- Edge cases (18): empty texts, no trailing newline, `\r\n` lines,
  identical texts, single line, swaps — all byte-identical.
- Deterministic: two runs on the same set write byte-identical output.
- Local timing (same machine, warmed): ~562ms CPU for the 4 practice
  cases vs ~1640ms for makefun-diff 1.0.0 (~2.9x).

## Files

- `solve.js` — the entry: `run(input)` returns makefun-diff's patch.
- `main.ts` — the driver the harness runs.
