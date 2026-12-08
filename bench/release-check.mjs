// bench/release-check.mjs -- the release A/B check for @zakkster/lite-stats-math (STATISTICAL tier).
// MIT (c) Zahary Shinikchiev <shinikchiev@yahoo.com>
// Not shipped (not in package.json files[]), not part of `npm test`, no npm script (an npm parent would be a
// second node process next to a timed run).
//
// Question it answers: is the guarded select (CAND = ../StatsMath.js) more than 5% slower than the 1.0.3 build
// (CTRL = ./old-1.0.3.mjs, git 86b5d39, sha256 pinned below) on the windows the library is used on?
//
// Usage: node bench/release-check.mjs [--dry] [--fault cand|slow|oracle|fire|demote] [--seed <uint32>] [--log <path>]
//   (no flag)  the release run: K = 11, only on a QUIET host (QUIET_LOCK_HOST = quiet, set by the host quiet
//              lock). Any other host exits 2 before any timing.
//   --dry      any host, K = 5. The exit code of a full dry run is computed as in a release run, but the last
//              output line starts "PRELIMINARY: no verdict".
//   --fault    teeth, each implies --dry:
//                cand    the CAND lanes run reps + (reps >> 3) ops and are charged for reps -> exit 1, except:
//                        a full run exits 2 instead when the judged-row floor or another void reason voids it;
//                        with --part struct, a part that gates no row, it cannot exit 1 (0 = not void, 2 = void)
//                slow    the SLOW lane runs the op once                                      -> must exit 2
//                oracle  the CAND lanes' expected values come from other data                -> must exit 2
//                fire    the fire window is uniform data                                     -> must exit 2
//                demote  every recipe-gated row is demoted as noisy, so no row is judged     -> must exit 2
//                        (a full run only: with --part it is refused at startup, exit 2)
//   --seed     xorshift32 seed of the timed windows, 1..2^32-1 (decimal or 0x hex). Default 0x9E3779B9.
//   --log      everything printed also lands in this file (truncated at start).
//   --part     q50 | compute | struct: one part in this process. From the command line only together with
//              --dry. A release run is always the parent plus its three children: a child without --dry is
//              accepted only when the environment variable RELEASE_CHECK_PARENT equals its parent pid AND
//              `ps` shows that parent running this script. A one-part run is never a verdict and does not judge
//              the judged-row floor.
// Judged row = a recipe-GATED row that is not demoted as noisy. Judged-row floor: a full run (the parent over
// its three parts; release or --dry) with fewer than JUDGED_MIN = 42 of its 84 recipe-gated rows judged is void.
// Exit 2 = void run (startup pin, host, oracle, fire proof, fire output, SLOW control, a non-finite statistic, a
// missing row, the judged-row floor); it is decided first, so a void run with flagged rows exits 2.
// Exit 1 = not void and at least one judged gated row flagged. Exit 0 = not void and no judged gated row flagged.
// A one-part run of a part that gates no row (struct) judges nothing: it exits 0 (not void) or 2 (void), never 1,
// and its exit 0 is not a pass.
// The last line of every run carries "J of G recipe-gated rows judged, D demoted as noisy".
//
// Shape: the parent checks the pins, prints the header and spawns three children in sequence, one per part
// (one lane per process). Each child re-checks the pins, runs its part and hands its rows back on fd 3.
// Parts (BLOCK = one full pass of the part's row list):
//   q50      quantile(ring, 0.5, out); n = 1024, 4096, 65536 x the seven normal sets (21 rows);
//            pass 1 GATED, FIRE, pass 2 REPORTED (transition), pass 3 GATED.
//   compute  compute(ring, out); the same 21 rows; the same sequence.
//   struct   compute(ring, out); n = 1024 x hump, valley, sine1, sinehalf, saw2, tri2 (6 rows);
//            passes 1, 2 and 3 REPORTED; FIRE; pass 4 REPORTED (transition); pass 5 REPORTED. It gates nothing.
//            saw2 and tri2 are REPORTED, not GATED: the 5% row rule is waived for saw2 and tri2 at n = 1024 on
//            the compute lane in every pass (maintainer ruling Q7-12 (a), plan addendum A11).
// A full run = 156 rows = 84 gated (42 + 42 + 0) + 72 reported (21 + 21 + 30).
// Lanes per row, in this order: CTRL#0, CTRL#1, CTRL#2, CAND#0, CAND#1, CAND#2 (three module instances of
// each file: own bytecode, feedback and optimized code), SLOW (the CTRL#0 class, its own instance, the op twice
// per iteration: the must-fail control).
// Per row: oracle first (every lane against a sorted copy) -> warm and calibrate -> K interleaved rounds, order
// reversed on odd rounds -> base = median of the pooled CTRL timings; CAND = median(pooled CAND) / base;
// [lo .. hi] = min and max of the three per-instance medians / base (for CAND, and as A/A for CTRL);
// SLOW = median(SLOW) / base.
// FIRE: the proof first (Proxy-counted reads on the ?probe module instances, never timed), then every timed
// class runs compute() on the pinned pair killer and quantile(0.5) on the pinned p50 killer, so the guarded
// build's cold fallback has executed before the transition pass.
// The timed loops hold only the library call; the timings of a row go into one preallocated Float64Array.

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---- pins ---------------------------------------------------------------------------------------------------
const CTRL_SHA256 = '4a142c62ec58dd8dff9ae592367b0807a8df44a84b24cf31b8075c9fc351a842';
const PAIR_SHA256 = '3961b9f2a6590d3d2db0d916fc0db17bee55e4f82ca091d117344fba46c467a3';
const P50_SHA256 = '453500ab2e086db38472659e37965a3ce8dd4f68e35d44a52833288db4778ec7';
// ONE sha256 over the bytes of the 27 timed windows at the default seed (see windowsSha): proves dataset().
const WINDOWS_SHA = '1411401653d0385b9f95acc678bc6ba747a2fa37d5c648282f57d585718a7f23';

// ---- settings -----------------------------------------------------------------------------------------------
const K_RELEASE = 11;
const K_DRY = 5;
const INST = 3;
const NLANE = 2 * INST + 1;
const TARGET_NS = 6e6;
const FLAG_LO = 1.05;
const SLOW_MIN = 1.5;
// A recipe-GATED row whose own CTRL instances disagree by more than AA_SPREAD_MAX is REPORTED (noisy).
// 'report' is the only setting: there is no command-line switch for it.
const NOISY_ROWS = 'report';
const AA_SPREAD_MAX = 0.05;
// The judged-row floor of a FULL run: fewer than JUDGED_MIN judged rows (of its EXPECT_GATED recipe-gated rows)
// is a void run. There is no command-line switch for it. A one-part run does not judge it.
const JUDGED_MIN = 42;
const FIRE_REQUIRE_Q50 = true;
const FIRE_N = 4096;
const FIRE_CTRL_REPS = 40;
const FIRE_CAND_REPS = 400;
const FIRE_CTRL_MIN = 500;
const FIRE_CAND_MAX = 60;
const QUIET = 'quiet';
const EXPECT_ROWS = 156;
const EXPECT_GATED = 84;
const EXPECT_REPORTED = 72;
const SIZES = [1024, 4096, 65536];
const STRUCT_N = 1024;
const PARTS = ['q50', 'compute', 'struct'];
const FAULTS = ['cand', 'slow', 'oracle', 'fire', 'demote'];
const FLAGS = ['--dry', '--fault', '--seed', '--log', '--part'];
const CHILD_ENV = 'RELEASE_CHECK_PARENT';
const CHILD_FD = 3;
const CLS_GATED = 'GATED';
const CLS_REPORTED = 'REPORTED';
const CLS_TRANSITION = 'REPORTED (transition)';
const CLS_NOISY = 'REPORTED (noisy)';

