// test/guard.test.mjs -- worst-case guard gates for the selection routine (1.0.4, ROADMAP item 7).
//
// G1 read count      pinned median-of-three killer (n = 4096): k = 41 then k = 4054 on ONE Proxy-counted
//                    plain Array must read < 60n = 245,760 elements. The Proxy throws at limit + 1 reads, so
//                    an unguarded select aborts fast instead of running ~4.2M reads.
// G2 fallback oracle a BUDGET-ZERO TWIN of the build (its `let work = ...;` replaced by `let work = 0;`,
//                    its _partition made to throw) sends every select straight to the cold fallback; the
//                    fallback must satisfy value / sides / multiset / outside on n = 2..40 (all k, plus one
//                    random sub-range per array).
// G3 allocation      compute() on the killer's +0.5 twin (fractional values: a boxed double would show) holds
//                    < 1.0 B/op in steady state; a native-sort stub control must read >= 16 B/op.
// G4 parity          the grid + killer values equal test/golden/parity-86b5d39.json (cut from published 1.0.3).
// Every gate has an EXECUTED must-fail control that asserts the control DOES fail. Nothing in this file
// skips: a missing build feature, golden or fixture FAILS the test.
//
// Expected values come from the spec / the golden file / a sorted copy, never from the build's own output.
// Build under test: LITE_STATS_MATH_IMPL (a path, resolved against cwd) when set, else ../StatsMath.js.
// Run with --expose-gc (npm test does).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { getHeapSpaceStatistics } from 'node:v8';
import {
  DATASET_NAMES, GOLDEN_NS, GOLDEN_PS, COMPUTE_FIELDS,
  dataset, makeRng, ringOf, dec, ruleZ, datasetDigest,
} from './_datasets.mjs';

const IMPL_URL = process.env.LITE_STATS_MATH_IMPL
  ? pathToFileURL(resolve(process.env.LITE_STATS_MATH_IMPL))
  : new URL('../StatsMath.js', import.meta.url);
const { StatsMath } = await import(IMPL_URL.href);
const IMPL_SOURCE = readFileSync(fileURLToPath(IMPL_URL), 'utf8');

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');
const bytesOf = (f32) => new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
const sortedCopy = (a) => Float32Array.from(a).sort();

// ---- pinned fixtures (Float32 little-endian, n = 4096), sha256 checked at every load ---------------------

const N = 4096;
const FIXTURES = {
  pair: {
    file: 'm3killer-pair-4096.f32',
    sha256: '3961b9f2a6590d3d2db0d916fc0db17bee55e4f82ca091d117344fba46c467a3',
    ps: [0.01, 0.99],
  },
  p50: {
    file: 'm3killer-p50-4096.f32',
    sha256: '453500ab2e086db38472659e37965a3ce8dd4f68e35d44a52833288db4778ec7',
    ps: [0.5],
  },
};

/** Decode + verify fixture bytes: length 4n and sha256, else throw (never a skip). Returns a plain Array. */
function decodeFixture(buf, fx) {
  if (buf.length !== N * 4) throw new Error(fx.file + ' is ' + buf.length + ' bytes, expected ' + (N * 4));
  const got = sha256Hex(buf);
  if (got !== fx.sha256) throw new Error(fx.file + ' is sha256 ' + got + ', expected ' + fx.sha256);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const values = new Array(N);
  for (let i = 0; i < N; i++) values[i] = dv.getFloat32(i * 4, true);
  return values;
}

const fixtureCache = new Map();
function loadFixture(name) {
  if (!fixtureCache.has(name)) {
    const fx = FIXTURES[name];
    fixtureCache.set(name, decodeFixture(readFileSync(new URL('./fixtures/' + fx.file, import.meta.url)), fx));
  }
  return fixtureCache.get(name);
}

