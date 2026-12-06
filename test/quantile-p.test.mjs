// test/quantile-p.test.mjs -- quantile(p = NaN) fails closed (assertions P1-P8).
// Maintainer ruling: p = NaN writes NaN to out[key]; the check runs before anything else, so an
// empty window with NaN p also writes NaN (an empty window with a numeric p still writes 0).
// Maintainer ruling 2026-12-06: a non-number p (typeof p !== 'number') also writes NaN, checked before
// the ring is read (copyTo is not called), also on an empty window.
// On the frozen 70d829a build (and on the NaN-only cand-nanp build for P6-undefined, P7, P8) P1, P2, P3
// (its NaN step), P5-NaN-p, P6, P7 and the P8 -0 cases fail; P4, P5 numeric-p and P8 p=0 are regression pins.
// Expected values: NaN by ruling; min/max/median computed here by a plain loop / sort of the input.
//
// Build under test: LITE_STATS_MATH_IMPL (a path, resolved against cwd) when set, else ../StatsMath.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ringOf, ruleZ } from './_datasets.mjs';

const IMPL_URL = process.env.LITE_STATS_MATH_IMPL
  ? pathToFileURL(resolve(process.env.LITE_STATS_MATH_IMPL))
  : new URL('../StatsMath.js', import.meta.url);
const { StatsMath } = await import(IMPL_URL.href);

// mulberry32: seeded 32-bit PRNG, local to this file.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fracValues(n, seed) {
  const r = rng(seed);
  const v = new Array(n);
  for (let i = 0; i < n; i++) v[i] = Math.fround((r() - 0.5) * 1000);
  return v;
}

const SIZES = [0, 5, 9, 100, 4096];

// ---- P1 ----
for (const n of SIZES) {
  test('P1 p=NaN default key -> out.quantile is NaN, returns out (n=' + n + ')', () => {
    const sm = new StatsMath(Math.max(n, 1));
    const out = {};
    const ret = sm.quantile(ringOf(fracValues(n, 11 + n)), NaN, out);
    assert.equal(ret, out);
    assert.ok(Object.is(out.quantile, NaN), 'got ' + String(out.quantile));
  });
}

// ---- P2 ----
for (const n of SIZES) {
  test('P2 p=NaN custom key q -> out.q is NaN, out.quantile untouched (n=' + n + ')', () => {
    const sm = new StatsMath(Math.max(n, 1));
    const out = {};
    const ret = sm.quantile(ringOf(fracValues(n, 21 + n)), NaN, out, 'q');
    assert.equal(ret, out);
    assert.ok(Object.is(out.q, NaN), 'got ' + String(out.q));
    assert.equal('quantile' in out, false);
    assert.equal(out.quantile, undefined);
  });
}

// ---- P3 ----
test('P3 NaN p between two valid calls leaves the instance intact', () => {
  const vals = fracValues(100, 31);
  const sorted = Float64Array.from(vals).sort();
  const sm = new StatsMath(100);
  const ring = ringOf(vals);
  const out = {};
  sm.quantile(ring, 0.5, out);
  const median = out.quantile;
  assert.ok(Number.isFinite(median));
  assert.ok(vals.includes(median), 'median must be a window sample');
  assert.ok(median >= sorted[0] && median <= sorted[99]);
  sm.quantile(ring, NaN, out);
  assert.ok(Object.is(out.quantile, NaN));
  sm.quantile(ring, 0.5, out);
  assert.ok(Object.is(out.quantile, median));
});

// ---- P4 ----
{
  const vals = fracValues(100, 41);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < vals.length; i++) { if (vals[i] < lo) lo = vals[i]; if (vals[i] > hi) hi = vals[i]; }
  const cases = [
    ['-1', -1, 'min'], ['-Infinity', -Infinity, 'min'], ['-0', -0, 'min'], ['0', 0, 'min'],
    ['2', 2, 'max'], ['Infinity', Infinity, 'max'], ['1', 1, 'max'],
  ];
  for (const [label, p, which] of cases) {
    test('P4 clamp: p=' + label + ' equals ' + which + ' (n=100 fractional)', () => {
      const sm = new StatsMath(100);
      const out = {};
      sm.quantile(ringOf(vals), p, out);
      const want = which === 'min' ? lo : hi;
      assert.ok(ruleZ(out.quantile, want), 'got ' + out.quantile + ' want ' + want);
    });
  }
}