const SELF_PATH = fileURLToPath(import.meta.url);
const URL_SELF = new URL(import.meta.url);
const URL_CTRL = new URL('./old-1.0.3.mjs', import.meta.url);
const URL_CAND = new URL('../StatsMath.js', import.meta.url);
const URL_PAIR = new URL('../test/fixtures/m3killer-pair-4096.f32', import.meta.url);
const URL_P50 = new URL('../test/fixtures/m3killer-p50-4096.f32', import.meta.url);

// ---- verbatim from the research harness lib.mjs (sha256 531095e4...), `export` dropped ------------------------
const DEFAULT_SEED = 0x9E3779B9;

/** xorshift32 (13, 17, 5): integer state, returns uint32. */
function makeRng(seed = DEFAULT_SEED) {
  let x = seed >>> 0;
  if (x === 0) throw new RangeError('seed must be non-zero');
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; };
}
const INV = 1 / 4294967296;

const NORMAL_SETS = ['uniform', 'sorted', 'reverse', 'constant', 'nearlyConst', 'levels16', 'frametime'];
// Structured (natural, not adversarial) windows that the R0 survey found costly for median-of-three.
const STRUCT_SETS = ['hump', 'valley', 'sine1', 'sinehalf', 'saw2', 'tri2'];

/** Dataset `name` of length n as a Float32Array; a pure function of (name, n, seed). */
function dataset(name, n, seed = DEFAULT_SEED) {
  const next = makeRng(seed);
  const a = new Float32Array(n);
  switch (name) {
    case 'uniform': for (let i = 0; i < n; i++) a[i] = next() * INV * 100; break;
    case 'sorted': for (let i = 0; i < n; i++) a[i] = i; break;
    case 'reverse': for (let i = 0; i < n; i++) a[i] = n - i; break;
    case 'constant': a.fill(16.67); break;
    case 'levels16': for (let i = 0; i < n; i++) a[i] = next() >>> 28; break;
    case 'frametime': for (let i = 0; i < n; i++) a[i] = Math.round((16.67 + (next() * INV - 0.5)) * 100) / 100; break;
    case 'nearlyConst':
      // 99.5% one value, 0.25% spikes below, 0.25% spikes above
      for (let i = 0; i < n; i++) {
        const u = next() * INV;
        a[i] = u < 0.0025 ? 16.67 - 5 * next() * INV : (u > 0.9975 ? 16.67 + 50 * next() * INV : 16.67);
      }
      break;
    case 'hump': for (let i = 0; i < n; i++) a[i] = i < n / 2 ? i : n - i; break;                 // one rise, one fall
    case 'valley': for (let i = 0; i < n; i++) a[i] = i < n / 2 ? n - i : i; break;
    case 'sine1': for (let i = 0; i < n; i++) a[i] = Math.sin(i * 2 * Math.PI / n); break;        // one full period
    case 'sinehalf': for (let i = 0; i < n; i++) a[i] = Math.sin(i * Math.PI / n); break;         // half a period
    case 'saw2': { const p = n >> 1; for (let i = 0; i < n; i++) a[i] = (i + 1) % p; break; }      // two ramps
    case 'tri2': { const p = n >> 1; for (let i = 0; i < n; i++) { const x = i % p; a[i] = x < p / 2 ? x : p - x; } break; }
    default: throw new RangeError('unknown dataset ' + name);
  }
  return a;
}

const kOf = (n, p) => Math.round((n - 1) * p);
const sortedCopy = (src) => Float32Array.from(src).sort();
const ruleZ = (a, b) => Object.is(a, b) || (a === 0 && b === 0);

/** Minimal ring double: the copyTo(dst, off) contract StatsMath uses. One class -> one hidden class. */
class Ring {
  constructor(src) { this.src = src; this.n = src.length; }
  get count() { return this.n; }
  get capacity() { return this.n; }
  copyTo(dst, off) { dst.set(this.src, off); return this.n; }
}

const med = (a) => { const s = Float64Array.from(a).sort(); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const quart = (a, q) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };
const iqr = (a) => quart(a, 0.75) - quart(a, 0.25);
// ---- end of the verbatim block --------------------------------------------------------------------------------

// ---- recipe -------------------------------------------------------------------------------------------------
// seq: G = a pass whose `gated` sets are GATED (null = every set, [] = no set) and the rest REPORTED; R = a pass
//      REPORTED; T = the first pass after the fire, REPORTED (transition); FIRE = the fire point.
// struct gates no set (plan addendum A11): its G passes have nothing to gate, so each of its rows is REPORTED.
const RECIPE = {
  q50: { op: 'q50', sizes: SIZES, sets: NORMAL_SETS, gated: null, seq: ['G', 'FIRE', 'T', 'G'] },
  compute: { op: 'compute', sizes: SIZES, sets: NORMAL_SETS, gated: null, seq: ['G', 'FIRE', 'T', 'G'] },
  struct: { op: 'compute', sizes: [STRUCT_N], sets: STRUCT_SETS, gated: [], seq: ['R', 'G', 'G', 'FIRE', 'T', 'G'] },
};
function recipeClass(rec, step, name) {
  if (step === 'T') return CLS_TRANSITION;
  if (step === 'G' && (rec.gated === null || rec.gated.includes(name))) return CLS_GATED;
  return CLS_REPORTED;
}
function recipeCount(part) {
  const rec = RECIPE[part];
  let rows = 0;
  let gated = 0;
  for (const step of rec.seq) {
    if (step === 'FIRE') continue;
    for (let s = 0; s < rec.sizes.length; s++) {
      for (const name of rec.sets) { rows++; if (recipeClass(rec, step, name) === CLS_GATED) gated++; }
    }
  }
  return { rows, gated, reported: rows - gated };
}

// ---- output (cold): every line goes to stdout and, with --log, to the log file --------------------------------
let LOG_FD = -1;
function writeAll(fd, buf) {
  let off = 0;
  while (off < buf.length) {
    try { off += writeSync(fd, buf, off, buf.length - off); } catch (e) { if (e.code !== 'EAGAIN') throw e; }
  }
}
function say(line) {
  const buf = Buffer.from(line + '\n', 'utf8');
  try { writeAll(1, buf); } catch { /* a closed stdout does not stop the run: the log is the record */ }
  if (LOG_FD !== -1) writeAll(LOG_FD, buf);
}

// ---- small helpers (cold) -------------------------------------------------------------------------------------
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hex32 = (v) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(8, '0');
const f3 = (x) => (typeof x === 'number' ? x.toFixed(3) : String(x));
const loads = () => os.loadavg().map((x) => x.toFixed(2)).join(' / ');
const rowLabel = (row) => row.part + ' p' + row.pass + ' n=' + row.n + ' ' + row.set;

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
function didYouMean(arg, list) {
  let best = '';
  let bestD = 4;
  for (const f of list) { const d = editDistance(String(arg), f); if (d < bestD) { bestD = d; best = f; } }
  return best === '' ? ' (valid: ' + list.join(', ') + ')' : ' (did you mean ' + best + '?)';
}

