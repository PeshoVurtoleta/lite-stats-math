// bench/bench.mjs -- quickselect benchmark for @zakkster/lite-stats-math (REPORTED tier).
// Not shipped (not in package.json files[]), not part of `npm test`.
//
// Usage: node bench/bench.mjs [--quick] [--seed <uint32>]
//   --quick   K = 3 rounds at n = 64, 1024 (development smoke run; never a release number).
//   --seed    xorshift32 seed, 1..2^32-1 (decimal or 0x hex). Default 0x9E3779B9.
//   BENCH_FAULT=oracle  the shipped column skips its select: the oracle MUST exit 2 (ORACLE FAIL).
//   BENCH_FAULT=slow    the SLOW column runs the plain shipped lane: the control MUST exit 2 (RUN VOID).
//   BENCH_FAULT=killer  the 1.0.3 self-check rows read uniform data, not m3killer: it MUST exit 2 (SELF-CHECK FAIL).
// Exit 0 = valid run. Exit 2 = void run (startup pin, oracle, read-count self-check or SLOW control failed).
//
// One op ("pair" lane) = what compute() does after compaction: copy the window into a Float32Array scratchpad,
// select p01 and read arr[k1], select p99 and read arr[k2]. The "e2e" lane times compute(fakeRing, out).
// Columns:
//   OLD       bench/old-1.0.1.mjs: the 1.0.1 source (git 23cddb4), comment characters spelled in ASCII.
//             Its sha256 is pinned below; the run is void if the file changes.
//   (bench/old-1.0.3.mjs is not a column. It is the committed 1.0.3 source (git 86b5d39), the unguarded select
//   the read-count self-check runs its m3killer rows on: the shipped select is the guarded build, which bounds
//   the killer and so cannot prove the input kills. Its sha256 is pinned below too; a changed file voids the run.)
//   shipped   ../StatsMath.js (its _quickSelect / compute).
//   A/A       ../StatsMath.js?aa: a second module instance of the same file (noise twin). Outside
//             0.90x-1.10x of shipped, the row is flagged NOISY.
//   SLOW      must-fail control: the shipped op twice with a re-copy. Below 1.5x shipped in any row = RUN VOID.
//   DNF       median-of-three + 3-way Dutch National Flag partition (research round 2 "NEW"), void return.
//   SHARED    sentinel-Hoare partitions until one split separates k1 and k2, then one select per side.
// FR_GUARD (Floyd-Rivest + 8n work budget -> median-of-medians) was declined in round 5 (ROADMAP section 1), not
// benchmarked here: a re-derived Floyd-Rivest column waits for the round-6 minor.
// Datasets (n = 64, 1024, 4096): uniform, sorted, reverse, constant, nearlyConst, levels16, frametime, m3killer
// (McIlroy's antiqsort adversary run against the unguarded median-of-three + sentinel-Hoare pair op, the 1.0.3 select).
// Order of work: startup pin -> oracle (every dataset x column, then n = 2..40 x 50 reps x every k) ->
// read-count self-check through a Proxy (m3killer rows on the 1.0.3 control, uniform row on the shipped code) ->
// timing (K interleaved rounds, order reversed on odd rounds, median + IQR) -> Markdown tables. The oracle also
// checks compute() (e2e OLD / shipped / A/A).
// The harness allocates nothing in a timed loop (typed-array scratch, results and sinks; every candidate selector
// is void or inlined). The e2e OLD column runs 1.0.1 compute(), which itself allocates 32 B/op on fractional
// windows (two HeapNumbers from `out[key] = this._quickSelect(...)`); that cost is part of what e2e OLD measures.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';

const OLD_SHA256 = '581993a3c501e8ff8ebc57cc404402df7ed815be9e89c0de62be8238347b6b33';
const CTRL_SHA256 = '4a142c62ec58dd8dff9ae592367b0807a8df44a84b24cf31b8075c9fc351a842';
const DEFAULT_SEED = 0x9E3779B9;
const MAXN = 4096;
const SIZES_FULL = [64, 1024, 4096];
const SIZES_QUICK = [64, 1024];
const WARM_OPS = 80;
const TARGET_NS = 10e6;
const REPS_MIN = 5;
const REPS_MAX = 20000;
const SMALL_MAX_N = 40;
const SMALL_REPS = 50;
const AA_LO = 0.90;
const AA_HI = 1.10;
const SLOW_MIN = 1.5;
// D2 read-count thresholds (reads per element over the p01 + p99 pair). The two KILL_MIN rows read the committed
// 1.0.3 control (bench/old-1.0.3.mjs): they prove the m3killer INPUT is a real killer, which the shipped select
// cannot show any more (the guarded build leaves the quadratic path early). UNIFORM_MAX reads the shipped code.
const KILL_MIN_1024 = 100;
const KILL_MIN_4096 = 500;
const UNIFORM_MAX_4096 = 20;

