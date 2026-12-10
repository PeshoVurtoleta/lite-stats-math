// test/capacity.test.mjs -- constructor capacity cap gates (Q-MW1 (a), maintainer ruling 2026-12-10).
//
// The constructor must refuse a capacity that floors past 2^31 = 2147483648 BEFORE it allocates the
// scratchpad, with the exact message
//   LiteStatsMath: capacity must floor to an integer in [1, 2147483648] (got <input>)
// and must keep the 1.0.4 message byte for byte for every input the 1.0.4 guard already refused.
//
// Mechanism pinned (not a lane the old build also passes): globalThis.Float32Array is swapped, for the
// duration of ONE constructor call, for a stub class that records the requested length and returns a
// 1-element sentinel. "Refused before any allocation" is therefore "the stub recorded nothing". On the
// 1.0.4 build the stub IS called with 2^31 + 1, 2^32 and 2^53 (CAP3-5 fail there); that is the must-fail
// control, run by the revert driver against the frozen build.
//
// No test allocates more than a tiny array: every large capacity reaches only the stub, which never
// allocates. If the stub is bypassed (e.g. the build captured Float32Array at module load, or an engine
// other than the verified Node v26.8.2 resolves the global differently, LEDGER #57) the probe inside
// construct() throws BEFORE the large capacity is tried, so the file fails closed instead of allocating
// 8 GiB. The global is restored in a finally; every assertion runs after the restore, and every test
// asserts globalThis.Float32Array === Real.
//
// CAP0 stub live          the stub intercepts the constructor's allocation (passes on every build)
// CAP1 2^31               accepted; the stub records [2147483648]; the scratchpad is the sentinel
// CAP2 2^31 + 0.5         floors to 2^31: accepted; the stub records [2147483648]
// CAP3 2^31 + 1, + 1.5    refused with the exact new message; the stub records nothing. The + 1.5 row
//                         pins that the message prints the RAW input, not the floored one
//                         ((got 2147483649.5), never (got 2147483649))
// CAP4 2^32               refused, same
// CAP5 2^53, MAX_VALUE    refused, same
// CAP6 1.0.4 inputs       0, -1, 0.5, NaN, Infinity, -Infinity, '8', undefined, null keep the 1.0.4
//                         message byte for byte; the stub records nothing
//
// Expected messages are literal strings written from the spec / the frozen 1.0.4 source, never built from
// the build's own output. Build under test: LITE_STATS_MATH_IMPL (a path, resolved against cwd) when set,
// else ../StatsMath.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const IMPL_URL = process.env.LITE_STATS_MATH_IMPL
  ? pathToFileURL(resolve(process.env.LITE_STATS_MATH_IMPL))
  : new URL('../StatsMath.js', import.meta.url);
const { StatsMath } = await import(IMPL_URL.href);

const Real = globalThis.Float32Array;
const CAP = 2147483648; // 2^31

const NEW_MSG = (got) => 'LiteStatsMath: capacity must floor to an integer in [1, 2147483648] (got ' + got + ')';
const OLD_MSG = (got) => 'LiteStatsMath: capacity must be a finite positive number (got ' + got + ')';

/**
 * Construct StatsMath(c) with globalThis.Float32Array replaced by a recording stub.
 * Order: sentinel (a REAL 1-element array) first; install the stub; probe with StatsMath(4), which must
 * record exactly [4] and receive the sentinel, else throw before c is tried; construct c, capturing the
 * instance or the error; restore the global in finally. Returns plain data: assert on it AFTER the call.
 */
function construct(c) {
  const sentinel = new Real(1);
  const calls = [];
  let instance = null;
  let error = null;
  let probeOk = false;
  let probeCalls = null;
  globalThis.Float32Array = class StubFloat32Array {
    constructor(len) {
      calls.push(len);
      return sentinel;
    }
  };
  try {
    const probe = new StatsMath(4);
    probeCalls = calls.slice();
    probeOk = calls.length === 1 && calls[0] === 4 && probe.scratchpad === sentinel;
    if (probeOk) {
      calls.length = 0;
      try {
        instance = new StatsMath(c);
      } catch (e) {
        error = e;
      }
    }
  } finally {
    globalThis.Float32Array = Real;
  }
  if (!probeOk) {
    throw new Error('capacity.test: Float32Array stub is not live (probe recorded ' +
      JSON.stringify(probeCalls) + '); refusing to try capacity ' + String(c));
  }
  return { sentinel, calls, instance, error };
}

