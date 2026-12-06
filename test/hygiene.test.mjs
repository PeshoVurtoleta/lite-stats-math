// Hygiene gates: ASCII-only source, bytes/op (zero-GC), retention after destroy().
// Loader: LITE_STATS_MATH_IMPL (path) selects the build under test, else ../StatsMath.js.
// Run with --expose-gc (npm test does). Never set the env var in package.json.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { getHeapSpaceStatistics } from 'node:v8';

const IMPL_URL = process.env.LITE_STATS_MATH_IMPL
    ? pathToFileURL(resolve(process.env.LITE_STATS_MATH_IMPL))
    : new URL('../StatsMath.js', import.meta.url);
const { StatsMath } = await import(IMPL_URL.href);

// ---------- ASCII gate ----------
// Allowed non-ASCII: U+00D7 and U+00B5 only. Returns 1-based line numbers of offending lines.
function badLines(text) {
    const out = [];
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const L = lines[i];
        for (let j = 0; j < L.length; j++) {
            const c = L.charCodeAt(j);
            if (c > 127 && c !== 0xD7 && c !== 0xB5) { out.push(i + 1); break; }
        }
    }
    return out;
}

describe('hygiene -- ASCII-only source', () => {
    it('gate control: a line with U+2014 is reported, U+00D7 / U+00B5 are not', () => {
        const t = 'ok\nbad ' + String.fromCharCode(0x2014) + ' dash\nfine ' + String.fromCharCode(0xD7, 0x20, 0xB5) + '\n';
        assert.deepStrictEqual(badLines(t), [2]);
    });

    it('build file under test has no non-ASCII line', () => {
        const file = fileURLToPath(IMPL_URL);
        // When run as the A6 revert check the report lists the offending lines.
        const bad = badLines(readFileSync(file, 'utf8'));
        assert.deepStrictEqual(bad, [], 'non-ASCII lines in ' + file + ': ' + bad.join(', '));
    });

    it('test/*.js and test/*.mjs have no non-ASCII line', () => {
        const dir = fileURLToPath(new URL('./', import.meta.url));
        const bad = [];
        for (const f of readdirSync(dir)) {
            if (!/\.(js|mjs)$/.test(f)) continue;
            const lines = badLines(readFileSync(dir + f, 'utf8'));
            if (lines.length) bad.push(f + ':' + lines.join(','));
        }
        assert.deepStrictEqual(bad, []);
    });
});

// ---------- shared fixtures ----------
// xorshift32, seeded; frametime-like values (~16.6 ms +- jitter), Math.fround.
function frametime(n) {
    let s = 0x9E3779B9 | 0;
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
        a[i] = Math.fround(16.6 + ((s >>> 0) / 4294967296 - 0.5) * 4);
    }
    return a;
}

class Ring {
    constructor(src) { this._v = src; }
    copyTo(dst, off = 0) { dst.set(this._v, off); return this._v.length; } // dst.set: no per-element boxing
    get count() { return this._v.length; }
    get capacity() { return this._v.length; }
}

const N = 4096;
const WARM = 2e3;
const OPS = 2e4;
const WINDOWS = 12;

function newSpaceUsed() {
    const s = getHeapSpaceStatistics();
    for (let i = 0; i < s.length; i++) if (s[i].space_name === 'new_space') return s[i].space_used_size;
    return NaN;
}

// Steady B/op of fn(): new_space used-size delta per window after gc(); windows where a scavenge
// ran (negative delta) are dropped; steady = min over windows 1..WINDOWS-1 (window 0 is warm-up).
// An empty-loop baseline measured the same way is subtracted (zero-box-law lane, see probe4.mjs).
function steady(fn) {
    for (let i = 0; i < WARM; i++) fn();
    let best = Infinity;
    for (let w = 0; w < WINDOWS; w++) {
        globalThis.gc();
        const a = newSpaceUsed();
        for (let i = 0; i < OPS; i++) fn();
        const bop = (newSpaceUsed() - a) / OPS;
        if (w > 0 && bop >= 0 && bop < best) best = bop;
    }
    return best;
}
function bytesPerOp(fn) {
    const base = steady(() => {});
    const raw = steady(fn);
    assert.ok(Number.isFinite(base) && Number.isFinite(raw), 'every window hit a scavenge; lane is blind');
    return raw - base;
}

describe('hygiene -- bytes/op (A5)', () => {
    it('lane preconditions: gc exposed, new_space readable', () => {
        assert.ok(typeof globalThis.gc === 'function', 'run with --expose-gc');
        assert.ok(Number.isFinite(newSpaceUsed()));
    });

    it('control: an allocating op ({v} per op) is measured at >= 16 B/op (lane can fail)', () => {
        const sink = [];
        let k = 0;
        const b = bytesPerOp(() => { sink[k = (k + 1) & 7] = { v: k }; });
        assert.ok(b >= 16, 'control measured ' + b + ' B/op; the lane cannot detect allocation');
    });

    it('compute() on a 4096-sample frametime window allocates < 1.0 B/op', () => {
        const stats = new StatsMath(N);
        const ring = new Ring(frametime(N));
        const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
        const b = bytesPerOp(() => { stats.compute(ring, out); });
        assert.ok(b < 1.0, 'compute() allocated ' + b + ' B/op');
    });

    it('quantile() with the default key on a 4096-sample window allocates < 1.0 B/op', () => {
        const stats = new StatsMath(N);
        const ring = new Ring(frametime(N));
        const out = { quantile: 0, q: 0, r: 0 };
        // Teeth: make the generic keyed-store IC see >= 2 custom keys on this instance first, so a
        // build without the default-key named-store fast path boxes here (16 B/op) instead of hiding.
        for (let i = 0; i < 300; i++) { stats.quantile(ring, 0.5, out, 'q'); stats.quantile(ring, 0.25, out, 'r'); }
        const b = bytesPerOp(() => { stats.quantile(ring, 0.5, out); });
        assert.ok(b < 1.0, 'quantile() allocated ' + b + ' B/op');
    });
});

// ---------- retention ----------
async function liveAfterCycles(hold) {
    const refs = [];
    const keep = [];
    (function cycle() {
        for (let i = 0; i < 100; i++) {
            const stats = new StatsMath(256);
            const ring = new Ring(frametime(256));
            const out = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };
            for (let k = 0; k < 3; k++) stats.compute(ring, out);
            refs.push(new WeakRef(stats.scratchpad));
            if (hold) keep.push(stats.scratchpad);
            stats.destroy();
        }
    })();
    await new Promise((r) => setImmediate(r));
    globalThis.gc();
    await new Promise((r) => setImmediate(r));
    globalThis.gc();
    let live = 0;
    for (const w of refs) if (w.deref() !== undefined) live++;
    return { live, keep };
}

describe('hygiene -- retention after destroy() (A5)', () => {
    it('control: held scratchpads stay live (lane can fail)', async () => {
        const r = await liveAfterCycles(true);
        assert.equal(r.live, 100);
        assert.equal(r.keep.length, 100);
    });

    it('100 create / compute x3 / destroy cycles leave 0 live scratchpads', async () => {
        const r = await liveAfterCycles(false);
        assert.equal(r.live, 0);
    });
});
