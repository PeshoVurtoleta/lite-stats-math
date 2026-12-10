// test/ring-count.test.mjs -- ring copyTo count validation (rulings R10 / R11, decisions a-e;
// assertions RC1-RC13 of .handoff/archive/1.0.3/s3/plan/SPEC-1.0.3-code.md).
//
// Covers: compute() and quantile() throw RangeError (TypeError for BigInt / destroyed instance) when
// ringBuffer.copyTo returns a count that is not an integer in [0, scratchpad.length], after the copy,
// with `out` untouched. Decisions: (a) "3" rejected, (b) -0 accepted (empty window, all +0),
// (c) 2.5 rejected, (d) Infinity rejected (1.0.2 hangs), (e) destroyed instance + ring returning 0
// now throws TypeError. A quantile() call with an invalid p returns before the ring is read (RC11).
//
// Expected values: sorted-copy oracle computed here (Float64Array sort; nearest rank idx =
// Math.round((n - 1) * p); avg = sum / n over integer-valued samples, exact in float32 and float64).
//
// Must FAIL on the frozen 721d574 build (16): RC1, RC2, RC3, RC4 x8, RC5 x2, RC6, RC7, RC12.
// Regression pins (6, pass on the frozen build): RC8, RC9, RC10, RC11, RC13 x2.
//
// Build under test: LITE_STATS_MATH_IMPL (a path, resolved against cwd) when set, else ../StatsMath.js.
// RC13 needs global.gc: run with node --expose-gc (the npm test script does).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { ringOf } from './_datasets.mjs';

const IMPL_URL = process.env.LITE_STATS_MATH_IMPL
  ? pathToFileURL(resolve(process.env.LITE_STATS_MATH_IMPL))
  : new URL('../StatsMath.js', import.meta.url);
const { StatsMath } = await import(IMPL_URL.href);

const V10 = [7, -2, 9, 0, 5, 3, 8, 1, 6, -4];
const V11 = V10.concat([10]);
const V4 = [3, 1, 4, 2];
const V5 = V4.concat([5]);

/** Ring double whose copyTo copies `values` (typed-array stores past the end are ignored) and returns `ring.ret`. */
function badRing(values, ret) {
  const ring = {
    calls: 0,
    ret,
    copyTo(dst, off = 0) {
      ring.calls++;
      for (let i = 0; i < values.length; i++) dst[off + i] = values[i];
      return ring.ret;
    },
  };
  return ring;
}

/** Ring that returns 0 without touching dst (dst may be null on a destroyed instance). */
const emptyRing = { copyTo() { return 0; } };

const mkCompOut = () => ({ avg: 7, min: 8, max: 9, p01: 10, p99: 11 });
const mkQOut = () => ({ quantile: 7, q: 8 });

function sortedOf(values) { return Float64Array.from(values).sort(); }
function rank(sorted, p) { return sorted[Math.round((sorted.length - 1) * p)]; }
function computeOracle(values) {
  const s = sortedOf(values);
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return { avg: sum / s.length, min: s[0], max: s[s.length - 1], p01: rank(s, 0.01), p99: rank(s, 0.99) };
}

/** Run compute, quantile (default key) and quantile (key 'q') with a bad ret; each must throw `expected`, out untouched. */
function assertAllThree(ret, expected) {
  const ring = badRing(V5, ret);
  const th = expected === undefined ? () => true : expected;
  const out1 = mkCompOut();
  assert.throws(() => new StatsMath(10).compute(ring, out1), th, 'compute ' + String(ret));
  assert.deepStrictEqual(out1, mkCompOut());
  const out2 = mkQOut();
  assert.throws(() => new StatsMath(10).quantile(ring, 0.5, out2), th, 'quantile default ' + String(ret));
  assert.deepStrictEqual(out2, mkQOut());
  const out3 = mkQOut();
  assert.throws(() => new StatsMath(10).quantile(ring, 0.5, out3, 'q'), th, 'quantile q ' + String(ret));
  assert.deepStrictEqual(out3, mkQOut());
}

// ---- RC1 ----
test('RC1 compute: count > capacity throws RangeError, out untouched (cap10/count11, cap4/count5)', () => {
  for (const [cap, vals] of [[10, V11], [4, V5]]) {
    const out = mkCompOut();
    assert.throws(() => new StatsMath(cap).compute(badRing(vals, vals.length), out), RangeError);
    assert.deepStrictEqual(out, mkCompOut());
  }
});

