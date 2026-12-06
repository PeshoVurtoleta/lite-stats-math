// test/parity.test.mjs -- A4: the build under test against the golden vectors cut from 1.0.1.
//
// Comparison (maintainer rule A-1): strict Object.is on avg/min/max and on every field when n <= 8
// (insertion-sort path, unchanged); rule Z (Object.is, or both zeros) on quantiles when n >= 9.
// Zero-sign-only quantile differences are counted and reported via t.diagnostic.
//
// Build under test: LITE_STATS_MATH_IMPL (a path, resolved against cwd) when set, else ../StatsMath.js.
// The golden file is test/golden/parity-e043467.json, cut by test/golden/cut.mjs from the frozen
// 1.0.1 build only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import {
  SEED, DATASET_NAMES, GOLDEN_NS, GOLDEN_PS, COMPUTE_FIELDS,
  dataset, ringOf, dec, ruleZ, datasetDigest,
} from './_datasets.mjs';

const IMPL_URL = process.env.LITE_STATS_MATH_IMPL
  ? pathToFileURL(resolve(process.env.LITE_STATS_MATH_IMPL))
  : new URL('../StatsMath.js', import.meta.url);
const { StatsMath } = await import(IMPL_URL.href);
const IMPL_SHA = createHash('sha256').update(readFileSync(fileURLToPath(IMPL_URL))).digest('hex');

const GOLDEN_COMMIT = 'e043467';
const GOLDEN_SHA = 'f587a2cc071650fc4aaa901dc890be2884853bbf2e264cacd7511b111c3ea294';
const GOLDEN = JSON.parse(readFileSync(new URL('./golden/parity-e043467.json', import.meta.url), 'utf8'));
const STRICT_FIELDS = new Set(['avg', 'min', 'max']);

/** Run every golden row through instances from mk(n); count mismatches and zero-sign-only diffs. */
function compareAll(mk, rows) {
  let mismatches = 0;
  let signDiffs = 0;
  let checked = 0;
  const first = [];
  const note = (row, field, want, got) => {
    mismatches++;
    if (first.length < 5) first.push(row.dataset + ' n=' + row.n + ' ' + field + ' want=' + String(want) + ' got=' + String(got));
  };
  const cmp = (row, field, strict, want, got) => {
    checked++;
    if (Object.is(want, got)) return;
    if (!strict && ruleZ(want, got)) { signDiffs++; return; }
    note(row, field, want, got);
  };
  for (const row of rows) {
    const ring = ringOf(dataset(row.dataset, row.n));
    const sm = mk(row.n);
    const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
    sm.compute(ring, out);
    const small = row.n <= 8;
    for (const f of COMPUTE_FIELDS) {
      cmp(row, f, small || STRICT_FIELDS.has(f), dec(row.compute[f]), out[f]);
    }
    const q = { quantile: 0 };
    for (const p of GOLDEN_PS) {
      sm.quantile(ring, p, q);
      cmp(row, 'quantile(' + p + ')', small, dec(row.quantile[String(p)]), q.quantile);
    }
  }
  return { mismatches, signDiffs, checked, first };
}

test('golden file header: source pin, grid, dataset digest', () => {
  assert.equal(GOLDEN.format, 'lite-stats-math-golden/1');
  assert.equal(GOLDEN.source.commit, GOLDEN_COMMIT);
  assert.equal(GOLDEN.source.sha256, GOLDEN_SHA);
  assert.equal(GOLDEN.prng.seed, '0x' + SEED.toString(16).toUpperCase());
  assert.deepEqual(GOLDEN.datasets, [...DATASET_NAMES]);
  assert.deepEqual(GOLDEN.ns, [...GOLDEN_NS]);
  assert.deepEqual(GOLDEN.ps, [...GOLDEN_PS]);
  assert.deepEqual(GOLDEN.computeFields, [...COMPUTE_FIELDS]);
  assert.equal(GOLDEN.rowCount, DATASET_NAMES.length * GOLDEN_NS.length);
  assert.equal(GOLDEN.rows.length, GOLDEN.rowCount);
  assert.equal(GOLDEN.datasetDigest, datasetDigest(DATASET_NAMES, GOLDEN_NS),
    'test/_datasets.mjs drifted from the inputs the golden file was cut from');
  for (const row of GOLDEN.rows) {
    for (const f of COMPUTE_FIELDS) assert.equal(typeof row.compute[f], 'string');
    for (const p of GOLDEN_PS) assert.equal(typeof row.quantile[String(p)], 'string');
  }
});

test('A4 parity vs golden: strict avg/min/max and n <= 8, rule Z on quantiles at n >= 9', (t) => {
  const r = compareAll((n) => new StatsMath(n), GOLDEN.rows);
  t.diagnostic('impl sha256 ' + IMPL_SHA + (IMPL_SHA === GOLDEN_SHA ? ' (= golden source)' : ''));
  t.diagnostic('checked=' + r.checked + ' mismatches=' + r.mismatches + ' zeroSignOnlyDiffs=' + r.signDiffs);
  assert.equal(r.checked, GOLDEN.rows.length * (COMPUTE_FIELDS.length + GOLDEN_PS.length));
  assert.equal(r.mismatches, 0, 'first mismatches: ' + r.first.join('; '));
  if (IMPL_SHA === GOLDEN_SHA) {
    // The golden source itself must reproduce its own vectors bit-for-bit, zero signs included.
    assert.equal(r.signDiffs, 0, 'the golden source build produced zero-sign diffs against its own golden');
  }
});

test('A4 must-fail control: a non-selecting _quickSelect DOES mismatch the golden', (t) => {
  const r = compareAll((n) => {
    const sm = new StatsMath(n);
    sm._quickSelect = (a, l, r2, k) => a[k];
    return sm;
  }, GOLDEN.rows);
  t.diagnostic('control mismatches=' + r.mismatches + ' (must be > 0)');
  assert.ok(r.mismatches > 0, 'control passed: the parity comparison cannot see a broken select');
});

test('A4 must-fail control: strict comparison DOES flag a zero-sign flip at n <= 8', (t) => {
  const rows = structuredClone(GOLDEN.rows);
  let flipped = null;
  for (const row of rows) {
    if (row.n > 8) continue;
    for (const p of GOLDEN_PS) {
      const v = row.quantile[String(p)];
      if (v === '0' || v === '-0') {
        row.quantile[String(p)] = v === '0' ? '-0' : '0';
        flipped = row.dataset + ' n=' + row.n + ' quantile(' + p + ')';
        break;
      }
    }
    if (flipped) break;
  }
  assert.ok(flipped, 'no zero quantile at n <= 8 in the golden: the sign control has nothing to flip');
  const r = compareAll((n) => new StatsMath(n), rows);
  t.diagnostic('flipped ' + flipped + ' -> mismatches=' + r.mismatches + ' (must be > 0)');
  assert.ok(r.mismatches > 0, 'control passed: strict comparison missed a zero-sign flip at n <= 8');
});