/** Shared refusal check: nothing allocated, a RangeError, the exact message, no instance. */
function assertRefused(r, expected, label) {
  assert.deepEqual(r.calls, [], label + ': stub recorded an allocation (must refuse before allocating)');
  assert.ok(r.error instanceof RangeError, label + ': expected a RangeError, got ' + String(r.error));
  assert.equal(r.error.message, expected, label + ': wrong message');
  assert.equal(r.instance, null, label + ': an instance was returned');
}

test('CAP0 stub live: the constructor allocation reaches the Float32Array stub', () => {
  const r = construct(7);
  assert.equal(globalThis.Float32Array, Real);
  assert.equal(r.error, null);
  assert.deepEqual(r.calls, [7]);
  assert.ok(r.instance instanceof StatsMath);
  assert.equal(r.instance.scratchpad, r.sentinel);
  assert.equal(r.instance.scratchpad.length, 1);
  assert.ok(new Float32Array(2) instanceof Real);
});

test('CAP1 capacity 2^31 is accepted and allocates exactly 2^31 (stubbed)', () => {
  const r = construct(CAP);
  assert.equal(globalThis.Float32Array, Real);
  assert.equal(r.error, null, 'CAP1: 2^31 must be accepted, threw ' + String(r.error));
  assert.deepEqual(r.calls, [2147483648]);
  assert.ok(r.instance instanceof StatsMath);
  assert.equal(r.instance.scratchpad, r.sentinel);
});

test('CAP2 capacity 2^31 + 0.5 floors to 2^31 and is accepted', () => {
  const r = construct(CAP + 0.5);
  assert.equal(globalThis.Float32Array, Real);
  assert.equal(r.error, null, 'CAP2: 2^31 + 0.5 must be accepted, threw ' + String(r.error));
  assert.deepEqual(r.calls, [2147483648]);
  assert.ok(r.instance instanceof StatsMath);
  assert.equal(r.instance.scratchpad, r.sentinel);
});

test('CAP3 capacity 2^31 + 1 is refused before any allocation', () => {
  const r = construct(2147483649);
  assert.equal(globalThis.Float32Array, Real);
  assertRefused(r, NEW_MSG('2147483649'), 'CAP3 2^31 + 1');
  const r2 = construct(2147483649.5);
  assert.equal(globalThis.Float32Array, Real);
  assertRefused(r2, NEW_MSG('2147483649.5'), 'CAP3 2^31 + 1.5');
});

test('CAP4 capacity 2^32 is refused before any allocation', () => {
  const r = construct(4294967296);
  assert.equal(globalThis.Float32Array, Real);
  assertRefused(r, NEW_MSG('4294967296'), 'CAP4 2^32');
});

test('CAP5 capacity 2^53 and Number.MAX_VALUE are refused before any allocation', () => {
  const rows = [
    [9007199254740992, '9007199254740992'],
    [Number.MAX_VALUE, '1.7976931348623157e+308'],
  ];
  for (const [c, got] of rows) {
    const r = construct(c);
    assert.equal(globalThis.Float32Array, Real);
    assertRefused(r, NEW_MSG(got), 'CAP5 ' + got);
  }
  assert.equal(globalThis.Float32Array, Real);
});

test('CAP6 the 1.0.4 refusals keep the 1.0.4 message byte for byte', () => {
  const rows = [
    [0, '0'],
    [-1, '-1'],
    [0.5, '0.5'],
    [NaN, 'NaN'],
    [Infinity, 'Infinity'],
    [-Infinity, '-Infinity'],
    ['8', '8'],
    [undefined, 'undefined'],
    [null, 'null'],
  ];
  for (const [c, got] of rows) {
    const r = construct(c);
    assert.equal(globalThis.Float32Array, Real);
    assertRefused(r, OLD_MSG(got), 'CAP6 ' + JSON.stringify(String(c)) + ' (' + typeof c + ')');
  }
  assert.equal(globalThis.Float32Array, Real);
});
