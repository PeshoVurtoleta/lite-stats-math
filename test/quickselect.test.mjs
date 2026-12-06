// test/quickselect.test.mjs -- quickselect gates (plan G1 TASK 4, assertions A1-A3).
//
// A1 read-count gate: n = 4096, select k = 41 then k = 4054 on the SAME Proxy-counted plain Array.
//    Every row must stay under 20n element reads; constant must stay <= 10n. The Proxy throws at
//    20n + 1 reads, so a quadratic build fails fast instead of running ~2.5e7 reads.
// A2 _partition post-condition: left <= j < right, max(left..j) <= pivot <= min(j+1..right),
//    same multiset, nothing outside [left, right] read or written.
// A3 oracle: rule Z (Object.is, or both zeros) against a sorted copy.
// Every gate has an executed must-fail control that asserts the control DOES fail.
//
// Build under test: LITE_STATS_MATH_IMPL (a path, resolved against cwd) when set, else ../StatsMath.js.
// The selected element is read back from the array (arr[k]) after _quickSelect, never from its return
// value, so the gate holds for either return shape (plan addendum A-2).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BASE_NAMES, dataset, makeRng, ringOf, ruleZ, SEED } from './_datasets.mjs';

const IMPL_URL = process.env.LITE_STATS_MATH_IMPL
  ? pathToFileURL(resolve(process.env.LITE_STATS_MATH_IMPL))
  : new URL('../StatsMath.js', import.meta.url);
const { StatsMath } = await import(IMPL_URL.href);

// ---- independent reference pieces (controls only; never the build under test) ------------------

/** 1.0.1's Lomuto partition, copied verbatim as a control: returns right on an all-ties range. */
function lomutoPartition(arr, left, right) {
  const mid = (left + right) >>> 1;
  if (arr[mid] < arr[left]) { const t = arr[left]; arr[left] = arr[mid]; arr[mid] = t; }
  if (arr[right] < arr[left]) { const t = arr[left]; arr[left] = arr[right]; arr[right] = t; }
  if (arr[right] < arr[mid]) { const t = arr[mid]; arr[mid] = arr[right]; arr[right] = t; }
  const pivot = arr[mid];
  arr[mid] = arr[right];
  arr[right] = pivot;
  let i = left;
  for (let j = left; j < right; j++) {
    if (arr[j] <= pivot) { const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp; i++; }
  }
  arr[right] = arr[i];
  arr[i] = pivot;
  return i;
}

function lomutoSelect(arr, left, right, k) {
  while (left < right) {
    const p = lomutoPartition(arr, left, right);
    if (p === k) return arr[k];
    if (p < k) left = p + 1;
    else right = p - 1;
  }
  return arr[k];
}

const sortedCopy = (a) => Float64Array.from(a).sort();

// ---- A1: read-count gate ------------------------------------------------------------------------

const N = 4096;
const K1 = Math.round((N - 1) * 0.01);
const K2 = Math.round((N - 1) * 0.99);
const READ_LIMIT = 20 * N;    // 81,920: every row must read strictly fewer
const CONST_LIMIT = 10 * N;   // 40,960: constant must read at most this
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

/** Two selects (K1 then K2) through the counted proxy; returns { reads, r1, aborted, ok }. */
function readCountRow(select, name) {
  const data = dataset(name, N);
  const want = sortedCopy(data);
  const target = data.slice();
  const c = countedArray(target, READ_LIMIT);
  let r1 = -1;
  let aborted = false;
  let ok = true;
  try {
    select(c.proxy, 0, N - 1, K1);
    r1 = c.reads;
    ok = ruleZ(target[K1], want[K1]);
    select(c.proxy, 0, N - 1, K2);
    ok = ok && ruleZ(target[K2], want[K2]);
  } catch (e) {
    if (!(e instanceof ReadBudgetExceeded)) throw e;
    aborted = true;
  }
  return { reads: c.reads, r1, aborted, ok };
}

const fmtReads = (r) => (r.aborted
  ? '> ' + READ_LIMIT + ' (aborted at read ' + (READ_LIMIT + 1) + ')'
  : r.reads + ' = ' + (r.reads / N).toFixed(2) + 'n (k=' + K1 + ': ' + r.r1 + ', k=' + K2 + ': ' + (r.reads - r.r1) + ')');

