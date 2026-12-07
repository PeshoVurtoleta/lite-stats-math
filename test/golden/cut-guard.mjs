// test/golden/cut-guard.mjs -- cut the guard golden: the parity grid + a scratchpad digest per row,
// plus value rows for the two pinned median-of-three killers (pinned bytes and their +0.5 twins).
//
// Usage: node test/golden/cut-guard.mjs <build.js> <commit> [out.json] [--sha256=<hex>]
//   <build.js>        path to the StatsMath build to cut from (a FROZEN build, never the live file)
//   <commit>          the commit that build came from (7-40 hex), or a label cand-<name> for a scratch cut
//   [out.json]        default: test/golden/parity-<commit>.json next to this script
//   [--sha256=<hex>]  the expected sha256 of <build.js>; required when <commit> has no pin below
//
// Fail closed: the build's sha256 must equal the pin for <commit> (BUILD_PINS) and / or --sha256;
// a build with neither is refused. Fixture bytes are sha256-checked at load. Nothing in the output
// depends on the clock, the host or the output path: two cuts of one build are byte-equal.
//
// The grid is the one test/golden/cut.mjs cuts (cutRows() of test/_datasets.mjs); this script runs
// the same calls itself, because it reads the scratchpad between compute() and the first quantile().
// The "recipe" field of the output states every step; a test can rebuild each row from it alone.

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import {
  SEED, DATASET_NAMES, GOLDEN_NS, GOLDEN_PS, COMPUTE_FIELDS,
  dataset, ringOf, enc, ruleZ, datasetDigest, cutRows,
} from '../_datasets.mjs';

/** Builds this script may cut without --sha256: commit -> sha256 of the build bytes. */
const BUILD_PINS = Object.freeze({
  '86b5d39': '4a142c62ec58dd8dff9ae592367b0807a8df44a84b24cf31b8075c9fc351a842',
});

/** The pinned killers (test/fixtures/): Float32 little-endian, n = 4096. ks[i] is the rank ps[i] selects. */
const FIXTURES = Object.freeze([
  Object.freeze({
    name: 'pair', file: 'm3killer-pair-4096.f32', n: 4096, bytes: 16384,
    sha256: '3961b9f2a6590d3d2db0d916fc0db17bee55e4f82ca091d117344fba46c467a3',
    ps: Object.freeze([0.01, 0.99]), ks: Object.freeze([41, 4054]),
  }),
  Object.freeze({
    name: 'p50', file: 'm3killer-p50-4096.f32', n: 4096, bytes: 16384,
    sha256: '453500ab2e086db38472659e37965a3ce8dd4f68e35d44a52833288db4778ec7',
    ps: Object.freeze([0.5]), ks: Object.freeze([2048]),
  }),
]);

