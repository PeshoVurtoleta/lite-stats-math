// test/zero-sign.test.mjs -- Q-ACC4 (a): pins the SIGN of a zero min / max on a -0 / +0 tie.
//
// What it pins: compute() reduces min / max in ONE sequential pass with `if (v < min) min = v;
// if (v > max) max = v;`, so when -0 and +0 tie, the FIRST-SEEN zero wins. Every window of
// length 1..6 over {+0, -0, 1, -1} (5460 windows, fixed order) is fed through compute() and
// out.min / out.max are compared with strict Object.is against a sequential reference loop
// written below (law 11: === / assert.equal cannot see -0 vs +0).
//
// Why: the maintainer declined the two-accumulator min / max split (Q-ACC4 (a)). That research
// candidate flips the zero sign on some windows while all 186 earlier tests still pass.
// Must-fail control: .handoff/archive/1.0.6/research/acc/cand/MM2.mjs (sha256 13087508...) -- this file must FAIL on it.
// Frozen 1.0.4 (sha 1642f467) and current StatsMath.js (4c7f828a) must PASS.
//
// Build under test: LITE_STATS_MATH_IMPL (a path, resolved against cwd) when set, else ../StatsMath.js.
// Rows added to the suite: exactly 2 (min, max).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { ringOf } from './_datasets.mjs';

const IMPL_URL = process.env.LITE_STATS_MATH_IMPL
  ? pathToFileURL(resolve(process.env.LITE_STATS_MATH_IMPL))
  : new URL('../StatsMath.js', import.meta.url);
const { StatsMath } = await import(IMPL_URL.href);
const IMPL_SHA = createHash('sha256').update(readFileSync(fileURLToPath(IMPL_URL))).digest('hex');

const ALPHABET = [0, -0, 1, -1];
const MAX_N = 6;
const fmt = (v) => (Object.is(v, -0) ? '-0' : String(v));

/** Sequential reference, same statement order as compute(); NaN is skipped. */
function refMinMax(w) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < w.length; i++) {
    const v = w[i];
    if (v !== v) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

// Run the whole grid once; both tests read the tallies.
const sm = new StatsMath(MAX_N);
const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
const res = {
  windows: 0,
  min: { bad: 0, first: null, negZero: 0, negZeroBoth: 0, posZeroBoth: 0 },
  max: { bad: 0, first: null, negZero: 0, negZeroBoth: 0, posZeroBoth: 0 },
};
for (let n = 1; n <= MAX_N; n++) {
  const w = new Array(n).fill(0);
  const total = 4 ** n;
  for (let code = 0; code < total; code++) {
    let c = code;
    for (let i = 0; i < n; i++) { w[i] = ALPHABET[c & 3]; c >>= 2; }
    res.windows++;
    const [rmin, rmax] = refMinMax(w);
    out.min = NaN; out.max = NaN; // a skipped store cannot pass on a stale value
    sm.compute(ringOf(w), out);
    const hasNeg = w.some((v) => Object.is(v, -0));
    const hasPos = w.some((v) => Object.is(v, 0));
    const both = hasNeg && hasPos;
    for (const [k, want] of [['min', rmin], ['max', rmax]]) {
      const r = res[k];
      if (Object.is(want, -0)) r.negZero++;
      if (both && Object.is(want, -0)) r.negZeroBoth++;
      if (both && Object.is(want, 0)) r.posZeroBoth++;
      if (!Object.is(out[k], want)) {
        r.bad++;
        if (r.first === null) r.first = '[' + w.map(fmt).join(',') + '] want=' + fmt(want) + ' got=' + fmt(out[k]);
      }
    }
  }
}

for (const k of ['min', 'max']) {
  test('zero sign: ' + k + ' matches the sequential reference on all windows (impl ' + IMPL_SHA.slice(0, 8) + ')', (t) => {
    const r = res[k];
    t.diagnostic('impl sha256 ' + IMPL_SHA.slice(0, 8) + ' windows=' + res.windows
      + ' oracle ' + k + '=-0 on ' + r.negZero + ' (both zeros present on ' + r.negZeroBoth + '), ' + k + '=+0 with both zeros present on ' + r.posZeroBoth
      + ' mismatches=' + r.bad);
    assert.equal(res.windows, 5460);
    // Teeth, exact pins. Closed forms: windows over {+0,-0,1} (or {+0,-0,-1}) whose first zero is -0:
    // sum n=1..6 of (3^n-1)/2 = 543; those with both zeros present: 543 - sum(2^n-1) = 423; by the
    // +0/-0 symmetry the same 423 for first zero +0 with both present.
    assert.equal(r.negZero, 543, 'oracle ' + k + ' = -0 count');
    assert.equal(r.negZeroBoth, 423, 'oracle ' + k + ' = -0 with both zeros present');
    assert.equal(r.posZeroBoth, 423, 'oracle ' + k + ' = +0 with both zeros present');
    assert.equal(r.bad, 0, r.bad + ' of ' + res.windows + ' windows differ; first: ' + r.first);
  });
}