/** The "+0.5 twin": Math.fround(v + 0.5) per element (exact and order-preserving for these integer inputs). */
function twinOf(values) {
  const t = new Array(values.length);
  for (let i = 0; i < values.length; i++) {
    t[i] = Math.fround(values[i] + 0.5);
    if (t[i] - values[i] !== 0.5) throw new Error('twin is not exact at index ' + i + ' (' + values[i] + ')');
  }
  return t;
}

// ---- G3: allocation on the killer path ----------------------------------------------------------------------------

class Ring {
  constructor(src) { this._v = src; }
  copyTo(dst, off = 0) { dst.set(this._v, off); return this._v.length; }   // dst.set: no per-element boxing
  get count() { return this._v.length; }
  get capacity() { return this._v.length; }
}

const WARM = 1000;
const OPS = 10000;
const WINDOWS = 4;

function newSpaceUsed() {
  const s = getHeapSpaceStatistics();
  for (let i = 0; i < s.length; i++) if (s[i].space_name === 'new_space') return s[i].space_used_size;
  return NaN;
}

// Same method as hygiene.test.mjs: new_space used-size delta per window after gc(); windows where a scavenge
// ran (negative delta) are dropped; steady = min over windows 1..WINDOWS-1 (window 0 is warm-up); an
// empty-loop baseline measured the same way is subtracted.
function steady(fn, log) {
  for (let i = 0; i < WARM; i++) fn();
  let best = Infinity;
  const all = [];
  for (let w = 0; w < WINDOWS; w++) {
    globalThis.gc();
    const a = newSpaceUsed();
    for (let i = 0; i < OPS; i++) fn();
    const bop = (newSpaceUsed() - a) / OPS;
    all.push(bop.toFixed(2));
    if (w > 0 && bop >= 0 && bop < best) best = bop;
  }
  if (log) log.push(all.join(' '));
  return best;
}
function bytesPerOp(fn, log) {
  const base = steady(() => {}, log);
  const raw = steady(fn, log);
  assert.ok(Number.isFinite(base) && Number.isFinite(raw), 'every window hit a scavenge; lane is blind');
  return raw - base;
}

test('G3 lane preconditions: gc exposed, new_space readable', () => {
  assert.ok(typeof globalThis.gc === 'function', 'run with --expose-gc');
  assert.ok(Number.isFinite(newSpaceUsed()));
});

test('G3 compute() on the killer +0.5 twin allocates < 1.0 B/op; a native-sort stub control reads >= 16 B/op', (t) => {
  const twin = Float32Array.from(twinOf(loadFixture('pair')));
  const ring = new Ring(twin);
  const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };

  // first-fallback bytes: the very first compute() on a fresh instance (diagnostic, not gated)
  const first = new StatsMath(N);
  globalThis.gc();
  const f0 = newSpaceUsed();
  first.compute(ring, out);
  const f1 = newSpaceUsed();
  t.diagnostic('first compute() on a fresh instance: ' + (f1 - f0) + ' B new_space (not gated)');
  const sorted = Float32Array.from(twin).sort();
  assert.ok(ruleZ(out.p01, sorted[K1]) && ruleZ(out.p99, sorted[K2]), 'compute() on the twin differs from the sorted copy');

  const sm = new StatsMath(N);
  const logL = [];
  const lane = bytesPerOp(() => { sm.compute(ring, out); }, logL);

  const ctl = new StatsMath(N);
  // One native-sort subarray view per TWO compute() calls (the k = 4054 select). The view is a real
  // allocation whether it is parked or not (104 B per view; the sink only keeps the last four alive).
  // About 52 B/op = about 0.52 MB per window, half the new space, so a window never reaches a scavenge.
  // One view per call is 1.04 MB, under 1 % from the limit; the plan's literal stub (a view in both
  // selects, 208 B/op) wraps the new space once and reads 103 B/op, because steady() drops a scavenged
  // window only when its delta is negative.
  const sink = [null, null, null, null];
  let sinkAt = 0;
  let turn = 0;
  ctl._quickSelect = (a, l, r, k) => {
    if (k !== K2) return;
    if ((turn = (turn + 1) & 1) !== 0) return;
    const v = a.subarray(l, r + 1);
    sink[sinkAt = (sinkAt + 1) & 3] = v;
    v.sort();
  };
  const ctlOut = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
  const logC = [];
  const control = bytesPerOp(() => { ctl.compute(ring, ctlOut); }, logC);

  t.diagnostic('lane ' + lane.toFixed(3) + ' B/op; control (native-sort subarray stub) ' + control.toFixed(3) +
    ' B/op (WARM ' + WARM + ' OPS ' + OPS + ' windows ' + WINDOWS + ')');
  t.diagnostic('windows B/op [baseline | lane]: ' + logL.join(' | ') + '; [baseline | control]: ' + logC.join(' | '));
  assert.ok(control >= 16, 'control measured ' + control + ' B/op; the lane cannot detect allocation');
  assert.ok(lane < 1.0, 'compute() on the killer twin allocated ' + lane + ' B/op');
});