const RECIPE = [
  'Layout: rows[] = { dataset, n, compute, quantile, scratchSha256 }; killerRows[] = { fixture, variant, n,',
  'inputSha256, compute, computeRanks, quantile, ranks }; every number in compute / quantile is an enc() string.',
  'GRID: 63 rows, order: for name of DATASET_NAMES, for n of GOLDEN_NS (both from test/_datasets.mjs).',
  'Per row: values = dataset(name, n) (a plain Array of float32-exact numbers; xorshift32(13,17,5), seed 0x9E3779B9);',
  'ring = ringOf(values) from test/_datasets.mjs (a plain object: getters count = capacity = values.length;',
  'copyTo(dst, off = 0) stores dst[off + i] = values[i] for i = 0 .. values.length - 1 ascending and returns values.length);',
  'sm = new StatsMath(n) (capacity n, a fresh instance per row); out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 }.',
  'Call 1: sm.compute(ring, out); compute[f] = enc(out[f]) for f of avg, min, max, p01, p99.',
  'scratchSha256 = lowercase hex sha256 of new Uint8Array(sm.scratchpad.buffer, sm.scratchpad.byteOffset, sm.scratchpad.byteLength),',
  'read right after compute() returns and before any other call on sm: the WHOLE Float32Array(n) scratchpad,',
  'indices 0 .. n - 1, 4n bytes, each element IEEE-754 binary32 little-endian, including the slots at and above the',
  'NaN-compacted count (nanmix rows), which hold what compute() left there; every NaN in it is the bytes 00 00 c0 7f.',
  'Calls 2 .. 12, on the SAME sm and ring: q = { quantile: 0 }; for p of GOLDEN_PS in order: sm.quantile(ring, p, q);',
  'quantile[String(p)] = enc(q.quantile). enc(v) = "-0" when Object.is(v, -0), else String(v); decode with Number(s).',
  'KILLER: 4 rows, order pair/pinned, pair/twin, p50/pinned, p50/twin; values only (no scratchpad digest).',
  'Fixture = test/fixtures/<fixtures[i].file>, 16384 bytes, sha256 = fixtures[i].sha256.',
  'pinned: values[i] = DataView.getFloat32(4 * i, true) for i = 0 .. 4095 (a plain Array);',
  'twin: values[i] = Math.fround(pinned[i] + 0.5) (exact: twin[i] - pinned[i] === 0.5 for every i).',
  'inputSha256 = sha256 of the 16384 bytes of Float32Array.from(values), little-endian (pinned: the fixture sha256).',
  'ring = ringOf(values); sm = new StatsMath(4096) (a fresh instance per row); out as above.',
  'Call 1: sm.compute(ring, out); compute[f] = enc(out[f]). Then q = { quantile: 0 } and, for p of fixtures[i].ps in',
  'order (pair: 0.01, 0.99; p50: 0.5), on the SAME sm and ring: sm.quantile(ring, p, q); quantile[String(p)] = enc(q.quantile).',
  'p -> k: k = Math.round((count - 1) * p) with count = 4096 (the build\'s _calcQuantile): 0.01 -> 41, 0.99 -> 4054,',
  '0.5 -> 2048; compute() itself selects k = 41 and then k = 4054 on one scratchpad (computeRanks).',
  'ranks[String(p)] and computeRanks = the k of each _quickSelect(scratchpad, 0, 4095, k) call, observed at cut time on',
  'a second instance whose _quickSelect is wrapped; the recorded values come from the unwrapped instance and equal',
  'the wrapped ones. At cut time min, max, p01, p99 and every quantile are also checked against a sorted',
  'Float32Array copy of values (rule Z: Object.is, or both zeros).',
].join(' ');

function fail(msg) {
  console.error('cut-guard: ' + msg);
  process.exit(2);
}

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');
const bytesOf = (f32) => new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);

// ---- arguments -------------------------------------------------------------------------------
const positional = [];
let shaArg = null;
for (const a of process.argv.slice(2)) {
  if (a.startsWith('--sha256=')) shaArg = a.slice(9);
  else if (a.startsWith('--')) fail('unknown option ' + a);
  else positional.push(a);
}
const [buildArg, commit, outArg] = positional;
if (!buildArg || !commit || positional.length > 3 || !/^([0-9a-f]{7,40}|cand-[A-Za-z0-9_]{1,40})$/.test(commit)) {
  console.error('usage: node test/golden/cut-guard.mjs <build.js> <commit-sha | cand-name> [out.json] [--sha256=<hex>]');
  process.exit(2);
}
if (shaArg !== null && !/^[0-9a-f]{64}$/.test(shaArg)) fail('--sha256 must be 64 lowercase hex digits');
if (commit.startsWith('cand-') && !outArg) fail('a cand-<name> cut needs an explicit [out.json] (it never lands in test/golden by default)');
if (new Uint8Array(new Float32Array([1]).buffer)[3] !== 0x3f) fail('this host is not little-endian: refusing to cut');

const buildPath = resolve(buildArg);
const sha256 = sha256Hex(readFileSync(buildPath));
const pin = Object.hasOwn(BUILD_PINS, commit) ? BUILD_PINS[commit] : null;
if (pin === null && shaArg === null) fail('no sha256 pinned for ' + commit + ' and none passed (--sha256=<hex>): refusing');
if (pin !== null && sha256 !== pin) fail(buildArg + ' is sha256 ' + sha256 + ', the pin for ' + commit + ' is ' + pin);
if (shaArg !== null && sha256 !== shaArg) fail(buildArg + ' is sha256 ' + sha256 + ', --sha256 says ' + shaArg);

const { StatsMath } = await import(pathToFileURL(buildPath).href);
if (typeof StatsMath !== 'function') fail(buildPath + ' does not export StatsMath');
if (typeof StatsMath.prototype._quickSelect !== 'function') fail('StatsMath.prototype._quickSelect is missing');

// ---- grid rows -------------------------------------------------------------------------------
const NAN_BITS = 0x7FC00000;