test('A1 setup: k pair and limits', () => {
  assert.equal(K1, 41);
  assert.equal(K2, 4054);
  assert.equal(READ_LIMIT, 81920);
  assert.equal(CONST_LIMIT, 40960);
});

for (const name of ['constant', 'sorted', 'reverse', 'levels16', 'uniform', 'frametime']) {
  test('A1 read count n=4096 k=41,4054: ' + name, (t) => {
    const sm = new StatsMath(N);
    const r = readCountRow((a, l, rr, k) => sm._quickSelect(a, l, rr, k), name);
    t.diagnostic(name + ' reads=' + fmtReads(r));
    assert.ok(!r.aborted, name + ': read budget 20n exceeded (quadratic select)');
    assert.ok(r.reads < READ_LIMIT, name + ': ' + r.reads + ' reads >= 20n');
    if (name === 'constant') assert.ok(r.reads <= CONST_LIMIT, 'constant: ' + r.reads + ' reads > 10n');
    assert.ok(r.ok, name + ': selected element differs from the sorted oracle');
  });
}

test('A1 must-fail control: the counter counts, and a quadratic select DOES abort', (t) => {
  const lin = countedArray(new Array(N).fill(1), READ_LIMIT);
  let s = 0;
  for (let i = 0; i < N; i++) s += lin.proxy[i];
  assert.equal(s, N);
  assert.equal(lin.reads, N, 'the Proxy counter missed element reads');
  const r = readCountRow(lomutoSelect, 'constant');
  t.diagnostic('control lomuto constant reads=' + fmtReads(r));
  assert.ok(r.aborted, 'control passed: the read gate cannot see a quadratic select');
});

// ---- A2: _partition post-condition --------------------------------------------------------------

function genArray(rng, n, variant) {
  const a = new Array(n);
  for (let i = 0; i < n; i++) {
    const x = rng();
    switch (variant) {
      case 0: a[i] = Math.fround(x / 4294967296 * 100); break;   // wide
      case 1: a[i] = x >>> 29; break;                              // 8 levels: many ties
      case 2: a[i] = 3; break;                                     // constant
      case 3: a[i] = i; break;                                     // sorted
      default: a[i] = n - i; break;                                // reverse
    }
  }
  return a;
}

function partitionViolations(partition) {
  const rng = makeRng(SEED);
  const v = { bounds: 0, order: 0, multiset: 0, outside: 0, cases: 0 };
  for (let n = 2; n <= 40; n++) {
    for (let a = 0; a < 50; a++) {
      const base = genArray(rng, n, a % 5);
      const l2 = rng() % (n - 1);
      const r2 = l2 + 1 + (rng() % (n - 1 - l2));
      for (const [left, right] of [[0, n - 1], [l2, r2]]) {
        v.cases++;
        const target = base.slice();
        let oob = 0;
        const inRange = (key) => {
          if (typeof key === 'string' && INDEX_KEY.test(key)) {
            const i = +key;
            if (i < left || i > right) oob++;
          }
        };
        const proxy = new Proxy(target, {
          get(t, key) { inRange(key); return t[key]; },
          set(t, key, val) { inRange(key); t[key] = val; return true; },
        });
        const mid = (left + right) >>> 1;
        const three = [base[left], base[mid], base[right]].sort((x, y) => x - y);
        const pivot = three[1];
        const j = partition(proxy, left, right);
        if (!(Number.isInteger(j) && left <= j && j < right)) v.bounds++;
        let lo = -Infinity;
        let hi = Infinity;
        const jj = Number.isInteger(j) ? j : left;
        for (let i = left; i <= jj && i <= right; i++) if (target[i] > lo) lo = target[i];
        for (let i = jj + 1; i <= right; i++) if (target[i] < hi) hi = target[i];
        if (!(lo <= pivot && pivot <= hi)) v.order++;
        const before = sortedCopy(base.slice(left, right + 1));
        const after = sortedCopy(target.slice(left, right + 1));
        for (let i = 0; i < before.length; i++) if (!Object.is(before[i], after[i])) { v.multiset++; break; }
        let outside = oob;
        for (let i = 0; i < n; i++) if ((i < left || i > right) && !Object.is(base[i], target[i])) outside++;
        if (outside > 0) v.outside++;
      }
    }
  }
  v.total = v.bounds + v.order + v.multiset + v.outside;
  return v;
}