test('G3 twin path: the +0.5 twin reads exactly the pinned bytes\' read count (k = 41 then 4054)', (t) => {
  const pinned = loadFixture('pair');
  const twin = twinOf(pinned);
  const sm = new StatsMath(N);
  const sel = (a, l, r, k) => sm._quickSelect(a, l, r, k);
  const CAP = 1e8;   // uncapped in practice: exact counts, even for an unguarded build
  const a = readRow(sel, pinned, [K1, K2], CAP);
  const b = readRow(sel, twin, [K1, K2], CAP);
  t.diagnostic('pinned reads=' + a.reads + ' twin reads=' + b.reads);
  assert.ok(!a.aborted && !b.aborted);
  assert.equal(b.reads, a.reads);
  assert.ok(a.ok && b.ok);
});

// ---- G1: read-count gate ----------------------------------------------------------------------------------

const K1 = Math.round((N - 1) * 0.01);   // 41: compute()'s own p01 rank
const K2 = Math.round((N - 1) * 0.99);   // 4054: compute()'s own p99 rank
const K50 = Math.round((N - 1) * 0.5);   // 2048: quantile(0.5)
const READ_LIMIT = 60 * N;               // 245,760: strictly fewer reads
const INDEX_KEY = /^-?\d+$/;

class ReadBudgetExceeded extends Error {
  constructor(limit) { super('read budget exceeded: ' + (limit + 1) + ' element reads'); }
}

/** Proxy over a plain Array that counts element reads and throws on read limit + 1. */
function countedArray(target, limit) {
  const box = { reads: 0 };
  box.proxy = new Proxy(target, {
    get(t, key) {
      if (typeof key === 'string' && INDEX_KEY.test(key)) {
        if (++box.reads > limit) throw new ReadBudgetExceeded(limit);
      }
      return t[key];
    },
  });
  return box;
}

/** Selects each k of ks in order on ONE counted array; returns { reads, aborted, ok }. */
function readRow(select, values, ks, limit) {
  const want = sortedCopy(values);
  const target = values.slice();
  const c = countedArray(target, limit);
  let aborted = false;
  let ok = true;
  try {
    for (const k of ks) {
      select(c.proxy, 0, values.length - 1, k);
      ok = ok && ruleZ(target[k], want[k]);   // read right after this select, before the next moves it
    }
  } catch (e) {
    if (!(e instanceof ReadBudgetExceeded)) throw e;
    aborted = true;
  }
  return { reads: c.reads, aborted, ok };
}

const fmtReads = (r) => (r.aborted
  ? '> ' + READ_LIMIT + ' (aborted at read ' + r.reads + ')'
  : r.reads + ' = ' + (r.reads / N).toFixed(2) + 'n');