// Provenance: other node processes at >= 10% CPU (pid@%cpu), excluding this one and, in a child, the parent
// that spawned it (the parent only waits for its child).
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
    if (m[1] === String(process.ppid) && process.env[CHILD_ENV] === m[1]) continue;
    const comm = m[3];
    const base = comm.slice(comm.lastIndexOf('/') + 1);
    if (base === 'node' && Number(m[2]) >= 10) hits.push(m[1] + '@' + m[2] + '%');
  }
  return hits.length === 0 ? 'none' : hits.join(', ');
}

// The child marker: the environment names the parent pid AND that parent is running this script.
function spawnedByThisScript() {
  if (process.env[CHILD_ENV] !== String(process.ppid)) return false;
  try {
    const cmd = execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(process.ppid)], { encoding: 'utf8' });
    return cmd.indexOf('release-check.mjs') !== -1;
  } catch {
    return false;
  }
}

function windowsSha() {
  const h = createHash('sha256');
  let windows = 0;
  for (const n of SIZES) {
    for (const name of NORMAL_SETS) {
      const a = dataset(name, n, DEFAULT_SEED);
      h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
      windows++;
    }
  }
  for (const name of STRUCT_SETS) {
    const a = dataset(name, STRUCT_N, DEFAULT_SEED);
    h.update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
    windows++;
  }
  return { hex: h.digest('hex'), windows };
}

function f32Of(buf) {
  const bytes = new Uint8Array(buf.byteLength);
  bytes.set(buf);
  return new Float32Array(bytes.buffer);
}

// ---- timed lanes: the loop holds only the library call ---------------------------------------------------------
const SINK = new Float64Array(1);
const ORDER_FWD = new Int32Array(NLANE);
const ORDER_REV = new Int32Array(NLANE);
for (let i = 0; i < NLANE; i++) { ORDER_FWD[i] = i; ORDER_REV[i] = NLANE - 1 - i; }

function tCompute(inst, ring, out, reps) {
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) inst.compute(ring, out);
  const dt = Number(process.hrtime.bigint() - t0);
  SINK[0] += out.p01 + out.p99;
  return dt / reps;
}
function tQ50(inst, ring, out, reps) {
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) inst.quantile(ring, 0.5, out);
  const dt = Number(process.hrtime.bigint() - t0);
  SINK[0] += out.quantile;
  return dt / reps;
}
function tSlowCompute(inst, ring, out, reps) {
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) { inst.compute(ring, out); inst.compute(ring, out); }
  const dt = Number(process.hrtime.bigint() - t0);
  SINK[0] += out.p01;
  return dt / reps;
}
function tSlowQ50(inst, ring, out, reps) {
  const t0 = process.hrtime.bigint();
  for (let r = 0; r < reps; r++) { inst.quantile(ring, 0.5, out); inst.quantile(ring, 0.5, out); }
  const dt = Number(process.hrtime.bigint() - t0);
  SINK[0] += out.quantile;
  return dt / reps;
}
const mkOut = (op) => (op === 'q50' ? { quantile: 0.5 } : { avg: 0.5, min: 0.5, max: 0.5, p01: 0.5, p99: 0.5 });

// New instances of capacity n per lane, in the lane order.
function makeLanes(ctx, op, n) {
  const fn = op === 'q50' ? tQ50 : tCompute;
  const slowFn = op === 'q50' ? tSlowQ50 : tSlowCompute;
  const lanes = [];
  for (let i = 0; i < INST; i++) lanes.push({ col: 'CTRL', i, inst: new ctx.ctrl[i](n), out: mkOut(op), fn, ring: null, reps: 0, run: 0, scale: 1 });
  for (let i = 0; i < INST; i++) lanes.push({ col: 'CAND', i, inst: new ctx.cand[i](n), out: mkOut(op), fn, ring: null, reps: 0, run: 0, scale: 1 });
  lanes.push({ col: 'SLOW', i: 0, inst: new ctx.ctrl[0](n), out: mkOut(op), fn: ctx.fault === 'slow' ? fn : slowFn, ring: null, reps: 0, run: 0, scale: 1 });
  return lanes;
}

// One row. Returns the statistics, or a string (the oracle failure).
function runRow(ctx, lanes, op, n, name, T) {
  const K = ctx.K;
  const srcCtrl = dataset(name, n, ctx.seed);
  const srcCand = dataset(name, n, ctx.seed);
  for (const L of lanes) L.ring = new Ring(L.col === 'CAND' ? srcCand : srcCtrl);
  // oracle
  for (const L of lanes) {
    const src = L.col === 'CAND' ? srcCand : srcCtrl;
    const want = sortedCopy(ctx.fault === 'oracle' && L.col === 'CAND' ? dataset('uniform', n, (ctx.seed ^ 1) >>> 0) : src);
    if (op === 'q50') {
      L.inst.quantile(L.ring, 0.5, L.out);
      if (!ruleZ(L.out.quantile, want[kOf(n, 0.5)])) return 'ORACLE FAIL ' + L.col + '#' + L.i + ' ' + name + ' n=' + n + ' q50';
    } else {
      L.inst.compute(L.ring, L.out);
      let sum = 0; for (let i = 0; i < n; i++) sum += src[i];
      if (!ruleZ(L.out.p01, want[kOf(n, 0.01)]) || !ruleZ(L.out.p99, want[kOf(n, 0.99)]) || L.out.min !== want[0] || L.out.max !== want[n - 1] || L.out.avg !== sum / n) {
        return 'ORACLE FAIL ' + L.col + '#' + L.i + ' ' + name + ' n=' + n + ' compute';
      }
    }
  }
  // warm + calibrate per lane
  for (const L of lanes) {
    let ns = L.fn(L.inst, L.ring, L.out, 3);
    const warmReps = Math.max(20, Math.min(20000, Math.round(25e6 / ns)));
    L.fn(L.inst, L.ring, L.out, warmReps);
    ns = L.fn(L.inst, L.ring, L.out, Math.max(3, Math.min(2000, Math.round(2e6 / ns))));
    L.reps = Math.max(3, Math.min(200000, Math.round(TARGET_NS / ns)));
    // fault cand: the lane runs more ops than it is charged for.
    L.run = ctx.fault === 'cand' && L.col === 'CAND' ? L.reps + (L.reps >> 3) : L.reps;
    L.scale = L.run / L.reps;
  }
  // K interleaved rounds, order reversed on odd rounds; T[lane * K + round] = ns per charged op.
  T.fill(NaN);
  for (let k = 0; k < K; k++) {
    const order = (k & 1) === 1 ? ORDER_REV : ORDER_FWD;
    for (let j = 0; j < NLANE; j++) {
      const li = order[j];
      const L = lanes[li];
      T[li * K + k] = L.fn(L.inst, L.ring, L.out, L.run) * L.scale;
    }
  }
  // stats
  const ctrlAll = T.subarray(0, INST * K);
  const candAll = T.subarray(INST * K, 2 * INST * K);
  const base = med(ctrlAll);
  let aaLo = Infinity; let aaHi = -Infinity; let candLo = Infinity; let candHi = -Infinity; let bad = false;
  for (let i = 0; i < INST; i++) {
    const a = med(T.subarray(i * K, (i + 1) * K)) / base;
    const c = med(T.subarray((INST + i) * K, (INST + i + 1) * K)) / base;
    if (a !== a || c !== c) bad = true;
    if (a < aaLo) aaLo = a;
    if (a > aaHi) aaHi = a;
    if (c < candLo) candLo = c;
    if (c > candHi) candHi = c;
  }
  return {
    n, set: name,
    ctrlNs: base,
    iqrPct: 100 * iqr(ctrlAll) / base,
    cand: med(candAll) / base,
    candLo: bad ? NaN : candLo, candHi: bad ? NaN : candHi,
    aaLo: bad ? NaN : aaLo, aaHi: bad ? NaN : aaHi,
    slow: med(T.subarray(2 * INST * K, NLANE * K)) / base,
  };
}

