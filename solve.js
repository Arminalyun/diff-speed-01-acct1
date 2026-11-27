// diff-speed entry (account 1, pure JS): a faster drop-in for makefun-diff 1.0.0.
// Same answers, byte for byte: common prefix, then common suffix, then
// Myers's greedy search with the deletion-first tie-break (no edge pruning),
// then the same patch format (3 context lines, runs merged at <= 6 kept
// lines apart, deletions before insertions, "%" after a line with no
// trailing newline). Speed comes from interning lines to small ints (no
// string building up front: the split parts are interned raw, the no-newline
// last line through a second map) and running Myers over typed arrays with
// one flat Int32Array V-trace, instead of jsdiff's per-step path objects
// and linked-list history.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** The op of a kept, a deleted and an inserted line, as the patch writes them. */
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/**
 * The runs of the edit script of the interned middle slices A[0..N) into
 * B[0..M): [{ kind, count }], in order, exactly as makefun-diff's
 * editRuns returns them (Myers greedy, deletion-first tie-break).
 *
 * Forward pass: V[d][k] (x = old lines consumed, after move + snake) is
 * kept in one flat Int32Array, row d at offset d*d, diagonal k at index
 * k+d, -1 for a diagonal with no path. The row loop runs over j = k + d
 * (0, 2, ..., 2d), so the two candidates are the previous row's P[j-2]
 * (deletion, from diagonal k-1) and P[j] (insertion, from diagonal k+1)
 * with no index arithmetic in the hot loop. Backtrack replays the same
 * predecessor choice (deletion iff xDown >= xRight) from (N, M).
 */