/** The unguarded 1.0.3 loop over THE BUILD'S OWN _partition. */
function unguardedSelect(sm) {
  return (a, left, right, k) => {
    while (left < right) {
      const j = sm._partition(a, left, right);
      if (k <= j) right = j;
      else left = j + 1;
    }
  };
}

test('G1 setup: ranks and limit', () => {
  assert.equal(K1, 41);
  assert.equal(K2, 4054);
  assert.equal(K50, 2048);
  assert.equal(READ_LIMIT, 245760);
});

test('G1 read count: pinned pair killer, n=4096, k=41 then k=4054 reads < 60n', (t) => {
  const sm = new StatsMath(N);
  const r = readRow((a, l, rr, k) => sm._quickSelect(a, l, rr, k), loadFixture('pair'), [K1, K2], READ_LIMIT);
  t.diagnostic('pair reads=' + fmtReads(r));
  assert.ok(!r.aborted, 'pair killer: more than 60n element reads (aborted at read ' + r.reads + ')');
  assert.ok(r.reads < READ_LIMIT, 'pair killer: ' + r.reads + ' reads >= 60n');
  assert.ok(r.ok, 'pair killer: a selected element differs from the sorted copy');
});

test('G1 must-fail control: the counter counts, and the unguarded 1.0.3 loop DOES abort at the limit', (t) => {
  const lin = countedArray(new Array(N).fill(1), READ_LIMIT);
  let s = 0;
  for (let i = 0; i < N; i++) s += lin.proxy[i];
  assert.equal(s, N);
  assert.equal(lin.reads, N, 'the Proxy counter missed element reads');
  const sm = new StatsMath(N);
  const r = readRow(unguardedSelect(sm), loadFixture('pair'), [K1, K2], READ_LIMIT);
  t.diagnostic('control unguarded loop on the pair killer: aborted=' + r.aborted + ' abort read index=' + r.reads);
  assert.ok(r.aborted, 'control passed: the read gate cannot see an unguarded quadratic select');
  assert.equal(r.reads, READ_LIMIT + 1);
});

// A1 of the plan addenda: the ruled text gates the PAIR killer only, so the p50 killer is print-only
// (no threshold invented); its fixture is still sha256-checked and its selected value oracle-checked.
test('G1 p50 killer (print-only, k=2048): reads per element; value equals the sorted copy when not aborted', (t) => {
  const sm = new StatsMath(N);
  const r = readRow((a, l, rr, k) => sm._quickSelect(a, l, rr, k), loadFixture('p50'), [K50], READ_LIMIT);
  t.diagnostic('p50 k=2048 reads=' + fmtReads(r) + (r.aborted ? '' : ' per element=' + (r.reads / N).toFixed(3)) + ' (print-only, not gated)');
  if (!r.aborted) assert.ok(r.ok, 'p50 killer: selected element differs from the sorted copy');
});

// ---- G2: fallback oracle on a budget-zero twin ----------------------------------------------------------------

const WORK_RE = /let work = [^;]+;/g;

async function buildTwinClass() {
  const found = IMPL_SOURCE.match(WORK_RE);
  const count = found === null ? 0 : found.length;
  assert.equal(count, 1, 'expected exactly one `let work = ...;` anchor in the build, found ' + count);
  const twinSource = IMPL_SOURCE.replace(/let work = [^;]+;/, 'let work = 0;');
  assert.notEqual(twinSource, IMPL_SOURCE);
  const mod = await import('data:text/javascript;base64,' + Buffer.from(twinSource, 'utf8').toString('base64'));
  assert.equal(typeof mod.StatsMath, 'function', 'twin module does not export StatsMath');
  return mod.StatsMath;
}

/** Same five shapes as quickselect.test.mjs genArray: wide, 8 levels (ties), constant, sorted, reverse. */
function genArray(rng, n, variant) {
  const a = new Array(n);
  for (let i = 0; i < n; i++) {
    const x = rng();
    switch (variant) {
      case 0: a[i] = Math.fround(x / 4294967296 * 100); break;
      case 1: a[i] = x >>> 29; break;
      case 2: a[i] = 3; break;
      case 3: a[i] = i; break;
      default: a[i] = n - i; break;
    }
  }
  return a;
}

