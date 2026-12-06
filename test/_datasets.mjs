// test/_datasets.mjs -- deterministic datasets shared by the quickselect, parity and golden-cut code.
//
// PRNG: xorshift32 (13, 17, 5), integer-only state, seed 0x9E3779B9. Every dataset call restarts
// the generator from SEED, so a dataset is a pure function of (name, n) and dataset(name, n) is a
// prefix of dataset(name, m) for m > n. Every value is a float32 (Math.fround), so a Float32Array
// scratchpad holds it exactly and the golden file round-trips bit-for-bit.
//
// Changing anything here changes the golden vectors: parity.test.mjs pins datasetDigest() against
// the digest recorded in test/golden/parity-e043467.json and fails closed on drift.

import { createHash } from 'node:crypto';

export const SEED = 0x9E3779B9;

export const DATASET_NAMES = Object.freeze([
  'uniform', 'sorted', 'reverse', 'constant', 'levels16',
  'frametime', 'nanmix', 'infmix', 'zeromix',
]);

/** The six NaN-free, Inf-free, zero-free shapes the read-count and oracle rows use. */
export const BASE_NAMES = Object.freeze([
  'uniform', 'sorted', 'reverse', 'constant', 'levels16', 'frametime',
]);

/** xorshift32 generator; returns uint32 values. */
export function makeRng(seed = SEED) {
  let x = seed >>> 0;
  if (x === 0) throw new RangeError('xorshift32 seed must be non-zero');
  return function next() {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x;
  };
}

const INV_2_32 = 1 / 4294967296;
const fr = Math.fround;

/**
 * Build dataset `name` of length `n` as a plain Array of float32-exact numbers.
 * @param {string} name one of DATASET_NAMES
 * @param {number} n integer >= 0
 */
export function dataset(name, n) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('n must be a non-negative integer (got ' + n + ')');
  const next = makeRng(SEED);
  const a = new Array(n);
  switch (name) {
    case 'uniform':
      for (let i = 0; i < n; i++) a[i] = fr(next() * INV_2_32 * 100);
      break;
    case 'sorted':
      for (let i = 0; i < n; i++) a[i] = fr(i);
      break;
    case 'reverse':
      for (let i = 0; i < n; i++) a[i] = fr(n - i);
      break;
    case 'constant':
      for (let i = 0; i < n; i++) a[i] = fr(16.67);
      break;
    case 'levels16':
      for (let i = 0; i < n; i++) a[i] = fr(next() >>> 28);
      break;
    case 'frametime':
      for (let i = 0; i < n; i++) {
        const u = next() * INV_2_32;
        a[i] = fr(Math.round((16.67 + (u - 0.5)) * 100) / 100);
      }
      break;
    case 'nanmix':
      // ~1/8 NaN, rest uniform [0, 100)
      for (let i = 0; i < n; i++) {
        const x = next();
        a[i] = (x & 7) === 0 ? NaN : fr(x * INV_2_32 * 100);
      }
      break;
    case 'infmix':
      // ~1/16 +Infinity, ~1/16 -Infinity, rest uniform [0, 100)
      for (let i = 0; i < n; i++) {
        const x = next();
        const lo = x & 15;
        a[i] = lo === 0 ? Infinity : (lo === 1 ? -Infinity : fr(x * INV_2_32 * 100));
      }
      break;
    case 'zeromix':
      // 3/8 -0, 3/8 +0, 1/8 in (0, 10), 1/8 in (-10, 0]: the middle quantiles land on a zero
      for (let i = 0; i < n; i++) {
        const x = next();
        const b = x >>> 29;
        const mag = fr((x & 0xFFFFF) * (10 / 1048576));
        a[i] = b < 3 ? -0 : (b < 6 ? 0 : (b === 6 ? mag : -mag));
      }
      break;
    default:
      throw new RangeError('unknown dataset "' + name + '"');
  }
  return a;
}

/** Minimal RingBuffer double: the exact copyTo(dst, off) contract StatsMath relies on. */
export function ringOf(values) {
  return {
    get count() { return values.length; },
    get capacity() { return values.length; },
    copyTo(dst, off = 0) {
      for (let i = 0; i < values.length; i++) dst[off + i] = values[i];
      return values.length;
    },
  };
}

/** String encoding used by the golden file: String(v), with -0 as "-0". */
export function enc(v) {
  return Object.is(v, -0) ? '-0' : String(v);
}

/** Inverse of enc(); Number('-0') is -0, Number('NaN') is NaN, Number('-Infinity') is -Infinity. */
export function dec(s) {
  if (typeof s !== 'string') throw new TypeError('golden value must be a string (got ' + typeof s + ')');
  return Number(s);
}

/** Rule Z (maintainer ruling A-1): equal, or both zeros of any sign. */
export function ruleZ(a, b) {
  return Object.is(a, b) || (a === 0 && b === 0);
}

/** sha256 over the float32 bytes of every (name, n) dataset in order: pins the golden inputs. */
export function datasetDigest(names, ns) {
  const h = createHash('sha256');
  for (const name of names) {
    for (const n of ns) {
      const f = Float32Array.from(dataset(name, n));
      h.update(name + ':' + n + ':');
      h.update(new Uint8Array(f.buffer));
    }
  }
  return h.digest('hex');
}

/** Golden grid (plan TASK 5). */
export const GOLDEN_NS = Object.freeze([1, 2, 8, 9, 100, 1024, 4096]);
export const GOLDEN_PS = Object.freeze([-1, 0, 0.01, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99, 1, 2]);
export const COMPUTE_FIELDS = Object.freeze(['avg', 'min', 'max', 'p01', 'p99']);

/** Run the golden grid against a StatsMath class; returns rows with enc()-encoded values. */
export function cutRows(StatsMath) {
  const rows = [];
  for (const name of DATASET_NAMES) {
    for (const n of GOLDEN_NS) {
      const ring = ringOf(dataset(name, n));
      const sm = new StatsMath(n);
      const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
      sm.compute(ring, out);
      const compute = {};
      for (const f of COMPUTE_FIELDS) compute[f] = enc(out[f]);
      const quantile = {};
      const q = { quantile: 0 };
      for (const p of GOLDEN_PS) {
        sm.quantile(ring, p, q);
        quantile[String(p)] = enc(q.quantile);
      }
      rows.push({ dataset: name, n, compute, quantile });
    }
  }
  return rows;
}