function myersRuns(A, B, N, M) {
  // The trace needs (D+1)^2 ints (D ~ 4,000 here, ~ 16M ints); start
  // there so the forward pass never copies it while it grows.
  let cap = 1 << 24;
  let V = new Int32Array(cap);
  const ensure = (need) => {
    if (need <= cap) return;
    let nc = cap;
    while (nc < need) nc *= 2;
    const nV = new Int32Array(nc);
    nV.set(V);
    V = nV;
    cap = nc;
  };

  // d = 0: the snake from (0, 0).
  let x = 0;
  while (x < N && x < M && A[x] === B[x]) x++;
  V[0] = x;
  let D = 0;
  let K = 0;
  if (x !== N || x !== M) {
    let found = false;
    for (let d = 1; !found; d++) {
      ensure((d + 1) * (d + 1));
      const Vt = V;
      const prevOff = (d - 1) * (d - 1);
      const curOff = d * d;
      const P = Vt.subarray(prevOff, prevOff + 2 * d - 1);
      const C = Vt.subarray(curOff, curOff + 2 * d + 1);
      const last = 2 * d;
      for (let j = 0; j <= last; j += 2) {
        const k = j - d;
        let xDown = -1;
        let xRight = -1;
        if (j >= 2) {
          const vDown = P[j - 2];
          if (vDown !== -1 && vDown < N) xDown = vDown + 1;
        }
        if (j <= last - 2) {
          const vRight = P[j];
          if (vRight !== -1 && vRight - (k + 1) < M) xRight = vRight;
        }
        let xx;
        if (xDown !== -1 && (xRight === -1 || xDown >= xRight)) xx = xDown;
        else if (xRight !== -1) xx = xRight;
        else {
          C[j] = -1;
          continue;
        }
        let y = xx - k;
        while (xx < N && y < M && A[xx] === B[y]) {
          xx++;
          y++;
        }
        C[j] = xx;
        if (xx === N && y === M) {
          D = d;
          K = k;
          found = true;
          break;
        }
      }
    }
  }

  // Backtrack from (N, M) on diagonal K. At each step d the current point
  // (cx, cy) is the post-snake point of step d; the step's move lands at
  // (postX, postY) and its snake covers cx - postX lines, and the step
  // extends the predecessor's post-snake point (preX, preY) on diagonal
  // ck - 1 (deletion) or ck + 1 (insertion).
  const rev = [];
  let cx = N;
  let cy = M;
  let ck = K;
  for (let d = D; d >= 1; d--) {
    const prevOff = (d - 1) * (d - 1);
    let vDown = -1;
    let vRight = -1;
    if (ck > -d) vDown = V[prevOff + ck + d - 2];
    if (ck < d) vRight = V[prevOff + ck + d];
    const downValid = vDown !== -1 && vDown < N;
    const rightValid = vRight !== -1 && vRight - (ck + 1) < M;
    const xDown = downValid ? vDown + 1 : -1;
    const xRight = rightValid ? vRight : -1;
    let postX;
    let postY;
    let preX;
    let preY;
    let move;
    let nk;
    if (xDown !== -1 && (xRight === -1 || xDown >= xRight)) {
      postX = xDown;
      postY = xDown - ck;
      preX = vDown;
      preY = vDown - (ck - 1);
      move = DELETE;
      nk = ck - 1;
    } else {
      postX = xRight;
      postY = xRight - ck;
      preX = vRight;
      preY = vRight - (ck + 1);
      move = INSERT;
      nk = ck + 1;
    }
    const keep = cx - postX;
    if (keep > 0) rev.push({ kind: KEEP, count: keep });
    rev.push({ kind: move, count: 1 });
    cx = preX;
    cy = preY;
    ck = nk;
  }
  if (cx > 0) rev.push({ kind: KEEP, count: cx });

  // Reverse into forward order, merging runs of one kind (as jsdiff's
  // addToPath merges consecutive moves of the same kind).
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/**
 * A line as the patch writes it: its op, the line's text, a newline, and
 * "%" on a line of its own when the line had none. `part` is the line
 * without its "\n"; `hasNL` says whether it ended in one.
 */
function written(op, part, hasNL) {
  return hasNL ? `${op}${part}\n` : `${op}${part}\n%\n`;
}

/** make.fun's own patch of input.old into input.new, as makefun-diff 1.0.0 returns it. */
function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Split on "\n" only (a "\r" is part of its line). parts[i] is line i
  // without its "\n"; the last line has none when the text does not end
  // in one (then parts[last] is that line, not "").
  const pa = input.old.split('\n');
  const pb = input.new.split('\n');
  const lastA = pa.length - 1;
  const lastB = pb.length - 1;
  const bareA = pa[lastA] !== '';
  const bareB = pb[lastB] !== '';
  const n = lastA + (bareA ? 1 : 0);
  const m = lastB + (bareB ? 1 : 0);

  // Intern every line to a small int (one shared map per newline-ness, so
  // equal lines share an id in both texts, and a last line with no newline
  // never collides with a line that has one); the diff then compares ints.
  const ids = new Map();
  const idsBare = new Map();
  let nextId = 0;
  const A = new Int32Array(n);
  const B = new Int32Array(m);
  for (let i = 0; i < n; i++) {
    const bare = bareA && i === lastA;
    const part = pa[i];
    const map = bare ? idsBare : ids;
    let id = map.get(part);
    if (id === undefined) {
      id = nextId++;
      map.set(part, id);
    }
    A[i] = id;
  }
  for (let i = 0; i < m; i++) {
    const bare = bareB && i === lastB;
    const part = pb[i];
    const map = bare ? idsBare : ids;
    let id = map.get(part);
    if (id === undefined) {
      id = nextId++;
      map.set(part, id);
    }
    B[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...myersRuns(A.subarray(prefix, n - suffix), B.subarray(prefix, m - suffix), n - prefix - suffix, m - prefix - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  // A line i of the old text has a trailing newline unless it is the last
  // line and the old text is bare; same for the new text.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, pa[at], !bareA || at !== lastA));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, pa[c.o + i], !bareA || c.o + i !== lastA));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, pb[c.p + i], !bareB || c.p + i !== lastB));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, pa[at], !bareA || at !== lastA));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  return diffPatch(input);
}