/** Finite values mixed with +Infinity / -Infinity (one of each at distinct random slots, others at ~1/8). */
function genInfMix(rng, n) {
  const a = new Array(n);
  for (let i = 0; i < n; i++) {
    const x = rng();
    const lo = x & 15;
    a[i] = lo < 2 ? Infinity : (lo < 4 ? -Infinity : Math.fround((x >>> 4) / 268435456 * 100 - 50));
  }
  const i0 = rng() % n;
  const i1 = (i0 + 1 + (rng() % (n - 1))) % n;
  a[i0] = Infinity;
  a[i1] = -Infinity;
  return a;
}

/** Small values mixed with +0 / -0 (one of each at distinct random slots, others at ~1/4 each). */
function genZeroMix(rng, n) {
  const a = new Array(n);
  for (let i = 0; i < n; i++) {
    const x = rng();
    const b = x >>> 29;
    const mag = Math.fround((x & 0xFFFF) / 65536 * 4);
    a[i] = b < 2 ? -0 : (b < 4 ? 0 : (b < 6 ? mag : -mag));
  }
  const i0 = rng() % n;
  const i1 = (i0 + 1 + (rng() % (n - 1))) % n;
  a[i0] = 0;
  a[i1] = -0;
  return a;
}

const SEEDS = [0x9E3779B9, 0x2545F491];   // two data streams (x 5 genArray variants = 10 arrays per n)
const MIX_SEED = 0x1B873593;               // infmix / zeromix data stream
const RANGE_SEED = 0xC2B2AE35;             // sub-range + k stream (independent of every data stream)

/** Total order that separates -0 from +0 (no NaN in these cases). */
function totalCmp(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  if (a === 0 && b === 0) {
    const na = Object.is(a, -0);
    const nb = Object.is(b, -0);
    return na === nb ? 0 : (na ? -1 : 1);
  }
  return 0;
}

/** Run select over every case; returns violation counters and coverage counters. */
function fallbackViolations(select) {
  const dataRngs = SEEDS.map((s) => makeRng(s));
  const mixRng = makeRng(MIX_SEED);
  const rangeRng = makeRng(RANGE_SEED);
  const v = {
    value: 0, sides: 0, multiset: 0, outside: 0,
    cases: 0, fullCases: 0, subCases: 0, strictSub: 0, arrays: 0, infBoth: 0, zeroBoth: 0, tieArrays: 0,
  };

  const runCase = (base, left, right, k) => {
    v.cases++;
    const target = base.slice();
    let oob = 0;
    const touch = (key) => {
      if (typeof key === 'string' && INDEX_KEY.test(key)) {
        const i = +key;
        if (i < left || i > right) oob++;
      }
    };
    const proxy = new Proxy(target, {
      get(t, key) { touch(key); return t[key]; },
      set(t, key, val) { touch(key); t[key] = val; return true; },
    });
    select(proxy, left, right, k);
    const sortedRange = base.slice(left, right + 1).sort(totalCmp);
    if (!ruleZ(target[k], sortedRange[k - left])) v.value++;
    let lo = -Infinity;
    let hi = Infinity;
    for (let i = left; i < k; i++) if (target[i] > lo) lo = target[i];
    for (let i = k + 1; i <= right; i++) if (target[i] < hi) hi = target[i];
    if (!(lo <= target[k] && target[k] <= hi)) v.sides++;
    const after = target.slice(left, right + 1).sort(totalCmp);
    for (let i = 0; i < after.length; i++) if (!Object.is(sortedRange[i], after[i])) { v.multiset++; break; }
    let outside = oob;
    for (let i = 0; i < base.length; i++) if ((i < left || i > right) && !Object.is(base[i], target[i])) outside++;
    if (outside > 0) v.outside++;
  };

  for (let n = 2; n <= 40; n++) {
    const arrays = [];
    for (let s = 0; s < SEEDS.length; s++) for (let variant = 0; variant < 5; variant++) arrays.push(genArray(dataRngs[s], n, variant));
    arrays.push(genInfMix(mixRng, n));
    arrays.push(genZeroMix(mixRng, n));
    for (const base of arrays) {
      v.arrays++;
      if (base.includes(Infinity) && base.includes(-Infinity)) v.infBoth++;
      if (base.some((x) => Object.is(x, 0)) && base.some((x) => Object.is(x, -0))) v.zeroBoth++;
      if (new Set(base).size < n) v.tieArrays++;
      for (let k = 0; k < n; k++) { v.fullCases++; runCase(base, 0, n - 1, k); }
      const l2 = rangeRng() % (n - 1);
      const r2 = l2 + 1 + (rangeRng() % (n - 1 - l2));
      const k2 = l2 + (rangeRng() % (r2 - l2 + 1));
      v.subCases++;
      if (r2 - l2 + 1 < n) v.strictSub++;
      runCase(base, l2, r2, k2);
    }
  }
  v.total = v.value + v.sides + v.multiset + v.outside;
  return v;
}