// ---- fire -------------------------------------------------------------------------------------------------------
// Element reads of _quickSelect on a plain Array behind a counting Proxy (index keys only), k after k on ONE array.
function countReads(Cls, src, ks) {
  const n = src.length;
  const inst = new Cls(n);
  const arr = Array.from(src);
  const cnt = new Float64Array(1);
  const proxy = new Proxy(arr, {
    get(t, key) {
      if (typeof key === 'string') { const c = key.charCodeAt(0); if (c >= 48 && c <= 57) cnt[0]++; }
      return t[key];
    },
  });
  const want = sortedCopy(src);
  let exact = true;
  for (const k of ks) {
    inst._quickSelect(proxy, 0, n - 1, k);
    if (!ruleZ(arr[k], want[k])) exact = false;
  }
  return { perEl: cnt[0] / n, exact };
}

// Returns '' when the fallback is proven and has run on every timed class, else the void reason.
function fire(ctx) {
  const faulty = ctx.fault === 'fire';
  const pair = faulty ? dataset('uniform', FIRE_N, ctx.seed) : ctx.pair;
  const p50 = faulty ? dataset('uniform', FIRE_N, ctx.seed) : ctx.p50;
  const k1 = kOf(FIRE_N, 0.01);
  const k2 = kOf(FIRE_N, 0.99);
  const k5 = kOf(FIRE_N, 0.5);
  // a. proof, on the probe module instances only
  const cells = [
    ['CTRL', 'pair', 'k = ' + k1 + ' then ' + k2, true, countReads(ctx.ctrlProbe, pair, [k1, k2])],
    ['CAND', 'pair', 'k = ' + k1 + ' then ' + k2, true, countReads(ctx.candProbe, pair, [k1, k2])],
    ['CTRL', 'p50', 'k = ' + k5, FIRE_REQUIRE_Q50, countReads(ctx.ctrlProbe, p50, [k5])],
    ['CAND', 'p50', 'k = ' + k5, FIRE_REQUIRE_Q50, countReads(ctx.candProbe, p50, [k5])],
  ];
  const fails = [];
  for (const [col, fixture, ks, required, r] of cells) {
    const need = col === 'CTRL' ? '>= ' + FIRE_CTRL_MIN : '< ' + FIRE_CAND_MAX;
    const pass = r.exact && (col === 'CTRL' ? r.perEl >= FIRE_CTRL_MIN : r.perEl < FIRE_CAND_MAX);
    const line = 'fire proof ' + col + ' ' + fixture + ' n=' + FIRE_N + ' ' + ks + ': ' + r.perEl.toFixed(3) + ' reads/el (need ' + need +
      '; exact ' + (r.exact ? 'yes' : 'NO') + ') ' + (pass ? 'PASS' : 'FAIL') + (required ? '' : ' (printed only)');
    say(line);
    if (!pass && required) fails.push(col + ' ' + fixture + ' ' + r.perEl.toFixed(3) + ' reads/el' + (r.exact ? '' : ', wrong value'));
  }
  if (fails.length > 0) {
    return 'fire proof failed (' + fails.join('; ') + '): the fire window does not drive the 1.0.3 select quadratic and the guarded select into its fallback';
  }
  // b. every timed class, on a new instance, runs both ops on the killers
  const wantPair = sortedCopy(pair);
  const wantP50 = sortedCopy(p50);
  for (const [col, classes, reps] of [['CTRL', ctx.ctrl, FIRE_CTRL_REPS], ['CAND', ctx.cand, FIRE_CAND_REPS]]) {
    for (let i = 0; i < INST; i++) {
      const inst = new classes[i](FIRE_N);
      const r1 = new Ring(pair);
      const r2 = new Ring(p50);
      const o1 = { avg: 0.5, min: 0.5, max: 0.5, p01: 0.5, p99: 0.5 };
      const o2 = { quantile: 0.5 };
      for (let r = 0; r < reps; r++) { inst.compute(r1, o1); inst.quantile(r2, 0.5, o2); }
      SINK[0] += o1.p99 + o2.quantile;
      if (!ruleZ(o1.p01, wantPair[k1]) || !ruleZ(o1.p99, wantPair[k2]) || !ruleZ(o2.quantile, wantP50[k5])) {
        return 'fire output wrong on ' + col + '#' + i + ' (p01 ' + o1.p01 + ' / p99 ' + o1.p99 + ' / q50 ' + o2.quantile +
          ', want ' + wantPair[k1] + ' / ' + wantPair[k2] + ' / ' + wantP50[k5] + ')';
      }
    }
  }
  say('# fired: CTRL#0-2 ' + FIRE_CTRL_REPS + ' x and CAND#0-2 ' + FIRE_CAND_REPS + ' x { compute(pair killer); quantile(p50 killer, 0.5) } at n=' + FIRE_N +
    ', a new instance each; outputs exact');
  return '';
}