function scratchDigest(sm, n) {
  const pad = sm.scratchpad;
  if (!(pad instanceof Float32Array) || pad.length !== n) fail('scratchpad is not a Float32Array(' + n + ')');
  const bits = new Uint32Array(pad.buffer, pad.byteOffset, pad.length);
  for (let i = 0; i < n; i++) {
    if (pad[i] !== pad[i] && bits[i] !== NAN_BITS) fail('non-canonical NaN bits 0x' + bits[i].toString(16) + ' in the scratchpad');
  }
  return sha256Hex(bytesOf(pad));
}

const rows = [];
for (const name of DATASET_NAMES) {
  for (const n of GOLDEN_NS) {
    const ring = ringOf(dataset(name, n));
    const sm = new StatsMath(n);
    const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
    sm.compute(ring, out);
    const compute = {};
    for (const f of COMPUTE_FIELDS) compute[f] = enc(out[f]);
    const scratchSha256 = scratchDigest(sm, n);
    const quantile = {};
    const q = { quantile: 0 };
    for (const p of GOLDEN_PS) {
      sm.quantile(ring, p, q);
      quantile[String(p)] = enc(q.quantile);
    }
    rows.push({ dataset: name, n, compute, quantile, scratchSha256 });
  }
}

// The grid must be the one cut.mjs / parity.test.mjs use: same rows, same values.
const ref = cutRows(StatsMath);
if (ref.length !== rows.length) fail('grid drift: ' + rows.length + ' rows here, cutRows() has ' + ref.length);
for (let i = 0; i < rows.length; i++) {
  const a = rows[i];
  const b = ref[i];
  if (a.dataset !== b.dataset || a.n !== b.n) fail('grid drift at row ' + i);
  for (const f of COMPUTE_FIELDS) if (a.compute[f] !== b.compute[f]) fail('cutRows() differs: ' + a.dataset + ' n=' + a.n + ' ' + f);
  for (const p of GOLDEN_PS) if (a.quantile[String(p)] !== b.quantile[String(p)]) fail('cutRows() differs: ' + a.dataset + ' n=' + a.n + ' quantile(' + p + ')');
}

// ---- killer rows -----------------------------------------------------------------------------
function loadFixture(fx) {
  const buf = readFileSync(new URL('../fixtures/' + fx.file, import.meta.url));
  if (buf.length !== fx.bytes) fail(fx.file + ' is ' + buf.length + ' bytes, expected ' + fx.bytes);
  const got = sha256Hex(buf);
  if (got !== fx.sha256) fail(fx.file + ' is sha256 ' + got + ', expected ' + fx.sha256);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const values = new Array(fx.n);
  for (let i = 0; i < fx.n; i++) values[i] = dv.getFloat32(4 * i, true);
  return values;
}

/** Run compute() then quantile(p) for each p on a fresh instance; `spy` (optional) receives every select rank. */
function runKiller(values, ps, spy) {
  const n = values.length;
  const ring = ringOf(values);
  const sm = new StatsMath(n);
  if (spy) {
    const real = StatsMath.prototype._quickSelect;
    sm._quickSelect = function (arr, left, right, k) {
      if (arr !== this.scratchpad || left !== 0 || right !== n - 1) fail('unexpected select range ' + left + '..' + right);
      spy.push(k);
      return real.call(this, arr, left, right, k);
    };
  }
  const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
  sm.compute(ring, out);
  const compute = {};
  for (const f of COMPUTE_FIELDS) compute[f] = enc(out[f]);
  const quantile = {};
  const q = { quantile: 0 };
  for (const p of ps) {
    sm.quantile(ring, p, q);
    quantile[String(p)] = enc(q.quantile);
  }
  return { compute, quantile, out };
}