const fmtV = (v) => 'cases=' + v.cases + ' (full ' + v.fullCases + ', sub ' + v.subCases + ', strict sub ' + v.strictSub + ')' +
  ' arrays=' + v.arrays + ' value=' + v.value + ' sides=' + v.sides + ' multiset=' + v.multiset +
  ' outside=' + v.outside;

test('G2 fallback oracle: budget-zero twin, n = 2..40 x 12 arrays x every k (+ one sub-range each)', async (t) => {
  const Twin = await buildTwinClass();
  const sm = new Twin(64);
  sm._partition = () => { throw new Error('twin: _partition was called; the select did not go straight to the fallback'); };
  t.diagnostic('seeds: data ' + SEEDS.map((s) => '0x' + s.toString(16)).join(',') + ' mix 0x' + MIX_SEED.toString(16) +
    ' range 0x' + RANGE_SEED.toString(16));
  const v = fallbackViolations((a, l, r, k) => sm._quickSelect(a, l, r, k));
  t.diagnostic(fmtV(v));
  // coverage floor (12 * sum(2..40) = 12 * 819 = 9,828 full-range cases + 39 * 12 sub-range cases)
  assert.equal(v.fullCases, 9828);
  assert.equal(v.subCases, 468);
  assert.equal(v.cases, 9828 + 468);
  assert.equal(v.arrays, 468);
  assert.ok(v.strictSub >= 400, 'sub-range coverage floor: ' + v.strictSub + ' strict sub-ranges < 400');
  assert.equal(v.infBoth, 39, 'every infmix array holds both +Infinity and -Infinity');
  assert.equal(v.zeroBoth >= 39, true, 'every zeromix array holds both +0 and -0');
  assert.ok(v.tieArrays >= 39 * 4, 'tie coverage floor: ' + v.tieArrays);
  assert.equal(v.value, 0, 'value: ' + fmtV(v));
  assert.equal(v.sides, 0, 'sides: ' + fmtV(v));
  assert.equal(v.multiset, 0, 'multiset: ' + fmtV(v));
  assert.equal(v.outside, 0, 'outside: ' + fmtV(v));
});

test('G2 must-fail control: a no-op select DOES violate value and sides on the same cases', (t) => {
  const v = fallbackViolations((a, l, r, k) => {});
  t.diagnostic('control no-op: ' + fmtV(v));
  assert.ok(v.value > 0, 'control passed: the value check cannot see a non-selecting select');
  assert.ok(v.sides > 0, 'control passed: the sides check cannot see a non-selecting select');
});

