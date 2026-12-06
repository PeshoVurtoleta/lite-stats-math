// test/qa-boundary.test.mjs -- qa boundary probes (51 tests) with the real @zakkster/lite-ring-buffer.
// Build under test: LITE_STATS_MATH_IMPL (a path, resolved against cwd) when set, else ../StatsMath.js.
// Expected values come from the maintainer rulings R10-R15 and from a sorted-copy oracle in this file.
// Measured 2026-12-06: 51/51 on the s3 head build (sha 38d0acdb); 48/51 on the frozen 721d574 build.
//
//   test                                            on 721d574
//   B1 (36 tests: n 1,2,7,8,9,10 x 6 shapes)        regression pin
//   B1b, B2, B3, B3b, B3c, B4, B4b (R12), B5, B7,
//   B7b (R13), B8, B8b                              regression pin
//   B2b (non-checking ring, count > cap, child)     must-fail on 721d574
//   B6 (destroyed + non-checking EMPTY ring)        must-fail on 721d574
//   B8c (copyTo count -1/NaN/2.5/undefined/'3')     must-fail on 721d574
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RingBuffer } from '@zakkster/lite-ring-buffer';

const IMPL_URL = process.env.LITE_STATS_MATH_IMPL
  ? pathToFileURL(resolve(process.env.LITE_STATS_MATH_IMPL))
  : new URL('../StatsMath.js', import.meta.url);
const { StatsMath } = await import(IMPL_URL.href);

const ruleZ = (a, b) => Object.is(a, b) || (a === 0 && b === 0);
const f32 = (a) => Array.from(Float32Array.from(a));
const sorted = (a) => f32(a).filter((v) => v === v).sort((x, y) => x - y);

class FakeRing {
  constructor(a) { this.d = Float32Array.from(a); }
  get count() { return this.d.length; }
  copyTo(dst, off = 0) { for (let i = 0; i < this.d.length; i++) dst[off + i] = this.d[i]; return this.d.length; }
}
function realRing(a, cap = a.length) {
  const rb = new RingBuffer(Math.max(1, cap));
  for (const v of a) rb.push(v);
  return rb;
}
let seed = 0x9E3779B9;
const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };

const SHAPES = {
  uniform: (n) => Array.from({ length: n }, () => rnd() * 100),
  sorted: (n) => Array.from({ length: n }, (_, i) => i * 0.37 + 0.1),
  reverse: (n) => Array.from({ length: n }, (_, i) => (n - i) * 0.37),
  dup: (n) => Array.from({ length: n }, (_, i) => (i % 3) * 1.5),
  zeros: (n) => Array.from({ length: n }, (_, i) => (i & 1 ? -0 : 0)),
  infmix: (n) => Array.from({ length: n }, (_, i) => (i % 4 === 0 ? Infinity : i % 4 === 1 ? -Infinity : i)),
};

// ---- 1. n = 7 / 8 / 9 / 10 (insertion sort vs quickselect edge) at p 0 / 0.5 / 1 ----
for (const n of [1, 2, 7, 8, 9, 10]) {
  for (const [name, mk] of Object.entries(SHAPES)) {
    test('B1 n=' + n + ' ' + name + ' quantile p {0,.5,1,1e-300,MIN_VALUE,-0,Inf,-Inf} + compute vs sorted oracle', () => {
      const src = mk(n);
      const want = sorted(src);
      for (const ring of [new FakeRing(src), realRing(src)]) {
        const sm = new StatsMath(n);
        const q = { quantile: 0 };
        const P = [[0, 0], [0.5, 0.5], [1, 1], [1e-300, 0], [Number.MIN_VALUE, 0], [-0, 0], [Infinity, 1], [-Infinity, 0],
          [1 - 1e-16, 1], [0.01, 0.01], [0.99, 0.99]];
        for (const [p, eff] of P) {
          sm.quantile(ring, p, q);
          const w = want[Math.round((n - 1) * eff)];
          assert.ok(ruleZ(q.quantile, w), name + ' n=' + n + ' p=' + p + ' got ' + q.quantile + ' want ' + w);
        }
        const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
        sm.compute(ring, out);
        assert.ok(ruleZ(out.min, want[0]));
        assert.ok(ruleZ(out.max, want[n - 1]));
        assert.ok(ruleZ(out.p01, want[Math.round((n - 1) * 0.01)]));
        assert.ok(ruleZ(out.p99, want[Math.round((n - 1) * 0.99)]));
      }
    });
  }
}