// ---- P5 ----
for (const n of [5, 100]) {
  test('P5 window with NaN samples + p=NaN -> NaN (n=' + n + ')', () => {
    const vals = fracValues(n, 51 + n);
    vals[0] = NaN; vals[n >> 1] = NaN;
    const sm = new StatsMath(n);
    const out = {};
    sm.quantile(ringOf(vals), NaN, out);
    assert.ok(Object.is(out.quantile, NaN), 'got ' + String(out.quantile));
  });
  test('P5 all-NaN samples + numeric p -> 0 (n=' + n + ')', () => {
    const sm = new StatsMath(n);
    const out = {};
    sm.quantile(ringOf(new Array(n).fill(NaN)), 0.5, out);
    assert.ok(ruleZ(out.quantile, 0), 'got ' + String(out.quantile));
  });
}

// ---- P6 ---- (ruling: the p check runs before the ring is read)
function spyRing(values) {
  const r = {
    calls: 0,
    get count() { return values.length; },
    get capacity() { return values.length; },
    copyTo(dst, off = 0) {
      r.calls++;
      for (let i = 0; i < values.length; i++) dst[off + i] = values[i];
      return values.length;
    },
  };
  return r;
}
for (const [label, p] of [['NaN', NaN], ['undefined', undefined]]) {
  for (const key of [undefined, 'q']) {
    test('P6 p=' + label + ' key=' + String(key) + ' -> copyTo is never called', () => {
      const sm = new StatsMath(100);
      const ring = spyRing(fracValues(100, 61));
      const out = {};
      if (key === undefined) sm.quantile(ring, p, out); else sm.quantile(ring, p, out, key);
      assert.equal(ring.calls, 0);
    });
  }
}
test('P6 control: p=0.5 calls copyTo exactly once (the spy works)', () => {
  const sm = new StatsMath(100);
  const ring = spyRing(fracValues(100, 62));
  sm.quantile(ring, 0.5, {});
  assert.equal(ring.calls, 1);
});

// ---- P7 ---- (ruling: typeof p !== 'number' -> NaN)
const NON_NUMBERS = [
  ['undefined', undefined], ['null', null], ['true', true], ['false', false], ['"abc"', 'abc'],
  ['"0.5"', '0.5'], ['{}', {}], ['[]', []], ['10n', 10n],
];
for (const [label, p] of NON_NUMBERS) {
  test('P7 non-number p=' + label + ' default key -> NaN (n=100)', () => {
    const sm = new StatsMath(100);
    const out = {};
    const ret = sm.quantile(ringOf(fracValues(100, 71)), p, out);
    assert.equal(ret, out);
    assert.ok(Object.is(out.quantile, NaN), 'got ' + String(out.quantile));
  });
}
for (const [label, p] of [['undefined', undefined], ['"0.5"', '0.5']]) {
  test('P7 non-number p=' + label + ' key q -> out.q NaN (n=100)', () => {
    const sm = new StatsMath(100);
    const out = {};
    sm.quantile(ringOf(fracValues(100, 72)), p, out, 'q');
    assert.ok(Object.is(out.q, NaN), 'got ' + String(out.q));
    assert.equal('quantile' in out, false);
  });
  test('P7 non-number p=' + label + ' on an empty window -> NaN (n=0)', () => {
    const sm = new StatsMath(1);
    const out = {};
    sm.quantile(ringOf([]), p, out);
    assert.ok(Object.is(out.quantile, NaN), 'got ' + String(out.quantile));
  });
}

// ---- P8 ---- (mechanism pin: the clamp sends p = -0 to a +0 index; old builds gave Math.round(x * -0) = -0)
for (const n of [5, 9, 100, 4096]) {
  test('P8 _calcQuantile(' + n + ', -0) returns +0 (n=' + n + ')', () => {
    const stats = new StatsMath(4096);
    assert.ok(Object.is(stats._calcQuantile(n, -0), 0));
  });
  // Regression pin: p = 0 already gave +0.
  test('P8 pin _calcQuantile(' + n + ', 0) returns +0 (n=' + n + ')', () => {
    const stats = new StatsMath(4096);
    assert.ok(Object.is(stats._calcQuantile(n, 0), 0));
  });
}