// ---- G4: parity against the golden cut from published 1.0.3 --------------------------------------------------------

const GOLDEN_URL = new URL('./golden/parity-86b5d39.json', import.meta.url);
const GOLDEN_FORMAT = 'lite-stats-math-guard-golden/1';
const GOLDEN_SRC_SHA = '4a142c62ec58dd8dff9ae592367b0807a8df44a84b24cf31b8075c9fc351a842';
const GRID_ROWS = DATASET_NAMES.length * GOLDEN_NS.length;   // 9 * 7 = 63
const KILLER_ROWS = 4;                                        // pair/pinned, pair/twin, p50/pinned, p50/twin

/** Fail-closed validation of a parsed golden; throws on any drift. */
function validateGolden(g) {
  const need = (cond, msg) => { if (!cond) throw new Error('golden: ' + msg); };
  need(g !== null && typeof g === 'object', 'not an object');
  need(g.format === GOLDEN_FORMAT, 'format is ' + JSON.stringify(g.format));
  need(g.source && g.source.sha256 === GOLDEN_SRC_SHA, 'source sha256 is not the published 1.0.3 pin');
  need(Array.isArray(g.fixtures) && g.fixtures.length === 2, 'fixtures list');
  for (const [i, name] of ['pair', 'p50'].entries()) {
    need(g.fixtures[i].name === name && g.fixtures[i].sha256 === FIXTURES[name].sha256, 'fixture ' + name + ' sha256');
  }
  need(g.datasetDigest === datasetDigest(DATASET_NAMES, GOLDEN_NS), 'dataset digest drift');
  need(g.rowCount === GRID_ROWS && Array.isArray(g.rows) && g.rows.length === GRID_ROWS, 'grid row count');
  need(g.killerRowCount === KILLER_ROWS && Array.isArray(g.killerRows) && g.killerRows.length === KILLER_ROWS, 'killer row count');
  return g;
}

function loadGolden(url = GOLDEN_URL) {
  return validateGolden(JSON.parse(readFileSync(url, 'utf8')));   // a missing file throws: never a skip
}

/** Count grid rows whose compute fields, scratchpad digest or any quantile differ from the golden. */
function gridMismatches(g, mk) {
  let bad = 0;
  let r = 0;
  const first = [];
  for (const name of DATASET_NAMES) {
    for (const n of GOLDEN_NS) {
      const row = g.rows[r++];
      if (row.dataset !== name || row.n !== n) throw new Error('golden grid order drift at row ' + (r - 1));
      const sm = mk(n);
      const ring = ringOf(dataset(name, n));
      const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
      sm.compute(ring, out);
      let miss = null;
      for (const f of COMPUTE_FIELDS) if (miss === null && !Object.is(out[f], dec(row.compute[f]))) miss = f;
      const pad = sm.scratchpad;
      if (miss === null && sha256Hex(new Uint8Array(pad.buffer, pad.byteOffset, pad.byteLength)) !== row.scratchSha256) miss = 'scratchpad';
      const q = { quantile: 0 };
      for (const p of GOLDEN_PS) {
        sm.quantile(ring, p, q);
        if (miss === null && !Object.is(q.quantile, dec(row.quantile[String(p)]))) miss = 'quantile(' + p + ')';
      }
      if (miss !== null) { bad++; if (first.length < 5) first.push(name + ' n=' + n + ' ' + miss); }
    }
  }
  return { bad, first };
}