// ---- verdict rules (one place: the child prints with them, the parent decides with them) ---------------------
// --fault demote: every recipe-gated row is demoted whatever its spread. Set once in main(), before any judge().
let FAULT_DEMOTE = false;
function judge(row) {
  const nums = [row.ctrlNs, row.iqrPct, row.cand, row.candLo, row.candHi, row.aaLo, row.aaHi, row.slow];
  let finite = row.recipe === CLS_GATED || row.recipe === CLS_REPORTED || row.recipe === CLS_TRANSITION;
  for (const x of nums) if (typeof x !== 'number' || !Number.isFinite(x)) finite = false;
  if (!(row.ctrlNs > 0)) finite = false;
  const spread = finite ? row.aaHi - row.aaLo : NaN;
  const recipeGated = row.recipe === CLS_GATED;
  const bySpread = recipeGated && NOISY_ROWS === 'report' && !(spread <= AA_SPREAD_MAX);
  const noisy = bySpread || (recipeGated && FAULT_DEMOTE);
  return {
    finite,
    spread,
    recipeGated,
    noisy,
    byFault: noisy && !bySpread,
    judged: recipeGated && !noisy,
    cls: noisy ? CLS_NOISY : String(row.recipe),
    flag: row.candLo > FLAG_LO,
    slowOk: row.slow >= SLOW_MIN,
  };
}
function rowLine(row, j) {
  if (!j.finite) return rowLabel(row) + ' ' + j.cls + ' NON-FINITE STATISTIC ' + JSON.stringify(row);
  return row.part.padEnd(8) + ('p' + row.pass).padEnd(3) + ('n=' + row.n).padEnd(8) + row.set.padEnd(12) + j.cls.padEnd(22) +
    ' CTRL ' + row.ctrlNs.toFixed(0).padStart(9) + ' ns (IQR ' + row.iqrPct.toFixed(1) + '%) | CAND ' + f3(row.cand) +
    ' [' + f3(row.candLo) + ' .. ' + f3(row.candHi) + '] | A/A [' + f3(row.aaLo) + ' .. ' + f3(row.aaHi) + '] | SLOW ' + row.slow.toFixed(2) +
    (j.byFault ? ' | demoted by --fault demote' : (j.noisy ? ' | A/A spread ' + f3(j.spread) + ' > ' + AA_SPREAD_MAX : '')) +
    (j.flag ? ' FLAG' : '') + (j.slowOk ? '' : ' CONTROL FAIL');
}
function cell(row, j) {
  return rowLabel(row) + ': CAND ' + f3(row.cand) + ' [' + f3(row.candLo) + ' .. ' + f3(row.candHi) + '], A/A spread ' + f3(j.spread);
}
function tally(rows) {
  const t = {
    rows: 0, gated: 0, reported: 0, judged: 0,
    demoted: [], judgedFlag: [], demotedFlag: [], reportedFlag: [], rowVoids: [],
    slowMin: Infinity, slowMinAt: '', spreadMax: -Infinity, spreadMaxAt: '', loMax: -Infinity, loMaxAt: '',
  };
  for (const row of rows) {
    const j = judge(row);
    t.rows++;
    if (j.recipeGated) t.gated++; else t.reported++;
    if (!j.finite) { t.rowVoids.push('non-finite statistic in ' + rowLabel(row)); continue; }
    if (!j.slowOk) t.rowVoids.push('SLOW control ' + row.slow.toFixed(2) + ' below ' + SLOW_MIN + ' in ' + rowLabel(row));
    if (row.slow < t.slowMin) { t.slowMin = row.slow; t.slowMinAt = rowLabel(row); }
    if (j.spread > t.spreadMax) { t.spreadMax = j.spread; t.spreadMaxAt = rowLabel(row) + ' (' + j.cls + ')'; }
    if (j.judged) {
      t.judged++;
      if (row.candLo > t.loMax) { t.loMax = row.candLo; t.loMaxAt = rowLabel(row); }
      if (j.flag) t.judgedFlag.push(cell(row, j));
    } else if (j.noisy) {
      const how = j.byFault ? ' (demoted by --fault demote)' : '';
      t.demoted.push(cell(row, j) + how);
      if (j.flag) t.demotedFlag.push(cell(row, j) + how);
    } else if (j.flag) {
      t.reportedFlag.push(cell(row, j) + ' (' + j.cls + ')');
    }
  }
  return t;
}
function sayList(title, list) {
  say(title + ': ' + (list.length === 0 ? 'none' : String(list.length)));
  for (const item of list) say('  ' + item);
}

// ---- one part (runs in the child, or in this process for --dry --part) ---------------------------------------
function runPart(ctx, part) {
  const rec = RECIPE[part];
  const T = new Float64Array(NLANE * ctx.K);
  const res = { part, rows: [], voids: [], fired: false, shaSelf: ctx.shaSelf, shaCtrl: ctx.shaCtrl, shaCand: ctx.shaCand, code: 2 };
  let pass = 0;
  for (const step of rec.seq) {
    if (step === 'FIRE') {
      const msg = fire(ctx);
      if (msg !== '') { res.voids.push('part ' + part + ': ' + msg); say('RUN VOID: ' + msg); return res; }
      res.fired = true;
      continue;
    }
    pass++;
    for (const n of rec.sizes) {
      const lanes = makeLanes(ctx, rec.op, n);
      for (const name of rec.sets) {
        const r = runRow(ctx, lanes, rec.op, n, name, T);
        if (typeof r === 'string') { res.voids.push('part ' + part + ' pass ' + pass + ': ' + r); say('RUN VOID: ' + r); return res; }
        r.part = part;
        r.pass = pass;
        r.recipe = recipeClass(rec, step, name);
        res.rows.push(r);
        say(rowLine(r, judge(r)));
      }
    }
  }
  const want = recipeCount(part);
  const t = tally(res.rows);
  if (t.rows !== want.rows || t.gated !== want.gated) {
    res.voids.push('part ' + part + ' ran ' + t.rows + ' rows (' + t.gated + ' gated), its recipe has ' + want.rows + ' (' + want.gated + ' gated)');
  }
  res.code = res.voids.length > 0 || t.rowVoids.length > 0 ? 2 : (t.judgedFlag.length > 0 ? 1 : 0);
  return res;
}

// ---- the parent's side of one child ----------------------------------------------------------------------------
function spawnPart(ctx, part) {
  const args = [...process.execArgv, SELF_PATH, '--part', part, '--seed', String(ctx.seed)];
  if (ctx.dry) args.push('--dry');
  if (ctx.fault !== '') args.push('--fault', ctx.fault);
  if (ctx.logPath !== '') args.push('--log', ctx.logPath);
  const r = spawnSync(process.execPath, args, {
    stdio: ['ignore', 'inherit', 'inherit', 'pipe'],
    env: { ...process.env, [CHILD_ENV]: String(process.pid) },
    maxBuffer: 64 * 1024 * 1024,
  });
  const res = { part, rows: [], voids: [], fired: false, code: 2 };
  let why = '';
  if (r.error) why = 'could not run (' + r.error.message + ')';
  else if (r.signal) why = 'died by signal ' + r.signal;
  else if (r.status !== 0 && r.status !== 1 && r.status !== 2) why = 'unknown exit code ' + r.status;
  let rec = null;
  try {
    rec = JSON.parse(r.output && r.output[CHILD_FD] ? r.output[CHILD_FD].toString('utf8') : '');
  } catch {
    rec = null;
  }
  if (rec === null || typeof rec !== 'object' || rec.part !== part || !Array.isArray(rec.rows) || !Array.isArray(rec.voids)) {
    res.voids.push('part ' + part + ': ' + (why === '' ? 'exit code ' + r.status + ' but' : why + ';') + ' no result record');
    return res;
  }
  res.rows = rec.rows;
  res.fired = rec.fired === true;
  for (const v of rec.voids) res.voids.push(String(v));
  if (why !== '') { res.voids.push('part ' + part + ': ' + why); return res; }
  if (rec.shaSelf !== ctx.shaSelf || rec.shaCtrl !== ctx.shaCtrl || rec.shaCand !== ctx.shaCand) {
    res.voids.push('part ' + part + ': a file changed during the run (the child read other bytes than the parent)');
  }
  const t = tally(res.rows);
  const own = res.voids.length > 0 || t.rowVoids.length > 0 ? 2 : (t.judgedFlag.length > 0 ? 1 : 0);
  if (r.status === 2 && own !== 2) res.voids.push('part ' + part + ': exit code 2 with no reason on record');
  else if (r.status !== own) res.voids.push('part ' + part + ': exit code ' + r.status + ' disagrees with its rows (' + own + ')');
  if (r.status !== 2 && !res.fired) res.voids.push('part ' + part + ': did not report its fire');
  res.code = res.voids.length > 0 ? 2 : r.status;
  return res;
}