const fmtV = (v) => 'cases=' + v.cases + ' bounds=' + v.bounds + ' order=' + v.order +
  ' multiset=' + v.multiset + ' outside=' + v.outside + ' total=' + v.total;

test('A2 _partition post-condition, n = 2..40 x 50 arrays x {full, sub-range}', (t) => {
  const sm = new StatsMath(64);
  const v = partitionViolations((a, l, r) => sm._partition(a, l, r));
  t.diagnostic(fmtV(v));
  assert.equal(v.cases, 39 * 50 * 2);
  assert.equal(v.total, 0, fmtV(v));
});

test('A2 must-fail control: a Lomuto partition (returns right on ties) DOES violate', (t) => {
  const v = partitionViolations(lomutoPartition);
  t.diagnostic('control ' + fmtV(v));
  assert.ok(v.bounds > 0, 'control passed: the post-condition cannot see j === right');
});

// ---- A3: oracle ---------------------------------------------------------------------------------

const ORACLE_PS = [0, 0.01, 0.5, 0.99, 1];

/** Oracle over every k (direct select) and the public quantile()/compute() surface. */
function oracleMismatches(select, mk) {
  const m = { direct: 0, quantile: 0, compute: 0, checked: 0, first: [] };
  const miss = (kind, msg) => { m[kind]++; if (m.first.length < 5) m.first.push(msg); };
  // every k, n = 2..40, on the NaN-free shapes (the select precondition: no NaN)
  for (const name of [...BASE_NAMES, 'infmix', 'zeromix']) {
    for (let n = 2; n <= 40; n++) {
      const src = dataset(name, n);
      const want = sortedCopy(src);
      for (let k = 0; k < n; k++) {
        const arr = Float32Array.from(src);
        select(arr, 0, n - 1, k);
        m.checked++;
        if (!ruleZ(arr[k], want[k])) miss('direct', name + ' n=' + n + ' k=' + k + ' got=' + arr[k] + ' want=' + want[k]);
      }
    }
  }
  const surface = (name, n) => {
    const src = dataset(name, n);
    const want = sortedCopy(src);
    const ring = ringOf(src);
    const sm = mk(n);
    const q = { quantile: 0 };
    for (const p of ORACLE_PS) {
      sm.quantile(ring, p, q);
      const w = want[Math.round((n - 1) * p)];
      m.checked++;
      if (!ruleZ(q.quantile, w)) miss('quantile', name + ' n=' + n + ' p=' + p + ' got=' + q.quantile + ' want=' + w);
    }
    const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
    sm.compute(ring, out);
    const pairs = [['min', want[0]], ['max', want[n - 1]],
      ['p01', want[Math.round((n - 1) * 0.01)]], ['p99', want[Math.round((n - 1) * 0.99)]]];
    for (const [f, w] of pairs) {
      m.checked++;
      if (!ruleZ(out[f], w)) miss('compute', name + ' n=' + n + ' ' + f + ' got=' + out[f] + ' want=' + w);
    }
  };
  for (const name of BASE_NAMES) for (const n of [9, 100, 1024, 4096]) surface(name, n);
  for (const name of ['infmix', 'zeromix']) for (const n of [8, 9]) surface(name, n);
  m.total = m.direct + m.quantile + m.compute;
  return m;
}

const fmtM = (m) => 'checked=' + m.checked + ' direct=' + m.direct + ' quantile=' + m.quantile +
  ' compute=' + m.compute + ' total=' + m.total;

test('A3 oracle (rule Z vs sorted copy): every k n = 2..40, quantile/compute on the dataset grid', (t) => {
  const sel = new StatsMath(64);
  const m = oracleMismatches((a, l, r, k) => sel._quickSelect(a, l, r, k), (n) => new StatsMath(n));
  t.diagnostic(fmtM(m));
  assert.equal(m.total, 0, fmtM(m) + ' first: ' + m.first.join('; '));
});

test('A3 must-fail control: _quickSelect -> (a, l, r, k) => a[k] DOES mismatch', (t) => {
  const broken = (a, l, r, k) => a[k];
  const m = oracleMismatches(broken, (n) => {
    const sm = new StatsMath(n);
    sm._quickSelect = broken;
    return sm;
  });
  t.diagnostic('control ' + fmtM(m));
  assert.ok(m.direct > 0, 'control passed: the direct oracle cannot see a non-selecting select');
  assert.ok(m.quantile > 0, 'control passed: the quantile oracle cannot see a non-selecting select');
});