const URL_SELF = new URL('./bench.mjs', import.meta.url);
const URL_OLD = new URL('./old-1.0.1.mjs', import.meta.url);
const URL_CTRL = new URL('./old-1.0.3.mjs', import.meta.url);
const URL_SHIP = new URL('../StatsMath.js', import.meta.url);

// ---- preallocated state (module scope, typed arrays only on the timed path) -------------------------------
const SCR = new Float32Array(MAXN);   // pair-lane scratchpad
const R = new Float64Array(2);        // pair results: R[0] = arr[k1], R[1] = arr[k2]
const SINK = new Float64Array(1);     // keeps the timed reads observable
const RNG = new Uint32Array(1);       // xorshift32 state

class FakeRing {
  constructor() { this.src = new Float32Array(0); }
  copyTo(dst, offset) { dst.set(this.src, offset); return this.src.length; }
}
const RING = new FakeRing();
const OUTO = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };

let OLDI = null;   // instances, assigned once in main() after the startup checks
let SHIPI = null;
let AAI = null;

// ---- xorshift32 (Marsaglia 13 / 17 / 5) ------------------------------------------------------------------
function rnd() {
  let x = RNG[0];
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  RNG[0] = x;
  return RNG[0] / 4294967296;
}

// ---- candidate selectors (void; the caller reads a[k]) ---------------------------------------------------

// Median-of-three (same compare order as StatsMath.js) + sentinel Hoare. Returns j with
// a[lo..j] <= pivot <= a[j+1..hi], lo <= j < hi.
function p2Part(a, lo, hi) {
  const mid = (lo + hi) >>> 1;
  let u;
  if (a[mid] < a[lo]) { u = a[lo]; a[lo] = a[mid]; a[mid] = u; }
  if (a[hi] < a[lo]) { u = a[lo]; a[lo] = a[hi]; a[hi] = u; }
  if (a[hi] < a[mid]) { u = a[mid]; a[mid] = a[hi]; a[hi] = u; }
  const pivot = a[mid];
  let i = lo;
  let j = hi;
  for (;;) {
    do { i++; } while (a[i] < pivot);
    do { j--; } while (a[j] > pivot);
    if (i >= j) return j;
    u = a[i]; a[i] = a[j]; a[j] = u;
  }
}

function p2Select(a, lo, hi, k) {
  while (lo < hi) {
    const j = p2Part(a, lo, hi);
    if (k <= j) hi = j;
    else lo = j + 1;
  }
}

// SHARED: partition the whole range until one split point separates k1 <= k2, then finish each side alone.
function sharedPair(a, n, k1, k2) {
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const j = p2Part(a, lo, hi);
    if (j >= k2) hi = j;
    else if (j < k1) lo = j + 1;
    else {
      p2Select(a, lo, j, k1);
      p2Select(a, j + 1, hi, k2);
      return;
    }
  }
}

// DNF: median-of-three pivot, 3-way partition; stops once k lands in the band equal to the pivot.
function dnfSelect(a, lo, hi, k) {
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    let u;
    if (a[mid] < a[lo]) { u = a[lo]; a[lo] = a[mid]; a[mid] = u; }
    if (a[hi] < a[lo]) { u = a[lo]; a[lo] = a[hi]; a[hi] = u; }
    if (a[hi] < a[mid]) { u = a[mid]; a[mid] = a[hi]; a[hi] = u; }
    const pivot = a[mid];
    let lt = lo;
    let i = lo;
    let gt = hi;
    while (i <= gt) {
      const v = a[i];
      if (v < pivot) { a[i] = a[lt]; a[lt] = v; lt++; i++; }
      else if (v > pivot) { a[i] = a[gt]; a[gt] = v; gt--; }
      else i++;
    }
    if (k < lt) hi = lt - 1;
    else if (k > gt) lo = gt + 1;
    else return;
  }
}