test('G4 loader fails closed: missing file, wrong format, wrong source sha, wrong fixture sha, row counts', () => {
  assert.throws(() => loadGolden(new URL('./golden/parity-does-not-exist.json', import.meta.url)));
  const g = loadGolden();   // the real golden must load: a missing golden FAILS here
  const mutants = [
    (x) => { x.format = 'lite-stats-math-guard-golden/2'; },
    (x) => { delete x.format; },
    (x) => { x.source.sha256 = '0'.repeat(64); },
    (x) => { x.fixtures[0].sha256 = '0'.repeat(64); },
    (x) => { x.fixtures[1].sha256 = '0'.repeat(64); },
    (x) => { x.datasetDigest = '0'.repeat(64); },
    (x) => { x.rows.pop(); },
    (x) => { x.rowCount = 62; },
    (x) => { x.killerRows.pop(); },
    (x) => { x.killerRowCount = 3; },
  ];
  for (const [i, mutate] of mutants.entries()) {
    const copy = structuredClone(g);
    mutate(copy);
    assert.throws(() => validateGolden(copy), /golden:/, 'mutant ' + i + ' was accepted');
  }
  // fixture bytes: truncated, bit-flipped, and the good bytes
  const good = readFileSync(new URL('./fixtures/' + FIXTURES.pair.file, import.meta.url));
  assert.equal(decodeFixture(good, FIXTURES.pair).length, N);
  assert.throws(() => decodeFixture(good.subarray(0, good.length - 4), FIXTURES.pair), /bytes/);
  const flipped = Buffer.from(good);
  flipped[0] ^= 1;
  assert.throws(() => decodeFixture(flipped, FIXTURES.pair), /sha256/);
  assert.throws(() => decodeFixture(good, FIXTURES.p50), /sha256/);
});

test('G4 parity: all 63 grid rows (5 compute fields, scratchpad sha256, 11 quantiles) match the golden exactly', (t) => {
  const g = loadGolden();
  const m = gridMismatches(g, (n) => new StatsMath(n));
  t.diagnostic('grid rows=' + g.rows.length + ' mismatching=' + m.bad);
  assert.equal(m.bad, 0, 'mismatching grid rows: ' + m.first.join('; '));
});

test('G4 parity: the 4 killer rows (pinned and +0.5 twin) equal the golden values (rule Z)', () => {
  const g = loadGolden();
  let r = 0;
  for (const name of ['pair', 'p50']) {
    const fx = FIXTURES[name];
    const pinned = loadFixture(name);
    for (const [variant, values] of [['pinned', pinned], ['twin', twinOf(pinned)]]) {
      const label = name + '/' + variant;
      const row = g.killerRows[r++];
      assert.equal(row.fixture, name, label + ': order');
      assert.equal(row.variant, variant, label + ': order');
      assert.equal(row.n, N);
      assert.equal(row.inputSha256, sha256Hex(bytesOf(Float32Array.from(values))), label + ': input bytes');
      assert.deepEqual(row.computeRanks, [K1, K2], label + ': compute ranks');
      for (const p of fx.ps) assert.equal(row.ranks[String(p)], Math.round((N - 1) * p), label + ': rank of ' + p);
      const sm = new StatsMath(N);
      const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
      sm.compute(ringOf(values), out);
      for (const f of COMPUTE_FIELDS) assert.ok(ruleZ(out[f], dec(row.compute[f])), label + ': ' + f + ' got ' + out[f] + ' want ' + row.compute[f]);
      const q = { quantile: 0 };
      for (const p of fx.ps) {
        sm.quantile(ringOf(values), p, q);
        assert.ok(ruleZ(q.quantile, dec(row.quantile[String(p)])), label + ': quantile(' + p + ') got ' + q.quantile + ' want ' + row.quantile[String(p)]);
      }
    }
  }
  assert.equal(r, KILLER_ROWS);
});

test('G4 must-fail control: a non-selecting _quickSelect stub DOES mismatch grid rows', (t) => {
  const g = loadGolden();
  const m = gridMismatches(g, (n) => {
    const sm = new StatsMath(n);
    sm._quickSelect = (a, l, r, k) => {};
    return sm;
  });
  t.diagnostic('control no-op select: mismatching grid rows=' + m.bad + ' of ' + g.rows.length);
  assert.ok(m.bad > 0, 'control passed: the parity grid cannot see a non-selecting select');
});