// ---- final lines -------------------------------------------------------------------------------------------------
function finish(ctx, results) {
  const rows = [];
  const voids = [];
  let childWorst = 0;
  for (const res of results) {
    for (const v of res.voids) voids.push(v);
    for (const row of res.rows) rows.push(row);
    if (res.code > childWorst) childWorst = res.code;
    const want = recipeCount(res.part);
    if (res.rows.length !== want.rows) voids.push('part ' + res.part + ' printed ' + res.rows.length + ' of its ' + want.rows + ' rows');
  }
  const t = tally(rows);
  for (const v of t.rowVoids) voids.push(v);
  const full = ctx.part === '';
  // A one-part run of a part whose recipe gates no row (struct): no row is judged, so its code is 0 or 2, never 1.
  const noGate = !full && recipeCount(ctx.part).gated === 0;
  if (full && (t.rows !== EXPECT_ROWS || t.gated !== EXPECT_GATED || t.reported !== EXPECT_REPORTED)) {
    voids.push('row count ' + t.rows + ' / ' + t.gated + ' gated / ' + t.reported + ' reported is not ' + EXPECT_ROWS + ' / ' + EXPECT_GATED + ' / ' + EXPECT_REPORTED);
  }
  // The judged-row floor: one more void reason, of a full run only. floor = 'part' (a one-part run: not
  // judged), 'met' or 'tripped'. The parts' own exit codes know nothing of it.
  let floor = 'part';
  if (full) {
    floor = t.judged >= JUDGED_MIN ? 'met' : 'tripped';
    if (floor === 'tripped') {
      voids.push('judged-row floor: ' + t.judged + ' of ' + t.gated + ' recipe-gated rows judged (' + t.demoted.length + ' demoted as noisy), need at least ' + JUDGED_MIN);
    }
  }
  say('');
  say('== final lines (' + (full ? 'all three parts' : 'part ' + ctx.part + ' only') + ') ==');
  say(t.rows + ' rows: ' + t.gated + ' gated, ' + t.reported + ' reported');
  say('(by recipe; a full run has ' + EXPECT_ROWS + ' = ' + EXPECT_GATED + ' + ' + EXPECT_REPORTED + ')');
  say('recipe-gated rows: ' + t.judged + ' judged, ' + t.demoted.length + ' demoted as noisy (A/A spread > ' + AA_SPREAD_MAX +
    (FAULT_DEMOTE ? ', or by --fault demote' : '') + ')');
  if (noGate) {
    say('part ' + ctx.part + ' gates no row by recipe: every row is REPORTED and none is judged, so nothing here can fail the check. ' +
      'Its exit code is 0 (not void) or 2 (void), never 1; exit 0 is not a pass.');
  }
  if (full) {
    say('judged-row floor: need at least ' + JUDGED_MIN + ' of the ' + EXPECT_GATED + ' recipe-gated rows judged; ' + t.judged + ' judged: ' +
      (floor === 'met' ? 'met' : 'NOT MET, the run is void'));
  } else {
    say('judged-row floor: not judged in a one-part run (at least ' + JUDGED_MIN + ' of ' + EXPECT_GATED + ' judged is decided only over all three parts of a full run)');
  }
  sayList('demoted rows, REPORTED (noisy), cannot fail the check', t.demoted);
  sayList('flagged judged rows (CAND lo > ' + FLAG_LO + '; these fail the check)', t.judgedFlag);
  sayList('flagged demoted rows (information)', t.demotedFlag);
  sayList('flagged reported rows (information)', t.reportedFlag);
  if (ctx.fault !== '') {
    say('flagged (lo > ' + FLAG_LO + '): ' + (t.judgedFlag.length + t.demotedFlag.length) + ' of ' + t.gated + ' recipe-gated rows (' +
      t.demotedFlag.length + ' of them demoted as noisy)' +
      (noGate ? '; ' + t.reportedFlag.length + ' of ' + t.reported + ' reported rows (information: this part gates no row)' : ''));
  }
  if (t.rows > 0 && t.slowMinAt !== '') {
    say('worst cells: judged CAND lo max ' + (t.judged > 0 ? f3(t.loMax) + ' at ' + t.loMaxAt : 'n/a (no judged row)') +
      ' | A/A spread max ' + f3(t.spreadMax) + ' at ' + t.spreadMaxAt + ' | SLOW min ' + t.slowMin.toFixed(2) + ' at ' + t.slowMinAt +
      ' (must be >= ' + SLOW_MIN + ')');
  }
  sayList('void reasons', voids);
  say('load1 / load5 / load15 (end): ' + loads());
  say('other busy node (>= 10% CPU, end): ' + busyNode());
  const code = voids.length > 0 || childWorst === 2 ? 2 : (t.judgedFlag.length > 0 || childWorst === 1 ? 1 : 0);
  return { code, flagged: t.judgedFlag.length, voids: voids.length, judged: t.judged, demoted: t.demoted.length, gated: t.gated, floor, noGate };
}
// What the last line gets when finish() did not run (a startup failure, an unexpected error, a child): no row.
function endOf(code, child) {
  return { code, child, flagged: 0, voids: 0, judged: 0, demoted: 0, gated: 0, floor: 'none', noGate: false };
}

// ---- command line ------------------------------------------------------------------------------------------------
function parseArgs(argv) {
  const opt = { dry: false, fault: '', seed: DEFAULT_SEED, logPath: '', part: '', error: '' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry') {
      opt.dry = true;
    } else if (arg === '--fault') {
      const v = argv[++i];
      if (!FAULTS.includes(v)) { opt.error = '--fault needs one of ' + FAULTS.join(', ') + ' (got ' + v + ')' + (v === undefined ? '' : didYouMean(v, FAULTS)); return opt; }
      opt.fault = v;
      opt.dry = true;
    } else if (arg === '--seed') {
      const raw = argv[++i];
      const v = raw === undefined || raw === '' ? NaN : Number(raw);
      if (!Number.isInteger(v) || v < 1 || v > 0xFFFFFFFF) { opt.error = '--seed needs an integer in 1..2^32-1 (got ' + raw + ')'; return opt; }
      opt.seed = v;
    } else if (arg === '--log') {
      const v = argv[++i];
      if (v === undefined || v === '' || v.startsWith('--')) { opt.error = '--log needs a file path (got ' + v + ')'; return opt; }
      opt.logPath = resolve(v);
    } else if (arg === '--part') {
      const v = argv[++i];
      if (!PARTS.includes(v)) { opt.error = '--part needs one of ' + PARTS.join(', ') + ' (got ' + v + ')' + (v === undefined ? '' : didYouMean(v, PARTS)); return opt; }
      opt.part = v;
    } else {
      opt.error = 'unknown argument ' + arg + didYouMean(arg, FLAGS);
      return opt;
    }
  }
  if (opt.fault === 'oracle' && ((opt.seed ^ 1) >>> 0) === 0) opt.error = '--fault oracle needs a seed other than 1 (its other data uses seed ^ 1)';
  return opt;
}