// ---- pair ops: one per column, each writes R[0] = a[k1] (read before the second select), R[1] = a[k2] -------
function pairOld(a, n, k1, k2) {
  OLDI._quickSelect(a, 0, n - 1, k1); R[0] = a[k1];
  OLDI._quickSelect(a, 0, n - 1, k2); R[1] = a[k2];
}
function pairShip(a, n, k1, k2) {
  SHIPI._quickSelect(a, 0, n - 1, k1); R[0] = a[k1];
  SHIPI._quickSelect(a, 0, n - 1, k2); R[1] = a[k2];
}
function pairAa(a, n, k1, k2) {
  AAI._quickSelect(a, 0, n - 1, k1); R[0] = a[k1];
  AAI._quickSelect(a, 0, n - 1, k2); R[1] = a[k2];
}
function pairDnf(a, n, k1, k2) {
  dnfSelect(a, 0, n - 1, k1); R[0] = a[k1];
  dnfSelect(a, 0, n - 1, k2); R[1] = a[k2];
}
function pairShared(a, n, k1, k2) {
  sharedPair(a, n, k1, k2);
  R[0] = a[k1]; R[1] = a[k2];
}
// BENCH_FAULT=oracle stand-in for the shipped column: no select at all.
function pairNoop(a, n, k1, k2) {
  R[0] = a[k1]; R[1] = a[k2];
}

// ---- timed lanes: one function literal per column so no call site is shared between columns ------------
// Each returns ns per op over `reps` ops. The clock reads (BigInt) sit outside the loop.
function lanePairOld(src, n, k1, k2, reps) {
  const a = SCR;
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) { a.set(src); pairOld(a, n, k1, k2); SINK[0] += R[0] + R[1]; }
  return Number(process.hrtime.bigint() - t0) / reps;
}
function lanePairShip(src, n, k1, k2, reps) {
  const a = SCR;
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) { a.set(src); pairShip(a, n, k1, k2); SINK[0] += R[0] + R[1]; }
  return Number(process.hrtime.bigint() - t0) / reps;
}
function lanePairAa(src, n, k1, k2, reps) {
  const a = SCR;
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) { a.set(src); pairAa(a, n, k1, k2); SINK[0] += R[0] + R[1]; }
  return Number(process.hrtime.bigint() - t0) / reps;
}
function lanePairSlow(src, n, k1, k2, reps) {
  const a = SCR;
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) {
    a.set(src); pairShip(a, n, k1, k2); SINK[0] += R[0] + R[1];
    a.set(src); pairShip(a, n, k1, k2); SINK[0] += R[0] + R[1];
  }
  return Number(process.hrtime.bigint() - t0) / reps;
}
function lanePairDnf(src, n, k1, k2, reps) {
  const a = SCR;
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) { a.set(src); pairDnf(a, n, k1, k2); SINK[0] += R[0] + R[1]; }
  return Number(process.hrtime.bigint() - t0) / reps;
}
function lanePairShared(src, n, k1, k2, reps) {
  const a = SCR;
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) { a.set(src); pairShared(a, n, k1, k2); SINK[0] += R[0] + R[1]; }
  return Number(process.hrtime.bigint() - t0) / reps;
}
// e2e lanes: RING.src is set by the driver before the row; compute() copies it into the instance scratchpad.
function laneE2eOld(src, n, k1, k2, reps) {
  const inst = OLDI;
  const ring = RING;
  const out = OUTO;
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) { inst.compute(ring, out); SINK[0] += out.p01 + out.p99; }
  return Number(process.hrtime.bigint() - t0) / reps;
}
function laneE2eShip(src, n, k1, k2, reps) {
  const inst = SHIPI;
  const ring = RING;
  const out = OUTO;
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) { inst.compute(ring, out); SINK[0] += out.p01 + out.p99; }
  return Number(process.hrtime.bigint() - t0) / reps;
}
function laneE2eAa(src, n, k1, k2, reps) {
  const inst = AAI;
  const ring = RING;
  const out = OUTO;
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) { inst.compute(ring, out); SINK[0] += out.p01 + out.p99; }
  return Number(process.hrtime.bigint() - t0) / reps;
}
function laneE2eSlow(src, n, k1, k2, reps) {
  const inst = SHIPI;
  const ring = RING;
  const out = OUTO;
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) {
    inst.compute(ring, out); SINK[0] += out.p01 + out.p99;
    inst.compute(ring, out); SINK[0] += out.p01 + out.p99;
  }
  return Number(process.hrtime.bigint() - t0) / reps;
}

// ---- McIlroy antiqsort adversary ("A Killer Adversary for Quicksort", 1999) ------------------------------
// Values are decided lazily. Every element starts as GAS, which compares above every decided value. When two
// GAS elements meet, one of them is frozen to the next small value -- the current pivot candidate if it is one
// of the two -- so pivots come out small and partitions split badly. All answers stay consistent with the final
// values, so the real algorithm replays the same comparisons on the returned input.
function makeAdversary(n) {
  const gas = n;
  const val = new Int32Array(n).fill(gas);
  const pos = new Int32Array(n);        // pos[slot] = element id currently in that slot
  for (let i = 0; i < n; i++) pos[i] = i;
  const st = new Int32Array(2);         // st[0] = next frozen value, st[1] = pivot candidate id
  const cmp = (x, y) => {
    if (val[x] === gas && val[y] === gas) val[x === st[1] ? x : y] = st[0]++;
    if (val[x] === gas) st[1] = x;
    else if (val[y] === gas) st[1] = y;
    return val[x] - val[y];
  };
  const swap = (i, j) => { const t = pos[i]; pos[i] = pos[j]; pos[j] = t; };
  return { val, pos, cmp, swap };
}