// ---- RC2 ----
test('RC2 quantile default key: count > capacity throws RangeError, out untouched', () => {
  const out = mkQOut();
  assert.throws(() => new StatsMath(10).quantile(badRing(V11, 11), 0.5, out), RangeError);
  assert.deepStrictEqual(out, mkQOut());
});

// ---- RC3 ----
test('RC3 quantile key q: count > capacity throws RangeError, out untouched', () => {
  const out = mkQOut();
  assert.throws(() => new StatsMath(10).quantile(badRing(V11, 11), 0.5, out, 'q'), RangeError);
  assert.deepStrictEqual(out, mkQOut());
});

// ---- RC4 ----
const RC4_RANGE = [['-1', -1], ['NaN', NaN], ['undefined', undefined], ['null', null], ['"3"', '3'], ['2.5', 2.5], ['true', true]];
for (const [name, ret] of RC4_RANGE) {
  test('RC4 bad ret ' + name + ' -> RangeError in compute, quantile, quantile key q; out untouched', () => {
    assertAllThree(ret, RangeError);
  });
}
test('RC4 bad ret 3n (BigInt) -> throws in compute, quantile, quantile key q; out untouched', () => {
  assertAllThree(3n, undefined);
});

// ---- RC5 ----
function infinityChild(method) {
  const code =
    'const { StatsMath } = await import(' + JSON.stringify(IMPL_URL.href) + ');\n' +
    'const ring = { copyTo() { return Infinity; } };\n' +
    'const sm = new StatsMath(10);\n' +
    'let name = "none";\n' +
    'try { ' + (method === 'compute' ? 'sm.compute(ring, {})' : 'sm.quantile(ring, 0.5, {})') + '; }\n' +
    'catch (e) { name = e.constructor.name; }\n' +
    'console.log(JSON.stringify({ name }));\n';
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], { timeout: 5000, encoding: 'utf8', env });
}
for (const method of ['compute', 'quantile']) {
  test('RC5 ret Infinity -> ' + method + ' throws RangeError instead of hanging (child process)', () => {
    const r = infinityChild(method);
    assert.equal(r.error, undefined, 'child did not finish: ' + String(r.error && r.error.code));
    assert.equal(r.signal, null);
    assert.equal(r.status, 0);
    assert.deepStrictEqual(JSON.parse(r.stdout), { name: 'RangeError' });
  });
}

// ---- RC6 ----
test('RC6 error is a RangeError whose message names the library, the count and the length', () => {
  const calls = [
    (sm) => sm.compute(badRing(V11, 11), {}),
    (sm) => sm.quantile(badRing(V11, 11), 0.5, {}),
  ];
  for (const call of calls) {
    let err = null;
    try { call(new StatsMath(10)); } catch (e) { err = e; }
    assert.ok(err instanceof RangeError, 'expected RangeError, got ' + String(err));
    assert.ok(err.message.startsWith('LiteStatsMath: '), err.message);
    assert.ok(err.message.includes('11'), err.message);
    assert.ok(err.message.includes('10'), err.message);
  }
});

// ---- RC7 ----
test('RC7 after a throw the same instance still gives correct results at count = capacity', () => {
  const sm = new StatsMath(10);
  const ring = badRing(V10, 11);
  assert.throws(() => sm.compute(ring, {}), RangeError);
  ring.ret = 10;
  const out = {};
  sm.compute(ring, out);
  assert.deepStrictEqual({ avg: out.avg, min: out.min, max: out.max, p01: out.p01, p99: out.p99 }, computeOracle(V10));

  ring.ret = 11;
  assert.throws(() => sm.quantile(ring, 0.5, {}), RangeError);
  ring.ret = 10;
  const q = {};
  sm.quantile(ring, 0.5, q);
  assert.equal(q.quantile, rank(sortedOf(V10), 0.5));
  sm.quantile(ring, 0.9, q, 'q');
  assert.equal(q.q, rank(sortedOf(V10), 0.9));
});