// ---- startup: header, pins, host, imports. Returns the context, or { fail } ------------------------------------
async function startup(opt, isChild) {
  const ctx = {
    dry: opt.dry, fault: opt.fault, seed: opt.seed, logPath: opt.logPath, part: opt.part, isChild,
    K: opt.dry ? K_DRY : K_RELEASE,
    shaSelf: '', shaCtrl: '', shaCand: '', pair: null, p50: null,
    ctrl: [], cand: [], ctrlProbe: null, candProbe: null, fail: '',
  };
  const unread = [];
  const read = (url) => {
    try { return readFileSync(url); } catch (e) { unread.push(e.message); return null; }
  };
  const bSelf = read(URL_SELF);
  const bCtrl = read(URL_CTRL);
  const bCand = read(URL_CAND);
  const bPair = read(URL_PAIR);
  const bP50 = read(URL_P50);
  const shaOf = (b) => (b === null ? 'UNREADABLE' : sha256(b));
  ctx.shaSelf = shaOf(bSelf);
  ctx.shaCtrl = shaOf(bCtrl);
  ctx.shaCand = shaOf(bCand);
  const shaPair = shaOf(bPair);
  const shaP50 = shaOf(bP50);
  const win = windowsSha();
  const host = process.env.QUIET_LOCK_HOST;
  const why = process.env.QUIET_LOCK_WHY;
  const mark = (got, pin) => (got === pin ? ' (matches the pin)' : ' (PIN MISMATCH)');

  if (isChild) {
    say('');
    say('# part ' + ctx.part + ': child pid ' + process.pid + ' of ' + process.ppid + ', ' + new Date().toISOString() + ', load1 / load5 / load15 ' + loads() +
      ', other busy node (>= 10% CPU): ' + busyNode() + ', K ' + ctx.K + ', script ' + ctx.shaSelf.slice(0, 8) + ' CTRL ' + ctx.shaCtrl.slice(0, 8) +
      ' CAND ' + ctx.shaCand.slice(0, 8));
  } else {
    const cpus = os.cpus();
    say('# LiteStatsMath release check: the guarded select (CAND) against the 1.0.3 build (CTRL). STATISTICAL tier.');
    say('');
    say('date: ' + new Date().toISOString());
    say('node: ' + process.version + ' (' + process.platform + '-' + process.arch + '); execArgv: [' + process.execArgv.join(' ') + ']; NODE_OPTIONS: ' +
      (process.env.NODE_OPTIONS === undefined ? 'unset' : process.env.NODE_OPTIONS));
    say('cpu: ' + (cpus.length > 0 ? cpus[0].model : 'unknown') + ' x ' + cpus.length);
    say('load1 / load5 / load15 (start): ' + loads());
    say('other busy node (>= 10% CPU, start): ' + busyNode());
    say('QUIET_LOCK_HOST: ' + (host === undefined ? 'unset (not run under the quiet lock)' : host) + '; QUIET_LOCK_WHY: ' + (why === undefined ? 'unset' : why));
    say('PRNG: xorshift32 (13, 17, 5); seed: ' + hex32(ctx.seed) + (ctx.seed === DEFAULT_SEED ? ' (default)' : ' (the WINDOWS_SHA pin is still checked at the default seed)'));
    say('K: ' + ctx.K + ' interleaved rounds (order reversed on odd rounds); mode: ' + (ctx.dry ? 'dry' : 'release') + '; fault: ' + (ctx.fault === '' ? 'none' : ctx.fault) +
      '; parts: ' + (ctx.part === '' ? 'q50, compute, struct (three child processes, in sequence)' : ctx.part + ' only (in this process; dry only)'));
    say('sha256 bench/release-check.mjs: ' + ctx.shaSelf);
    say('sha256 bench/old-1.0.3.mjs (CTRL, pinned): ' + ctx.shaCtrl + mark(ctx.shaCtrl, CTRL_SHA256));
    say('sha256 StatsMath.js (CAND, not pinned): ' + ctx.shaCand);
    say('sha256 test/fixtures/m3killer-pair-4096.f32 (pinned): ' + shaPair + mark(shaPair, PAIR_SHA256));
    say('sha256 test/fixtures/m3killer-p50-4096.f32 (pinned): ' + shaP50 + mark(shaP50, P50_SHA256));
    say('WINDOWS_SHA (' + win.windows + ' windows at the default seed, pinned): ' + win.hex + mark(win.hex, WINDOWS_SHA));
    say('definitions:');
    say('  op: part q50 = quantile(ring, 0.5, out); parts compute and struct = compute(ring, out). One part per process.');
    say('  lanes: CTRL#0-2 and CAND#0-2 = module instances ?t0, ?t1, ?t2 of each file; SLOW = the CTRL#0 class, its own instance, the op twice per iteration.');
    say('  statistic: base = median of the pooled CTRL timings; CAND = median(pooled CAND) / base; [lo .. hi] = min and max of the three');
    say('    per-instance medians / base (CAND, and as A/A for CTRL); SLOW = median(SLOW) / base; IQR% = IQR of the pooled CTRL timings / base.');
    say('  FLAG rule: a row is flagged when CAND lo > ' + FLAG_LO + ' (all three CAND instances more than 5% slower than CTRL). Only a judged gated row fails the check.');
    say('  NOISY_ROWS = \'' + NOISY_ROWS + '\', AA_SPREAD_MAX = ' + AA_SPREAD_MAX + ': a gated row whose three CTRL per-instance ratios spread hi - lo > ' + AA_SPREAD_MAX +
      ' is printed as REPORTED (noisy) and cannot fail the check.');
    say('  JUDGED_MIN = ' + JUDGED_MIN + ': a judged row is a recipe-gated row that is not demoted as noisy. A full run (all three parts; release or --dry) with fewer than ' +
      JUDGED_MIN + ' of its ' + EXPECT_GATED + ' recipe-gated rows judged is void (the judged-row floor): exit 2, never PASS, never FAIL.' +
      (ctx.part === '' ? '' : ' This is a one-part run: it does not judge the floor.'));
    say('  FIRE_REQUIRE_Q50 = ' + FIRE_REQUIRE_Q50 + ': the fire proof needs the pair fixture (k = 41 then 4054 on one array) and the p50 fixture (k = 2048):');
    say('    CTRL >= ' + FIRE_CTRL_MIN + ' reads per element, CAND < ' + FIRE_CAND_MAX + ', every selected value exact. Then CTRL ' + FIRE_CTRL_REPS + ' x and CAND ' + FIRE_CAND_REPS +
      ' x { compute(pair); quantile(p50, 0.5) } per timed class.');
    say('  SLOW control: SLOW < ' + SLOW_MIN + ' in any row voids the run. Oracle: every lane of every row against a sorted copy, before its timing.');
    say('  recipe: q50 and compute: n = ' + SIZES.join(', ') + ' x ' + NORMAL_SETS.length + ' sets; pass 1 GATED, FIRE, pass 2 REPORTED (transition), pass 3 GATED.');
    say('    struct: n = ' + STRUCT_N + ' x ' + STRUCT_SETS.join(', ') + '; passes 1, 2 and 3 REPORTED; FIRE; pass 4 REPORTED (transition); pass 5 REPORTED.');
    say('    The struct part gates nothing. saw2 and tri2 are REPORTED, not GATED: the 5% row rule is waived for saw2 and tri2 at n = ' + STRUCT_N +
      ' on the compute lane in every pass (maintainer ruling Q7-12 (a), plan addendum A11).');
    say('    A full run has ' + EXPECT_ROWS + ' rows = ' + EXPECT_GATED + ' gated + ' + EXPECT_REPORTED + ' reported.');
    say('  exit: 2 = void (startup pin, host, oracle, fire, SLOW control, non-finite or missing row, fewer than ' + JUDGED_MIN +
      ' judged rows in a full run), decided first; 1 = not void and a judged gated row is flagged; 0 = not void and none is.');
    if (ctx.fault !== '') {
      const candExit = ctx.part === '' ? '1 (2 instead when the judged-row floor or another void reason voids the run)' :
        (recipeCount(ctx.part).gated === 0 ? '0, or 2 when void: part ' + ctx.part + ' gates no row, so it cannot exit 1 and its flagged rows are listed as reported (information)' :
          '1 (2 when void; 0 when no judged row of this part is flagged, e.g. every gated row demoted as noisy)');
      say('  fault ' + ctx.fault + ': a teeth run; expected exit ' + (ctx.fault === 'cand' ? candExit : '2') + '.' +
        (ctx.fault === 'demote' ? ' Every recipe-gated row is demoted whatever its A/A spread, so no row is judged and the judged-row floor voids the run.' : ''));
    }
    say('');
  }

  // Checks, all before any timing.
  if (unread.length > 0) { ctx.fail = 'cannot read ' + unread.join('; '); return ctx; }
  if (os.endianness() !== 'LE') { ctx.fail = 'host is not little-endian: the fixtures and the window pin are little-endian Float32'; return ctx; }
  if (ctx.shaCtrl !== CTRL_SHA256) { ctx.fail = 'bench/old-1.0.3.mjs sha256 ' + ctx.shaCtrl + ' != pinned ' + CTRL_SHA256; return ctx; }
  if (shaPair !== PAIR_SHA256) { ctx.fail = 'm3killer-pair-4096.f32 sha256 ' + shaPair + ' != pinned ' + PAIR_SHA256; return ctx; }
  if (shaP50 !== P50_SHA256) { ctx.fail = 'm3killer-p50-4096.f32 sha256 ' + shaP50 + ' != pinned ' + P50_SHA256; return ctx; }
  if (bPair.byteLength !== 4 * FIRE_N || bP50.byteLength !== 4 * FIRE_N) { ctx.fail = 'a fixture is not ' + FIRE_N + ' Float32 values'; return ctx; }
  if (win.hex !== WINDOWS_SHA) { ctx.fail = 'WINDOWS_SHA ' + win.hex + ' != pinned ' + WINDOWS_SHA + ' (dataset() no longer builds the pinned windows on this engine)'; return ctx; }
  if (NOISY_ROWS !== 'report') { ctx.fail = 'NOISY_ROWS must be \'report\''; return ctx; }
  if (!ctx.dry && host !== QUIET) {
    ctx.fail = 'the host is not QUIET (QUIET_LOCK_HOST is ' + (host === undefined ? 'unset' : '\'' + host + '\'') + ', need \'' + QUIET + '\'): a release run needs the quiet lock; use --dry for a preliminary run';
    return ctx;
  }
  ctx.pair = f32Of(bPair);
  ctx.p50 = f32Of(bP50);
  const need = ['_quickSelect', 'compute', 'quantile'];
  for (const [label, url, tags] of [['bench/old-1.0.3.mjs', URL_CTRL, ctx.ctrl], ['StatsMath.js', URL_CAND, ctx.cand]]) {
    for (const tag of ['t0', 't1', 't2', 'probe']) {
      let C = null;
      try {
        C = (await import(url.href + '?' + tag)).StatsMath;
      } catch (e) {
        ctx.fail = label + '?' + tag + ' cannot be imported: ' + e.message;
        return ctx;
      }
      if (typeof C !== 'function') { ctx.fail = label + '?' + tag + ': no StatsMath class'; return ctx; }
      for (const m of need) {
        if (typeof C.prototype[m] !== 'function') { ctx.fail = label + '?' + tag + ': StatsMath.prototype.' + m + ' missing'; return ctx; }
      }
      if (tag !== 'probe') tags.push(C);
      else if (url === URL_CTRL) ctx.ctrlProbe = C;
      else ctx.candProbe = C;
    }
  }
  return ctx;
}