const killerRows = [];
for (const fx of FIXTURES) {
  const pinned = loadFixture(fx);
  const twin = pinned.map((v) => Math.fround(v + 0.5));
  for (let i = 0; i < fx.n; i++) {
    if (!(twin[i] - pinned[i] === 0.5)) fail(fx.file + ': the +0.5 twin is not exact at index ' + i + ' (' + pinned[i] + ')');
  }
  for (const [variant, values] of [['pinned', pinned], ['twin', twin]]) {
    const inputSha256 = sha256Hex(bytesOf(Float32Array.from(values)));
    if (variant === 'pinned' && inputSha256 !== fx.sha256) fail(fx.file + ': decoded values do not round-trip to the fixture bytes');
    const plain = runKiller(values, fx.ps, null);
    const spied = [];
    const wrapped = runKiller(values, fx.ps, spied);
    const label = fx.name + '/' + variant;
    for (const f of COMPUTE_FIELDS) if (plain.compute[f] !== wrapped.compute[f]) fail(label + ': wrapped instance differs on ' + f);
    for (const p of fx.ps) if (plain.quantile[String(p)] !== wrapped.quantile[String(p)]) fail(label + ': wrapped instance differs on quantile(' + p + ')');
    // compute() selects p01 then p99; each quantile(p) selects once.
    const n = fx.n;
    const wantRanks = [Math.round((n - 1) * 0.01), Math.round((n - 1) * 0.99)];
    for (const p of fx.ps) wantRanks.push(Math.round((n - 1) * p));
    if (spied.length !== wantRanks.length) fail(label + ': ' + spied.length + ' selects observed, expected ' + wantRanks.length);
    for (let i = 0; i < wantRanks.length; i++) if (spied[i] !== wantRanks[i]) fail(label + ': select ' + i + ' ran at k = ' + spied[i] + ', expected ' + wantRanks[i]);
    const ranks = {};
    for (let i = 0; i < fx.ps.length; i++) {
      if (spied[2 + i] !== fx.ks[i]) fail(label + ': quantile(' + fx.ps[i] + ') selected k = ' + spied[2 + i] + ', the fixture pins ' + fx.ks[i]);
      ranks[String(fx.ps[i])] = spied[2 + i];
    }
    // Oracle: a sorted copy (true definition, independent of the select under cut).
    const sorted = Float32Array.from(values).sort();
    const o = plain.out;
    if (!ruleZ(o.min, sorted[0]) || !ruleZ(o.max, sorted[n - 1])) fail(label + ': min / max differ from the sorted copy');
    if (!ruleZ(o.p01, sorted[spied[0]]) || !ruleZ(o.p99, sorted[spied[1]])) fail(label + ': p01 / p99 differ from the sorted copy');
    for (let i = 0; i < fx.ps.length; i++) {
      if (!ruleZ(Number(plain.quantile[String(fx.ps[i])]), sorted[fx.ks[i]])) fail(label + ': quantile(' + fx.ps[i] + ') differs from the sorted copy');
    }
    killerRows.push({
      fixture: fx.name, variant, n, inputSha256,
      compute: plain.compute, computeRanks: [spied[0], spied[1]],
      quantile: plain.quantile, ranks,
    });
  }
}

// The recipe names these counts: keep it true.
if (rows.length !== 63 || killerRows.length !== 4) fail('row counts ' + rows.length + ' / ' + killerRows.length + ' no longer match the recipe (63 / 4)');

// ---- output ----------------------------------------------------------------------------------
const doc = {
  format: 'lite-stats-math-guard-golden/1',
  source: { commit, sha256, file: buildArg },
  prng: { kind: 'xorshift32(13,17,5)', seed: '0x' + SEED.toString(16).toUpperCase() },
  datasets: DATASET_NAMES,
  ns: GOLDEN_NS,
  ps: GOLDEN_PS,
  computeFields: COMPUTE_FIELDS,
  datasetDigest: datasetDigest(DATASET_NAMES, GOLDEN_NS),
  encoding: 'String(v); -0 as "-0"',
  scratchpad: {
    digest: 'sha256, lowercase hex',
    bytes: 'the whole Float32Array(n) scratchpad: indices 0 .. n - 1, 4n bytes, little-endian binary32',
    when: 'right after compute() returns, before the first quantile() call',
  },
  fixtures: FIXTURES.map((fx) => ({
    name: fx.name, file: 'test/fixtures/' + fx.file, n: fx.n, bytes: fx.bytes, sha256: fx.sha256, ps: fx.ps, ks: fx.ks,
  })),
  twin: 'Math.fround(v + 0.5) per element',
  recipe: RECIPE,
  rowCount: rows.length,
  rows,
  killerRowCount: killerRows.length,
  killerRows,
};

const here = fileURLToPath(new URL('.', import.meta.url));
const outPath = outArg ? resolve(outArg) : resolve(here, 'parity-' + commit + '.json');
writeFileSync(outPath, JSON.stringify(doc, null, 1) + '\n');
console.log('cut-guard: ' + rows.length + ' grid rows + ' + killerRows.length + ' killer rows from ' + buildArg +
  ' (sha256 ' + sha256 + ') -> ' + outPath);