// Replays p2Part / the unguarded 1.0.3 pair op (select k1 over [0, n-1], then k2 over [0, n-1]) on element ids, asking
// the adversary for every comparison in the same order and with the same operands as that code. The shipped (guarded)
// select makes the same comparisons only until its work budget is spent.
function buildM3Killer(n, k1, k2) {
  const { val, pos, cmp, swap } = makeAdversary(n);
  const part = (lo, hi) => {
    const mid = (lo + hi) >>> 1;
    if (cmp(pos[mid], pos[lo]) < 0) swap(lo, mid);
    if (cmp(pos[hi], pos[lo]) < 0) swap(lo, hi);
    if (cmp(pos[hi], pos[mid]) < 0) swap(mid, hi);
    const pivotId = pos[mid];
    let i = lo;
    let j = hi;
    for (;;) {
      do { i++; } while (cmp(pos[i], pivotId) < 0);
      do { j--; } while (cmp(pos[j], pivotId) > 0);
      if (i >= j) return j;
      swap(i, j);
    }
  };
  const select = (k) => {
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const j = part(lo, hi);
      if (k <= j) hi = j;
      else lo = j + 1;
    }
  };
  select(k1);
  select(k2);
  return Float32Array.from(val);
}

// ---- datasets (RNG reseeded per size, so a size's data does not depend on --quick) -----------------------
const DATASETS = ['uniform', 'sorted', 'reverse', 'constant', 'nearlyConst', 'levels16', 'frametime', 'm3killer'];
const kLo = (n) => Math.round((n - 1) * 0.01);
const kHi = (n) => Math.round((n - 1) * 0.99);

function buildSets(n, seed) {
  RNG[0] = seed;
  const sets = new Map();
  const f = () => new Float32Array(n);
  const uniform = f(); for (let i = 0; i < n; i++) uniform[i] = rnd() * 100;
  const sorted = f(); for (let i = 0; i < n; i++) sorted[i] = i;
  const reverse = f(); for (let i = 0; i < n; i++) reverse[i] = n - i;
  const constant = f().fill(16.67);
  const nearly = f();
  for (let i = 0; i < n; i++) { const m = i % 200; nearly[i] = m === 17 ? 33.33 : (m === 113 ? 8.33 : 16.67); }
  const levels = f(); for (let i = 0; i < n; i++) levels[i] = Math.floor(rnd() * 16);
  const frame = f(); for (let i = 0; i < n; i++) frame[i] = Math.round((16.67 + (rnd() - 0.5) * 1.0) * 100) / 100;
  sets.set('uniform', uniform);
  sets.set('sorted', sorted);
  sets.set('reverse', reverse);
  sets.set('constant', constant);
  sets.set('nearlyConst', nearly);
  sets.set('levels16', levels);
  sets.set('frametime', frame);
  sets.set('m3killer', buildM3Killer(n, kLo(n), kHi(n)));
  return sets;
}

// ---- small helpers (cold) ---------------------------------------------------------------------------------
const sha256 = (u) => createHash('sha256').update(readFileSync(u)).digest('hex');
const sortedCopy = (s) => Float32Array.from(s).sort();
function median(xs) { const s = Float64Array.from(xs).sort(); return s[s.length >> 1]; }
function iqr(xs) {
  const s = Float64Array.from(xs).sort();
  return s[Math.floor(s.length * 0.75)] - s[Math.floor(s.length * 0.25)];
}
const clampReps = (ns) => Math.min(REPS_MAX, Math.max(REPS_MIN, Math.round(TARGET_NS / ns)));
const hex32 = (v) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0');