// ---- RC8 (pin) ----
test('RC8 pin: count = capacity (10 and 4) matches the sorted-copy oracle', () => {
  for (const vals of [V10, V4]) {
    const sm = new StatsMath(vals.length);
    const out = {};
    sm.compute(ringOf(vals), out);
    assert.deepStrictEqual({ avg: out.avg, min: out.min, max: out.max, p01: out.p01, p99: out.p99 }, computeOracle(vals));
    const s = sortedOf(vals);
    for (const p of [0, 0.25, 0.5, 1]) {
      const q = {};
      sm.quantile(ringOf(vals), p, q);
      assert.equal(q.quantile, rank(s, p), 'p=' + p);
      sm.quantile(ringOf(vals), p, q, 'q');
      assert.equal(q.q, rank(s, p), 'key q p=' + p);
    }
  }
});

// ---- RC9 / RC10 (pins) ----
function assertZeros(ret) {
  const sm = new StatsMath(10);
  const out = mkCompOut();
  sm.compute(badRing(V10, ret), out);
  for (const k of ['avg', 'min', 'max', 'p01', 'p99']) assert.ok(Object.is(out[k], 0), k + ' = ' + String(out[k]));
  const q = mkQOut();
  sm.quantile(badRing(V10, ret), 0.5, q);
  assert.ok(Object.is(q.quantile, 0), 'quantile = ' + String(q.quantile));
  sm.quantile(badRing(V10, ret), 0.5, q, 'q');
  assert.ok(Object.is(q.q, 0), 'q = ' + String(q.q));
}
test('RC9 pin: ret -0 is an empty window, every output is +0', () => { assertZeros(-0); });
test('RC10 pin: ret 0 is an empty window, every output is 0', () => { assertZeros(0); });

// ---- RC11 (pin) ----
test('RC11 pin: invalid p writes NaN and never reads the ring (spy calls 0), whatever the ring would return', () => {
  for (const p of [NaN, '0.5']) {
    for (const ret of [11, NaN]) {
      const sm = new StatsMath(10);
      const ring = badRing(V11, ret);
      const out = mkQOut();
      sm.quantile(ring, p, out);
      assert.ok(Object.is(out.quantile, NaN), 'default key p=' + String(p));
      assert.equal(out.q, 8);
      sm.quantile(ring, p, out, 'q');
      assert.ok(Object.is(out.q, NaN), 'key q p=' + String(p));
      assert.equal(ring.calls, 0);
    }
  }
});

// ---- RC12 ----
test('RC12 destroyed instance with a ring returning 0 throws TypeError in compute and quantile; out untouched', () => {
  const sm = new StatsMath(10);
  sm.destroy();
  const out1 = mkCompOut();
  assert.throws(() => sm.compute(emptyRing, out1), TypeError);
  assert.deepStrictEqual(out1, mkCompOut());
  const out2 = mkQOut();
  assert.throws(() => sm.quantile(emptyRing, 0.5, out2), TypeError);
  assert.deepStrictEqual(out2, mkQOut());
});

// ---- RC13 ----
const CYCLES = 100;
function cycle(keep) {
  const refs = [];
  for (let i = 0; i < CYCLES; i++) {
    const sm = new StatsMath(256);
    const pad = sm.scratchpad;
    refs.push(new WeakRef(pad));
    if (keep) keep.push(pad);
    try { sm.compute(badRing(V10, 257), {}); } catch (e) { /* expected on the fixed build */ }
    try { sm.quantile(badRing(V10, 257), 0.5, {}); } catch (e) { /* expected on the fixed build */ }
    sm.destroy();
  }
  return refs;
}
async function settle() {
  for (let i = 0; i < 2; i++) {
    await new Promise((r) => setImmediate(r)); // end the job: WeakRef targets are kept until then
    gc();
  }
  await new Promise((r) => setImmediate(r));
}
function liveCount(refs) {
  let n = 0;
  for (const w of refs) if (w.deref() !== undefined) n++;
  return n;
}
test('RC13 pin: a bad-count throw retains no scratchpad (0 of 100 live after gc)', async () => {
  assert.equal(typeof gc, 'function', 'run with node --expose-gc');
  const refs = cycle(null);
  await settle();
  assert.equal(liveCount(refs), 0);
});
test('RC13 control: scratchpads held by the test stay live (100 of 100)', async () => {
  assert.equal(typeof gc, 'function', 'run with node --expose-gc');
  const held = [];
  const refs = cycle(held);
  await settle();
  assert.equal(liveCount(refs), CYCLES);
  assert.equal(held.length, CYCLES);
});