test('B1b raw 9 with one NaN -> compacted count 8 takes insertion sort; raw 10 with one NaN -> 9 quickselect', () => {
  for (const raw of [9, 10]) {
    const src = SHAPES.reverse(raw); src[3] = NaN;
    const want = sorted(src);
    const sm = new StatsMath(raw);
    const q = { quantile: 0 };
    for (const p of [0, 0.5, 1]) {
      sm.quantile(new FakeRing(src), p, q);
      assert.equal(q.quantile, want[Math.round((want.length - 1) * p)]);
    }
  }
});

// ---- 2. ring count > scratchpad capacity ----
test('B2 real RingBuffer count 16 > capacity 10: compute AND quantile throw RangeError; instance stays usable', () => {
  const sm = new StatsMath(10);
  const big = realRing(SHAPES.sorted(16), 16);
  assert.equal(big.count, 16);
  const out = { avg: 1, min: 1, max: 1, p01: 1, p99: 1 };
  assert.throws(() => sm.compute(big, out), RangeError);
  assert.deepEqual(out, { avg: 1, min: 1, max: 1, p01: 1, p99: 1 }, 'out untouched after the throw');
  const q = { quantile: 7 };
  assert.throws(() => sm.quantile(big, 0.5, q), RangeError);
  assert.equal(q.quantile, 7);
  // N = capacity exactly (10) and N-1 (9) still work after the throw
  for (const n of [9, 10]) {
    const src = SHAPES.uniform(n);
    const want = sorted(src);
    sm.compute(new FakeRing(src), out);
    assert.equal(out.min, want[0]); assert.equal(out.max, want[n - 1]);
    sm.quantile(realRing(src, 16), 0.5, q);
    assert.equal(q.quantile, want[Math.round((n - 1) * 0.5)]);
  }
});

// A ring whose copyTo does NOT bounds-check (plain loop; typed-array OOB stores drop silently) and returns
// count > capacity. Run in a child with a timeout so a regression cannot hang the suite.
test('B2b non-checking ring, count 16 > capacity 10: both methods RangeError, out untouched, terminates', () => {
  const code = `import(${JSON.stringify(IMPL_URL.href)}).then(({StatsMath})=>{
    const d=Float32Array.from({length:16},(_, i)=>i+1);
    const ring={copyTo(dst,o=0){for(let i=0;i<d.length;i++)dst[o+i]=d[i];return d.length;}};
    const sm=new StatsMath(10); const out={avg:7,min:7,max:7,p01:7,p99:7}; const q={quantile:7};
    let e1='none',e2='none';
    try{sm.compute(ring,out);}catch(e){e1=e.name;}
    try{sm.quantile(ring,0.5,q);}catch(e){e2=e.name;}
    console.log(JSON.stringify({e1,e2,out,q:q.quantile}));});`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { timeout: 10000, encoding: 'utf8' });
  assert.notEqual(r.signal, 'SIGTERM', 'hang: compute/quantile did not terminate on count > capacity');
  const o = JSON.parse(r.stdout.trim());
  assert.equal(o.e1, 'RangeError');
  assert.equal(o.e2, 'RangeError');
  assert.deepEqual(o.out, { avg: 7, min: 7, max: 7, p01: 7, p99: 7 });
  assert.equal(o.q, 7);
});

// ---- 3. capacity boundaries ----
test('B3 capacity: 10.7 -> 10, 1 -> 1, 1.5 -> 1, 1.9 -> 1; rejects 0, -0, 0.5, -1, NaN, null, undefined, "8", Infinity', () => {
  assert.equal(new StatsMath(10.7).scratchpad.length, 10);
  assert.equal(new StatsMath(1).scratchpad.length, 1);
  assert.equal(new StatsMath(1.5).scratchpad.length, 1);
  assert.equal(new StatsMath(1.9).scratchpad.length, 1);
  for (const c of [0, -0, 0.5, 0.999999, -1, NaN, null, undefined, '8', Infinity, -Infinity, {}, 8n]) {
    assert.throws(() => new StatsMath(c), (e) => e instanceof RangeError || e instanceof TypeError, String(c));
  }
  // integer matrix where allocation is cheap or impossible (no 4 GiB+ allocations)
  for (const c of [2 ** 53, 2 ** 53 - 1]) assert.throws(() => new StatsMath(c), RangeError, 'cap ' + c);
});

