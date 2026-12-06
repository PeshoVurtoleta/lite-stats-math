import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { StatsMath } from '../StatsMath.js';

/**
 * Minimal RingBuffer test double -- implements the exact contract StatsMath
 * relies on (`copyTo(dst, dstOffset)` writing oldest-first, returning count).
 * Avoids the `@zakkster/lite-ring-buffer` runtime dependency for unit tests.
 */
class FakeRing {
    constructor(values) {
        this._values = values;
    }
    copyTo(dst, dstOffset = 0) {
        for (let i = 0; i < this._values.length; i++) dst[dstOffset + i] = this._values[i];
        return this._values.length;
    }
    get count() { return this._values.length; }
    get capacity() { return this._values.length; }
}

describe('StatsMath -- construction & validation', () => {
    it('rejects non-finite or non-positive capacities', () => {
        assert.throws(() => new StatsMath(0), RangeError);
        assert.throws(() => new StatsMath(-1), RangeError);
        assert.throws(() => new StatsMath(NaN), RangeError);
        assert.throws(() => new StatsMath(Infinity), RangeError);
    });

    it('floors fractional capacities', () => {
        const s = new StatsMath(127.9);
        assert.strictEqual(s.scratchpad.length, 127);
    });

    it('allocates a Float32Array scratchpad of the requested size', () => {
        const s = new StatsMath(256);
        assert.ok(s.scratchpad instanceof Float32Array);
        assert.strictEqual(s.scratchpad.length, 256);
    });
});

describe('StatsMath -- compute on edge cases', () => {
    let stats, out;
    beforeEach(() => {
        stats = new StatsMath(128);
        out = { avg: -1, min: -1, max: -1, p01: -1, p99: -1 };
    });

    it('zeroes all fields on an empty window', () => {
        stats.compute(new FakeRing([]), out);
        assert.deepStrictEqual(out, { avg: 0, min: 0, max: 0, p01: 0, p99: 0 });
    });

    it('zeroes all fields on an all-NaN window', () => {
        stats.compute(new FakeRing([NaN, NaN, NaN]), out);
        assert.deepStrictEqual(out, { avg: 0, min: 0, max: 0, p01: 0, p99: 0 });
    });

    it('returns the same out reference', () => {
        const ret = stats.compute(new FakeRing([1, 2, 3]), out);
        assert.strictEqual(ret, out);
    });
});

describe('StatsMath -- compute correctness', () => {
    let stats, out;
    beforeEach(() => {
        stats = new StatsMath(1024);
        out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
    });

    it('avg / min / max for small windows', () => {
        stats.compute(new FakeRing([1, 2, 3, 4, 5]), out);
        assert.ok(Math.abs(out.avg - 3) < 5e-6);
        assert.strictEqual(out.min, 1);
        assert.strictEqual(out.max, 5);
    });

    it('filters NaN from avg / min / max', () => {
        stats.compute(new FakeRing([1, NaN, 2, NaN, 3]), out);
        assert.ok(Math.abs(out.avg - 2) < 5e-6);
        assert.strictEqual(out.min, 1);
        assert.strictEqual(out.max, 3);
    });

    it('passes +-Infinity through min / max', () => {
        stats.compute(new FakeRing([1, Infinity, -Infinity, 2]), out);
        assert.strictEqual(out.min, -Infinity);
        assert.strictEqual(out.max, Infinity);
    });

    it('p01 / p99 collapse to min / max for tiny windows', () => {
        stats.compute(new FakeRing([1, 2, 3]), out);
        assert.strictEqual(out.p01, 1); // round((3-1)*0.01) = round(0.02) = 0 -> idx 0 -> 1
        assert.strictEqual(out.p99, 3); // round((3-1)*0.99) = round(1.98) = 2 -> idx 2 -> 3
    });
});