function editDistance(a, b) {
  const row = new Int32Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) row[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = Math.min(up + 1, row[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return row[b.length];
}
function didYouMean(arg) {
  let best = '';
  let bestD = 4;
  for (const f of ['--quick', '--seed']) { const d = editDistance(arg, f); if (d < bestD) { bestD = d; best = f; } }
  return best === '' ? ' (valid: --quick, --seed <uint32>)' : ' (did you mean ' + best + '?)';
}

// Provenance: other node processes at >= 10% CPU (pid@%cpu), excluding this one. Cold path only.
function busyNode() {
  let text = '';
  try {
    text = execFileSync('ps', ['-Ao', 'pid=,pcpu=,comm='], { encoding: 'utf8' });
  } catch (e) {
    return 'unknown (ps failed: ' + e.message + ')';
  }
  const hits = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+([\d.]+)\s+(.*)$/.exec(line);
    if (m === null || Number(m[1]) === process.pid) continue;
    const comm = m[3];
    const base = comm.slice(comm.lastIndexOf('/') + 1);
    if (base === 'node' && Number(m[2]) >= 10) hits.push(m[1] + '@' + m[2] + '%');
  }
  return hits.length === 0 ? 'none' : hits.join(', ');
}

function voidRun(tag, msg) {
  console.log(tag + ': ' + msg);
  return 2;
}

// ---- oracle ------------------------------------------------------------------------------------------------
function runOracle(cols, sizes, setsBySize, seed) {
  const a = SCR;
  let selects = 0;
  for (const n of sizes) {
    const sets = setsBySize.get(n);
    const k1 = kLo(n);
    const k2 = kHi(n);
    for (const name of DATASETS) {
      const src = sets.get(name);
      const want = sortedCopy(src);
      for (const [col, fn] of cols) {
        a.set(src);
        fn(a, n, k1, k2);
        selects += 2;
        if (R[0] !== want[k1] || R[1] !== want[k2]) {
          return 'ORACLE FAIL ' + col + ' ' + name + ' n=' + n + ' k=' + k1 + ',' + k2 +
            ': got ' + R[0] + ',' + R[1] + ' want ' + want[k1] + ',' + want[k2];
        }
      }
      // e2e: the timed compute() lanes must produce the same p01 / p99 (idx = round((n - 1) * p) = k1 / k2).
      RING.src = src;
      for (const [col, inst] of [['e2e OLD', OLDI], ['e2e shipped', SHIPI], ['e2e A/A', AAI]]) {
        inst.compute(RING, OUTO);
        if (OUTO.p01 !== want[k1] || OUTO.p99 !== want[k2]) {
          return 'ORACLE FAIL ' + col + ' ' + name + ' n=' + n + ': got ' + OUTO.p01 + ',' + OUTO.p99 +
            ' want ' + want[k1] + ',' + want[k2];
        }
      }
    }
  }
  // Small windows, every k: even reps distinct-ish values, odd reps four levels (heavy duplicates).
  RNG[0] = seed;
  const src = new Float32Array(SMALL_MAX_N);
  for (let n = 2; n <= SMALL_MAX_N; n++) {
    const s = src.subarray(0, n);
    for (let rep = 0; rep < SMALL_REPS; rep++) {
      for (let i = 0; i < n; i++) s[i] = (rep & 1) ? Math.floor(rnd() * 4) : rnd() * 100;
      const want = sortedCopy(s);
      for (let k = 0; k < n; k++) {
        const kA = Math.min(k, n - 1 - k);
        const kB = Math.max(k, n - 1 - k);
        for (const [col, fn] of cols) {
          a.set(s); fn(a, n, k, k); selects += 2;
          if (R[0] !== want[k]) {
            return 'ORACLE FAIL ' + col + ' small n=' + n + ' rep=' + rep + ' k=' + k + ': got ' + R[0] + ' want ' + want[k];
          }
          a.set(s); fn(a, n, kA, kB); selects += 2;
          if (R[0] !== want[kA] || R[1] !== want[kB]) {
            return 'ORACLE FAIL ' + col + ' small n=' + n + ' rep=' + rep + ' k=' + kA + ',' + kB +
              ': got ' + R[0] + ',' + R[1] + ' want ' + want[kA] + ',' + want[kB];
          }
        }
      }
    }
  }
  return 'oracle OK (' + DATASETS.length + ' datasets x (' + cols.length + ' pair columns + 3 e2e) at n = ' + sizes.join(', ') +
    '; n = 2..' + SMALL_MAX_N + ' x ' + SMALL_REPS + ' reps x every k; ' + selects + ' selects)';
}

// ---- read-count self-check (D2): a select on a plain Array behind a counting Proxy ---------------------------
// The m3killer rows count on the committed 1.0.3 control (unguarded); the uniform row and the REPORTED shipped
// m3killer line count on the shipped code (the guarded build bounds the killer, so it cannot prove the input).
// Both run on separate module instances (?selfcheck), so the timed instances never see a Proxy receiver.
function countReads(Cls, src) {
  const n = src.length;
  const k1 = kLo(n);
  const k2 = kHi(n);
  const inst = new Cls(n);
  const arr = Array.from(src);
  const cnt = new Float64Array(1);
  const proxy = new Proxy(arr, {
    get(t, key) {
      if (typeof key === 'string') { const c = key.charCodeAt(0); if (c >= 48 && c <= 57) cnt[0]++; }
      return t[key];
    },
  });
  inst._quickSelect(proxy, 0, n - 1, k1);
  const v1 = arr[k1];
  inst._quickSelect(proxy, 0, n - 1, k2);
  const v2 = arr[k2];
  const want = sortedCopy(src);
  return { perEl: cnt[0] / n, ok: v1 === want[k1] && v2 === want[k2] };
}

// ---- timing driver ------------------------------------------------------------------------------------------
function timeRow(lanes, src, n, K) {
  const k1 = kLo(n);
  const k2 = kHi(n);
  RING.src = src;
  const C = lanes.length;
  const reps = new Int32Array(C);
  for (let c = 0; c < C; c++) {
    const fn = lanes[c][1];
    const warm = fn(src, n, k1, k2, WARM_OPS);
    const probeReps = Math.min(2000, Math.max(REPS_MIN, Math.round(2e6 / warm)));
    reps[c] = clampReps(fn(src, n, k1, k2, probeReps));
  }
  const samples = [];
  for (let c = 0; c < C; c++) samples.push(new Float64Array(K));
  for (let k = 0; k < K; k++) {
    for (let x = 0; x < C; x++) {
      const c = (k & 1) ? C - 1 - x : x;
      samples[c][k] = lanes[c][1](src, n, k1, k2, reps[c]);
    }
  }
  const med = new Float64Array(C);
  const spread = new Float64Array(C);
  for (let c = 0; c < C; c++) { med[c] = median(samples[c]); spread[c] = iqr(samples[c]); }
  return { med, spread };
}

function printTable(title, laneNames, rows, K) {
  const iShip = laneNames.indexOf('shipped');
  const iAa = laneNames.indexOf('A/A');
  const iSlow = laneNames.indexOf('SLOW');
  console.log('');
  console.log('### ' + title + ' -- ns per op, median of K = ' + K + ' (IQR)');
  console.log('');
  console.log('| dataset | ' + laneNames.join(' | ') + ' | A/A / shipped | SLOW / shipped | flag |');
  console.log('|---' + '|---:'.repeat(laneNames.length + 2) + '|---|');
  for (const row of rows) {
    const cells = [];
    for (let c = 0; c < laneNames.length; c++) cells.push(row.med[c].toFixed(0) + ' (' + row.spread[c].toFixed(0) + ')');
    const aa = row.med[iAa] / row.med[iShip];
    const slow = row.med[iSlow] / row.med[iShip];
    const flag = !(slow >= SLOW_MIN) ? 'VOID' : (!(aa >= AA_LO && aa <= AA_HI) ? 'NOISY' : 'ok');
    console.log('| ' + row.name + ' | ' + cells.join(' | ') + ' | ' + aa.toFixed(3) + 'x | ' + slow.toFixed(2) + 'x | ' + flag + ' |');
  }
  const others = [];
  for (let c = 0; c < laneNames.length; c++) if (c !== iShip && c !== iAa && c !== iSlow) others.push(c);
  console.log('');
  console.log('Speed vs shipped (shipped ns / column ns; > 1 = column faster):');
  console.log('');
  console.log('| dataset | ' + others.map((c) => laneNames[c]).join(' | ') + ' |');
  console.log('|---' + '|---:'.repeat(others.length) + '|');
  for (const row of rows) {
    console.log('| ' + row.name + ' | ' + others.map((c) => (row.med[iShip] / row.med[c]).toFixed(2) + 'x').join(' | ') + ' |');
  }
}

// ---- main ---------------------------------------------------------------------------------------------------
async function main() {
  const argv = process.argv.slice(2);
  let quick = false;
  let seed = DEFAULT_SEED;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--quick') quick = true;
    else if (arg === '--seed') {
      const raw = argv[++i];
      const v = raw === undefined || raw === '' ? NaN : Number(raw);
      if (!Number.isInteger(v) || v < 1 || v > 0xFFFFFFFF) {
        return voidRun('STARTUP FAIL', '--seed needs an integer in 1..2^32-1 (got ' + raw + ')');
      }
      seed = v;
    } else {
      return voidRun('STARTUP FAIL', 'unknown argument ' + arg + didYouMean(arg));
    }
  }
  const fault = process.env.BENCH_FAULT === undefined ? '' : process.env.BENCH_FAULT;
  if (fault !== '' && fault !== 'oracle' && fault !== 'slow' && fault !== 'killer') {
    return voidRun('STARTUP FAIL', 'BENCH_FAULT must be oracle, slow or killer (got ' + fault + ')');
  }
  const K = quick ? 3 : 11;
  const sizes = quick ? SIZES_QUICK : SIZES_FULL;

  // Provenance header.
  const cpus = os.cpus();
  console.log('# LiteStatsMath quickselect bench');
  console.log('');
  console.log('date: ' + new Date().toISOString());
  console.log('node: ' + process.version + ' (' + process.platform + '-' + process.arch + ')');
  console.log('cpu: ' + (cpus.length > 0 ? cpus[0].model : 'unknown') + ' x ' + cpus.length);
  console.log('load1: ' + os.loadavg()[0].toFixed(2));
  const ql = Object.keys(process.env).filter((key) => key.startsWith('QUIET_LOCK_')).sort();
  if (ql.length === 0) console.log('QUIET_LOCK_*: unset (not run under quiet-lock)');
  for (const key of ql) console.log(key + ': ' + process.env[key]);
  console.log('other busy node (>= 10% CPU): ' + busyNode());
  console.log('PRNG: xorshift32 (13, 17, 5), reseeded per size; seed: ' + hex32(seed));
  console.log('K: ' + K + ' interleaved rounds (order reversed on odd rounds); sizes: ' + sizes.join(', ') +
    '; mode: ' + (quick ? 'quick' : 'full') + '; fault: ' + (fault === '' ? 'none' : fault));

  // Startup pin: the OLD file and the 1.0.3 control are loaded only after their sha256 match.
  let shaOld = '';
  let shaCtrl = '';
  let shaShip = '';
  try {
    shaOld = sha256(URL_OLD);
    shaCtrl = sha256(URL_CTRL);
    shaShip = sha256(URL_SHIP);
  } catch (e) {
    return voidRun('STARTUP FAIL', 'cannot read a benched file: ' + e.message);
  }
  console.log('sha256 bench/bench.mjs: ' + sha256(URL_SELF));
  console.log('sha256 bench/old-1.0.1.mjs: ' + shaOld);
  console.log('sha256 bench/old-1.0.3.mjs: ' + shaCtrl);
  console.log('sha256 StatsMath.js: ' + shaShip);
  if (shaOld !== OLD_SHA256) {
    return voidRun('STARTUP FAIL', 'bench/old-1.0.1.mjs sha256 ' + shaOld + ' != pinned ' + OLD_SHA256);
  }
  if (shaCtrl !== CTRL_SHA256) {
    return voidRun('STARTUP FAIL', 'bench/old-1.0.3.mjs sha256 ' + shaCtrl + ' != pinned ' + CTRL_SHA256);
  }
  const mOld = await import(URL_OLD.href);
  const mShip = await import(URL_SHIP.href);
  const mAa = await import(URL_SHIP.href + '?aa');
  const mSelf = await import(URL_SHIP.href + '?selfcheck');
  const mCtrl = await import(URL_CTRL.href + '?selfcheck');
  for (const [label, m] of [['old-1.0.1.mjs', mOld], ['StatsMath.js', mShip], ['StatsMath.js?aa', mAa], ['StatsMath.js?selfcheck', mSelf],
    ['old-1.0.3.mjs?selfcheck', mCtrl]]) {
    const C = m.StatsMath;
    if (typeof C !== 'function' || typeof C.prototype._quickSelect !== 'function') {
      return voidRun('STARTUP FAIL', label + ': StatsMath.prototype._quickSelect missing');
    }
  }
  OLDI = new mOld.StatsMath(MAXN);
  SHIPI = new mShip.StatsMath(MAXN);
  AAI = new mAa.StatsMath(MAXN);

  // Datasets for every timed size plus 1024 / 4096 for the self-check.
  const setsBySize = new Map();
  for (const n of new Set([...sizes, 1024, 4096])) setsBySize.set(n, buildSets(n, seed));

  // Oracle first.
  const cols = [
    ['OLD', pairOld],
    ['shipped', fault === 'oracle' ? pairNoop : pairShip],
    ['A/A', pairAa],
    ['DNF', pairDnf],
    ['SHARED', pairShared],
  ];
  const oracleMsg = runOracle(cols, sizes, setsBySize, seed);
  if (oracleMsg.startsWith('ORACLE FAIL')) return voidRun('RUN VOID', oracleMsg);
  console.log(oracleMsg);

  // Read-count self-check (D2): the m3killer rows on the 1.0.3 control, the uniform row on the shipped code.
  const checks = [
    ['1.0.3', mCtrl.StatsMath, 'm3killer', 1024, '>=', KILL_MIN_1024],
    ['1.0.3', mCtrl.StatsMath, 'm3killer', 4096, '>=', KILL_MIN_4096],
    ['shipped', mSelf.StatsMath, 'uniform', 4096, '<=', UNIFORM_MAX_4096],
  ];
  const selfFails = [];
  for (const [who, Cls, name, n, op, lim] of checks) {
    const data = fault === 'killer' && name === 'm3killer' ? 'uniform' : name;
    const r = countReads(Cls, setsBySize.get(n).get(data));
    const pass = r.ok && (op === '>=' ? r.perEl >= lim : r.perEl <= lim);
    const line = 'self-check ' + who + ' ' + name + ' n=' + n + ': ' + r.perEl.toFixed(1) + ' reads/el (need ' + op + ' ' + lim +
      (r.ok ? '' : '; WRONG RESULT') + ') ' + (pass ? 'PASS' : 'FAIL');
    console.log(line);
    if (!pass) selfFails.push(line);
  }
  // REPORTED: the shipped select on the real m3killer input (never the fault swap). The count gates nothing and has
  // no threshold. Fail closed on correctness only: a wrong select never prints as a plain number.
  const rShip = countReads(mSelf.StatsMath, setsBySize.get(4096).get('m3killer'));
  console.log('shipped m3killer n=4096: ' + rShip.perEl.toFixed(1) + ' reads/el (REPORTED, no threshold' +
    (rShip.ok ? ')' : '; WRONG RESULT) FAIL'));
  if (selfFails.length > 0) {
    return voidRun('RUN VOID', 'SELF-CHECK FAIL (' + selfFails.length + ' of ' + checks.length +
      '): the m3killer input no longer drives the 1.0.3 select (86b5d39 / 4a142c62), or uniform data costs too much' +
      ' on the shipped select' + (rShip.ok ? '' : '; the shipped select also returned a WRONG result on m3killer n=4096'));
  }
  if (!rShip.ok) {
    return voidRun('RUN VOID', 'SELF-CHECK FAIL: the shipped select returned a WRONG result on m3killer n=4096');
  }

  // Timing.
  const pairLanes = [
    ['OLD', lanePairOld],
    ['shipped', lanePairShip],
    ['A/A', lanePairAa],
    ['SLOW', fault === 'slow' ? lanePairShip : lanePairSlow],
    ['DNF', lanePairDnf],
    ['SHARED', lanePairShared],
  ];
  const e2eLanes = [
    ['OLD', laneE2eOld],
    ['shipped', laneE2eShip],
    ['A/A', laneE2eAa],
    ['SLOW', fault === 'slow' ? laneE2eShip : laneE2eSlow],
  ];
  const voids = [];
  let noisy = 0;
  let worstAa = 1;
  let worstAaWhere = '';
  let minSlow = Infinity;
  let minSlowWhere = '';
  for (const [laneName, lanes] of [['pair', pairLanes], ['e2e compute()', e2eLanes]]) {
    const names = lanes.map((l) => l[0]);
    const iShip = names.indexOf('shipped');
    const iAa = names.indexOf('A/A');
    const iSlow = names.indexOf('SLOW');
    for (const n of sizes) {
      const rows = [];
      for (const name of DATASETS) {
        const t = timeRow(lanes, setsBySize.get(n).get(name), n, K);
        rows.push({ name, med: t.med, spread: t.spread });
        const aa = t.med[iAa] / t.med[iShip];
        const slow = t.med[iSlow] / t.med[iShip];
        const where = laneName + ' n=' + n + ' ' + name;
        if (Math.abs(aa - 1) > Math.abs(worstAa - 1)) { worstAa = aa; worstAaWhere = where; }
        if (slow < minSlow) { minSlow = slow; minSlowWhere = where; }
        if (!(slow >= SLOW_MIN)) voids.push(where + ' SLOW/shipped=' + slow.toFixed(2));
        else if (!(aa >= AA_LO && aa <= AA_HI)) noisy++;
      }
      printTable(laneName + ', n = ' + n, names, rows, K);
    }
  }
  SINK[0] = 0;
  console.log('');
  console.log('A/A worst: ' + worstAa.toFixed(3) + 'x at ' + worstAaWhere + '; NOISY rows: ' + noisy +
    '; SLOW/shipped min: ' + minSlow.toFixed(2) + 'x at ' + minSlowWhere + ' (must be >= ' + SLOW_MIN + ')');
  if (voids.length > 0) {
    return voidRun('RUN VOID', 'SLOW control below ' + SLOW_MIN + 'x shipped in ' + voids.length + ' row(s): ' + voids.join('; '));
  }
  console.log('run valid' + (quick ? ' (quick: development smoke run, not a release number)' : ''));
  return 0;
}

process.exitCode = await main();