test('B3b capacity 1: compute and quantile on a 1-sample ring; 2-sample ring throws via real ring', () => {
  const sm = new StatsMath(1);
  const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
  sm.compute(realRing([3.25], 1), out);
  assert.deepEqual(out, { avg: 3.25, min: 3.25, max: 3.25, p01: 3.25, p99: 3.25 });
  const q = { quantile: 0 };
  for (const p of [0, 0.5, 1, 1e-300]) { sm.quantile(realRing([3.25], 1), p, q); assert.equal(q.quantile, 3.25); }
  assert.throws(() => sm.compute(realRing([1, 2], 2), out), RangeError);
});

test('B3c capacity 10.7: an 11-sample real ring throws RangeError (floor, not ceil)', () => {
  const sm = new StatsMath(10.7);
  assert.throws(() => sm.compute(realRing(SHAPES.sorted(11), 16), { avg: 0, min: 0, max: 0, p01: 0, p99: 0 }), RangeError);
  const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
  sm.compute(realRing(SHAPES.sorted(10), 16), out);
  assert.equal(out.max, Math.fround(9 * 0.37 + 0.1));
});

// ---- 4. +-Infinity-only windows ----
test('B4 +-Infinity-only windows at n 1, 8, 9, 100', () => {
  for (const n of [1, 8, 9, 100]) {
    const sm = new StatsMath(n);
    const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
    const q = { quantile: 0 };
    sm.compute(new FakeRing(new Array(n).fill(Infinity)), out);
    assert.deepEqual(out, { avg: Infinity, min: Infinity, max: Infinity, p01: Infinity, p99: Infinity });
    sm.compute(new FakeRing(new Array(n).fill(-Infinity)), out);
    assert.deepEqual(out, { avg: -Infinity, min: -Infinity, max: -Infinity, p01: -Infinity, p99: -Infinity });
    if (n > 1) {
      const mix = Array.from({ length: n }, (_, i) => (i & 1 ? Infinity : -Infinity));
      sm.compute(new FakeRing(mix), out);
      assert.ok(Number.isNaN(out.avg), 'Inf + -Inf mean is NaN');
      assert.equal(out.min, -Infinity); assert.equal(out.max, Infinity);
      const want = sorted(mix);
      for (const p of [0, 0.5, 1]) {
        sm.quantile(new FakeRing(mix), p, q);
        assert.equal(q.quantile, want[Math.round((n - 1) * p)]);
      }
    }
  }
});

// R12 pin: a window mixing +Infinity and -Infinity has avg NaN (documented; no code change).
test('B4b R12 pin: mixed +Infinity/-Infinity window -> avg NaN, min -Infinity, max +Infinity', () => {
  const sm = new StatsMath(4);
  const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
  sm.compute(new FakeRing([Infinity, -Infinity, 1, 2]), out);
  assert.ok(Number.isNaN(out.avg));
  assert.equal(out.min, -Infinity);
  assert.equal(out.max, Infinity);
});

// ---- 5. count 0 vs all-NaN ----
test('B5 count 0 and all-NaN both zero every field (indistinguishable by contract); stale scratchpad does not leak', () => {
  const sm = new StatsMath(16);
  const out = { avg: 9, min: 9, max: 9, p01: 9, p99: 9 };
  sm.compute(new FakeRing([5, 6, 7]), out); // dirty the scratchpad
  sm.compute(new FakeRing([]), out);
  assert.deepEqual(out, { avg: 0, min: 0, max: 0, p01: 0, p99: 0 });
  for (const k of Object.keys(out)) assert.ok(Object.is(out[k], 0), k + ' is +0');
  sm.compute(new FakeRing([5, 6, 7]), out);
  sm.compute(new FakeRing([NaN, NaN, NaN]), out);
  assert.deepEqual(out, { avg: 0, min: 0, max: 0, p01: 0, p99: 0 });
  const q = { quantile: 9, q: 9 };
  sm.quantile(realRing([], 4), 0.5, q); assert.ok(Object.is(q.quantile, 0));
  sm.quantile(new FakeRing([NaN]), 0.5, q, 'q'); assert.ok(Object.is(q.q, 0));
});