// ---- main --------------------------------------------------------------------------------------------------------
let IS_CHILD = false;
async function main(argv) {
  const opt = parseArgs(argv);
  if (opt.error !== '') { say('STARTUP FAIL: ' + opt.error); return endOf(2, false); }
  FAULT_DEMOTE = opt.fault === 'demote';
  const isChild = opt.part !== '' && spawnedByThisScript();
  IS_CHILD = isChild;
  if (opt.part !== '' && !opt.dry && !isChild) {
    say('STARTUP FAIL: --part needs --dry on the command line (a release run is the parent with its three parts)');
    return endOf(2, false);
  }
  if (FAULT_DEMOTE && opt.part !== '' && !isChild) {
    say('STARTUP FAIL: --fault demote needs a full run (the judged-row floor it must trip is judged only over all three parts): drop --part');
    return endOf(2, false);
  }
  if (opt.logPath !== '') {
    try {
      if (!isChild) writeFileSync(opt.logPath, '');
      LOG_FD = openSync(opt.logPath, 'a');
    } catch (e) {
      say('STARTUP FAIL: cannot open the log ' + opt.logPath + ': ' + e.message);
      return endOf(2, isChild);
    }
  }
  const ctx = await startup(opt, isChild);
  if (ctx.fail !== '') {
    say('STARTUP FAIL: ' + ctx.fail);
    if (isChild) writeAll(CHILD_FD, Buffer.from(JSON.stringify({ part: opt.part, rows: [], voids: ['part ' + opt.part + ': STARTUP FAIL: ' + ctx.fail], fired: false }), 'utf8'));
    return endOf(2, isChild);
  }
  if (isChild) {
    const res = runPart(ctx, ctx.part);
    say('# part ' + ctx.part + ' done: ' + res.rows.length + ' rows, exit code ' + res.code + ', load1 / load5 / load15 ' + loads());
    writeAll(CHILD_FD, Buffer.from(JSON.stringify(res), 'utf8'));
    return endOf(res.code, true);
  }
  const results = [];
  if (ctx.part !== '') {
    results.push(runPart(ctx, ctx.part));
  } else {
    for (const part of PARTS) results.push(spawnPart(ctx, part));
  }
  const fin = finish(ctx, results);
  return { ...fin, child: false };
}

const ARGV = process.argv.slice(2);
const DRYISH = ARGV.includes('--dry') || ARGV.includes('--fault');
let END = endOf(2, false);
try {
  END = await main(ARGV);
} catch (e) {
  END = endOf(2, IS_CHILD);
  try { say('RUN VOID: unexpected error: ' + (e && e.stack ? e.stack : String(e))); } catch { /* nothing left to write to */ }
}
if (SINK[0] === -1) say('');
if (!END.child) {
  const counts = '; ' + END.judged + ' of ' + END.gated + ' recipe-gated rows judged, ' + END.demoted + ' demoted as noisy';
  const voidWhy = END.floor !== 'tripped' ? 'run void' :
    'run void by the judged-row floor (need at least ' + JUDGED_MIN + ' judged)' + (END.voids > 1 ? ' and ' + (END.voids - 1) + ' other void reason(s)' : '');
  // A part that gates no row: its 0 says "not void", not "no judged gated row flagged" (there is none to judge).
  const clean = END.noGate ? 'not void, with no row judged (this part gates no row by recipe)' : 'no judged gated row flagged';
  const what = END.code === 0 ? clean : (END.code === 1 ? END.flagged + ' judged gated row(s) flagged' : voidWhy);
  // A one-part run applies no judged-row floor: its line says so instead of "as in a release run".
  const how = END.floor === 'part' ? 'is this part\'s own: the judged-row floor (at least ' + JUDGED_MIN + ' of ' + EXPECT_GATED + ' judged) is decided only in a full run' :
    'is computed as in a release run';
  if (DRYISH) say('PRELIMINARY: no verdict (dry run; the exit code ' + END.code + ' = ' + what + ' ' + how + ')' + counts);
  else if (END.code === 2) say('NO VERDICT (exit 2): ' + voidWhy + counts);
  else say('VERDICT: ' + (END.code === 0 ? 'PASS' : 'FAIL') + ' (exit ' + END.code + '): ' + what + counts);
}
process.exitCode = END.code;