describe('StatsMath -- quantile correctness', () => {
    let stats, out;
    beforeEach(() => {
        stats = new StatsMath(1024);
        out = {};
    });

    it('insertion-sort path (n <= 8) is correct', () => {
        const samples = [5, 3, 1, 4, 2]; // sorted: 1, 2, 3, 4, 5
        stats.quantile(new FakeRing(samples), 0.5, out, 'q50');
        assert.strictEqual(out.q50, 3);
        stats.quantile(new FakeRing(samples), 0,   out, 'q0');
        assert.strictEqual(out.q0, 1);
        stats.quantile(new FakeRing(samples), 1,   out, 'q1');
        assert.strictEqual(out.q1, 5);
    });

    it('quickselect path (n > 8) is correct on uniform data', () => {
        const samples = [];
        for (let i = 1; i <= 100; i++) samples.push(i); // 1..100
        stats.quantile(new FakeRing(samples), 0.5, out, 'p50');
        // round((100-1)*0.5) = round(49.5) = 50 -> samples sorted[50] = 51
        assert.strictEqual(out.p50, 51);
        stats.quantile(new FakeRing(samples), 0.01, out, 'p01');
        assert.strictEqual(out.p01, 2); // round(99*0.01) = round(0.99) = 1 -> sorted[1] = 2
        stats.quantile(new FakeRing(samples), 0.99, out, 'p99');
        assert.strictEqual(out.p99, 99); // round(99*0.99) = round(98.01) = 98 -> sorted[98] = 99
    });

    it('quickselect handles already-sorted input (median-of-three protects against O(n^2))', () => {
        const samples = [];
        for (let i = 1; i <= 1000; i++) samples.push(i);
        stats.quantile(new FakeRing(samples), 0.5, out, 'p50');
        assert.strictEqual(out.p50, 501); // round(999 * 0.5) = 500 -> sorted[500] = 501
    });

    it('quickselect handles reverse-sorted input', () => {
        const samples = [];
        for (let i = 1000; i >= 1; i--) samples.push(i);
        stats.quantile(new FakeRing(samples), 0.5, out, 'p50');
        assert.strictEqual(out.p50, 501);
    });

    it('clamps p < 0 to 0 and p > 1 to 1', () => {
        const samples = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
        stats.quantile(new FakeRing(samples), -1, out, 'pNeg');
        assert.strictEqual(out.pNeg, 10);
        stats.quantile(new FakeRing(samples),  2, out, 'pBig');
        assert.strictEqual(out.pBig, 100);
    });

    it('zeroes out[key] on an empty / all-NaN window', () => {
        out.q = 999;
        stats.quantile(new FakeRing([]), 0.5, out, 'q');
        assert.strictEqual(out.q, 0);
        out.q = 999;
        stats.quantile(new FakeRing([NaN, NaN]), 0.5, out, 'q');
        assert.strictEqual(out.q, 0);
    });
});

describe('StatsMath -- compute reuses out across calls', () => {
    it('does not allocate a new out object', () => {
        const stats = new StatsMath(128);
        const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
        const r1 = stats.compute(new FakeRing([1, 2, 3]), out);
        const r2 = stats.compute(new FakeRing([4, 5, 6]), out);
        assert.strictEqual(r1, r2);
        assert.strictEqual(r2, out);
        assert.ok(Math.abs(out.avg - 5) < 5e-6);
    });
});

describe('StatsMath -- destroy', () => {
    it('nulls the scratchpad', () => {
        const stats = new StatsMath(64);
        stats.destroy();
        assert.equal(stats.scratchpad, null);
    });
});

describe('StatsMath -- zero-GC hot-path smoke test', () => {
    it('1000 compute() calls do not throw', () => {
        const stats = new StatsMath(1024);
        const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
        const samples = new Array(1024).fill(0).map((_, i) => Math.sin(i * 0.01));
        for (let i = 0; i < 1000; i++) stats.compute(new FakeRing(samples), out);
        assert.strictEqual(Number.isFinite(out.avg), true);
    });

    it('measured heap delta over 1000 compute() calls is sub-MB', { skip: !globalThis.gc }, () => {
        const stats = new StatsMath(1024);
        const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
        const samples = new Array(1024).fill(0).map((_, i) => Math.sin(i * 0.01));
        const ring = new FakeRing(samples);
        for (let i = 0; i < 100; i++) stats.compute(ring, out); // warmup
        globalThis.gc();
        const before = process.memoryUsage().heapUsed;
        for (let i = 0; i < 1000; i++) stats.compute(ring, out);
        globalThis.gc();
        const after = process.memoryUsage().heapUsed;
        const deltaMB = (after - before) / (1024 * 1024);
        assert.ok(deltaMB < 1);
    });
});