// ---- 6. destroy() ----
test('B6 destroy twice, then calls: TypeError for every ring kind incl. non-checking EMPTY ring', () => {
  const sm = new StatsMath(8);
  sm.destroy();
  assert.doesNotThrow(() => sm.destroy(), 'second destroy');
  assert.equal(sm.scratchpad, null);
  const out = { avg: 9, min: 9, max: 9, p01: 9, p99: 9 };
  assert.throws(() => sm.compute(realRing([1, 2, 3], 4), out), TypeError, 'real ring, data');
  assert.throws(() => sm.compute(realRing([], 4), out), TypeError, 'real ring, empty');
  assert.throws(() => sm.compute(new FakeRing([1, 2]), out), TypeError, 'fake ring, data');
  // R14: non-checking empty ring (copyTo returns 0) on a destroyed instance throws (1.0.2 wrote zeros)
  assert.throws(() => sm.compute(new FakeRing([]), out), TypeError, 'fake ring, empty');
  assert.deepEqual(out, { avg: 9, min: 9, max: 9, p01: 9, p99: 9 });
  const q = { quantile: 9 };
  sm.quantile(realRing([1], 1), NaN, q);
  assert.ok(Number.isNaN(q.quantile), 'NaN p short-circuits before the scratchpad');
});

// ---- 7. custom key after compute on the same instance ----
test('B7 compute -> quantile(custom key) -> compute: results unchanged vs a fresh instance', () => {
  for (const n of [8, 9, 1024]) {
    const src = SHAPES.uniform(n);
    const ring = new FakeRing(src);
    const want = sorted(src);
    const sm = new StatsMath(n);
    const a = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
    sm.compute(ring, a);
    const snap = { ...a };
    const q = { quantile: -1 };
    for (const [key, p] of [['p50', 0.5], ['q', 0.9], [Symbol.for('s'), 0.1], ['quantile', 0.25]]) {
      sm.quantile(ring, p, q, key);
      assert.equal(q[key], want[Math.round((n - 1) * p)], String(key));
    }
    assert.deepEqual(a, snap, 'out from compute untouched by quantile');
    const b = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
    sm.compute(ring, b);
    const c = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
    new StatsMath(n).compute(ring, c);
    assert.deepEqual(b, snap); assert.deepEqual(c, snap);
  }
});

test('B7b key undefined -> default "quantile"; R13 pin: key "__proto__" is not stored as an own property', () => {
  const sm = new StatsMath(16);
  const q = { quantile: 0 };
  sm.quantile(new FakeRing([1, 2, 3]), 1, q, undefined);
  assert.equal(q.quantile, 3);
  const before = Object.getOwnPropertyNames(Object.prototype).sort().join();
  const o = {};
  sm.quantile(new FakeRing([1, 2, 3]), 1, o, '__proto__');
  assert.deepEqual(Object.keys(o), []);
  assert.equal(Object.prototype.hasOwnProperty.call(o, '__proto__'), false);
  assert.equal(Object.getPrototypeOf(o), Object.prototype);
  assert.equal(Object.getOwnPropertyNames(Object.prototype).sort().join(), before);
  assert.equal(({}).quantile, undefined);
});

// ---- 8. re-entrancy / dispose during copy (adversarial) ----
test('B8 re-entrant compute inside copyTo (before the outer write) leaves the outer result correct', () => {
  const sm = new StatsMath(16);
  const inner = new FakeRing([100, 200, 300]);
  const innerOut = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
  const src = SHAPES.uniform(12);
  const outer = { copyTo(dst, o = 0) { sm.compute(inner, innerOut); for (let i = 0; i < src.length; i++) dst[o + i] = src[i]; return src.length; } };
  const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
  sm.compute(outer, out);
  const want = sorted(src);
  assert.equal(out.min, want[0]); assert.equal(out.max, want[11]);
  assert.equal(innerOut.max, 300);
});

test('B8b destroy() called from inside copyTo: compute throws TypeError (fails closed)', () => {
  const sm = new StatsMath(16);
  const ring = { copyTo(dst) { dst[0] = 1; dst[1] = 2; sm.destroy(); return 2; } };
  assert.throws(() => sm.compute(ring, { avg: 0, min: 0, max: 0, p01: 0, p99: 0 }), TypeError);
  const sm2 = new StatsMath(16);
  const ring2 = { copyTo(dst) { dst[0] = 1; sm2.destroy(); return 1; } };
  assert.throws(() => sm2.quantile(ring2, 0.5, { quantile: 0 }), TypeError);
});

test('B8c copyTo returning -1 / NaN / 2.5 / undefined / "3": compute throws RangeError, out untouched', () => {
  for (const rc of [-1, NaN, 2.5, undefined, '3']) {
    const sm = new StatsMath(8);
    const ring = { copyTo(dst) { dst.set([1, 2, 3]); return rc; } };
    const out = { avg: 9, min: 9, max: 9, p01: 9, p99: 9 };
    assert.throws(() => sm.compute(ring, out), RangeError, String(rc));
    assert.deepEqual(out, { avg: 9, min: 9, max: 9, p01: 9, p99: 9 }, String(rc));
  }
});
