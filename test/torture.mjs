// test/torture.mjs -- run via `npm run torture`; the package script owns the flags:
//   node --expose-gc --min-semi-space-size=1 --max-semi-space-size=1 test/torture.mjs
//
// The package's torture harness: three gates per the torture-harness law, every
// one with a control that MUST trip it (a gate that cannot fail proves nothing).
//
//   Phase 1 -- RETENTION (lite-leak), FINALIZATION AUTHORITY. 4096 cycles each of
//   R1 and R2, 512 cycles of R3:
//     R1: new StatsMath(64) -> compute() on a window holding NaN and +/-Infinity ->
//         quantile() -> track the INSTANCE -> destroy().
//     R2: same cycle, but every instance is HELD in a module array; destroy()
//         must drop the scratchpad, so we track the instance's OLD scratchpad.
//     R3: new StatsMath(4096) -> compute() on the pinned median-of-three killer
//         window (the +0.5 twin, see PINNED FIXTURE) -> the instance is HELD and
//         its OLD scratchpad tracked, as in R2 -> destroy(). On a build with the
//         worst-case guard this window exhausts the select's work budget, so the
//         cold heap-select fallback runs in every cycle: a cold path that kept
//         the array it worked on (a module-level cache) would pin every pad.
//     Every target is tracked OUTSIDE any lite-signal owner (getOwner() is
//     undefined -> lite-leak arms NO auto-untrack) with a SHARED NOOP cleanup and
//     a numeric tag that close over NOTHING (the held-value contract: a cleanup or
//     tag capturing the target would defeat finalization and report clean while
//     leaking). Finalization is the ONLY release path, so tracker.size() drains
//     exactly when the target is collectable. We settle HARD (10 x gc() +
//     setTimeout(15)) and gate each residual <= RES = 16 (of 4096; of 512 for R3) with ZERO
//     findings and ZERO warnings -- NOT size() === 0, because finalization is
//     asynchronous and a straggler is honest noise, not a leak.
//     NOTE: `findings=` is always 0 here -- no lite-leak kernels are registered,
//     so audit() returns []; findings is not evidence. size() is the authority.
//
//     The VACUOUS-GATE TRAP: tracking inside an effect()/createRoot() owner and
//     asserting size() === 0 is green BY CONSTRUCTION -- lite-leak registers
//     onCleanup(untrack) under an owner, so size() falls to 0 on owner disposal
//     even when every target is pinned. That form is banned here.
//
//     RED CONTROLS (separate runs, must exit 1):
//       LITE_STATSMATH_TORTURE_LEAK=1        pins every R1 instance -> R1 ~= 4096,
//                                            and every R3 scratchpad -> R3 ~= 512.
//       LITE_STATSMATH_TORTURE_LEAK=destroy  skips destroy() in R2 and R3, so each held
//                                            instance keeps its pad -> R2 ~= 4096,
//                                            R3 ~= 512.
//
//   PINNED FIXTURE -- test/fixtures/m3killer-pair-4096.f32 (Float32 LE, n = 4096,
//     integer-valued), read through a DataView with its sha256 checked at load; a
//     missing file, a wrong hash or a wrong size is a hard FAIL (GATE fixture | FAIL,
//     exit 1), never a skip. The lanes run on its +0.5 TWIN (every value + 0.5,
//     checked exact as Float32): same order, so the same partitions, but fractional,
//     so no value is Smi-representable.
//
//   Phase 2 -- ALLOC-RETAINED (lite-gc-profiler measureOps, stabilize:'deep').
//     25 lanes = 24 grid lanes, n {64, 1024, 4096} x data {uniform, sorted, levels16,
//     constant} x {compute, quantile(0.99) with the default key}, + compute/killer/4096
//     (compute() on the killer twin; its p99 select takes the cold fallback on a
//     guarded build): retained bytes/op <= 1 and arrayBuffers growth
//     0, on the lower of 2 measureOps windows (a one-off JIT / feedback retention
//     lands in one window; a per-op retention lands in both). GC counts are NEVER
//     gated on a sync measureOps summary (the observer only fires on an event-loop
//     turn; gc-profiler README "Why ... reads zero").
//     CONTROL C1: compute + a fresh Float32Array(n) kept in a sink per call ->
//     MUST fail both rules on the same minimum window.
//
//   Phase 3 -- GC-CENSUS (GcProfiler windows, awaited before every read). The
//     same 25 lanes, each in its own window pair (warm ops/4, then 2 measured
//     windows, gc() + await before each). 1 MB semi-spaces are pinned, so one
//     transient 16 B HeapNumber per op fills new space within ~65k ops and shows
//     as scavenges: the census sees the TRANSIENT box the retained lane cannot.
//     Gate: major = max over windows = 0, minor = min over windows = 0 (window 0
//     may still run Maglev / baseline code -- printed, never floored on),
//     maxPauseMs <= 4.
//     BLIND SPOT: the 4 census lanes on constant data at n >= 1024 and the killer
//     lane run only 4096 ops per window (64 KB at 16 B/op, under one 1 MB
//     semi-space), so they cannot see a 16 B/op box -- they count GCs only. The
//     killer lane's census sees a transient allocation only once 4096 ops fill
//     the 1 MB semi-space (nominal 256 B per op); a box on the fallback path is
//     test/guard.test.mjs's gate, not this file's.
//     CONTROLS: C2 one megamorphic call site over 5 classes returning a[k] from
//     fractional Float32 data (not inlined -> every return boxes) MUST fail;
//     C2i the same site over integer data (Smi returns) MUST pass; C3 a gc()
//     inside a window MUST fail maxMajor.
//     REVERT CHECK: 1.0.1 (e043467) stores each quantile through a keyed
//     `out[key] = <double>`, one 16 B HeapNumber per quantile, so its census
//     lanes MUST go RED (LITE_STATSMATH_TORTURE_MODULE=<frozen build>).
//     REPORTED, never gated (addendum A-5): one custom-key lane,
//     quantile(rb, 0.99, out, 'q') on uniform n=1024 -- retained B/op and census
//     minors with a C2-calibrated B/op estimate.
//
// Hot body: the lane loops below take Smi / object arguments only, use a literal
// p (0.99, the default key -> out.quantile) and sink a checksum into a Float64Array slot. No closure,
// string or fractional argument is made inside a measured loop. Setup, oracle,
// datasets, controls and reporting are cold and run outside every window.
//
// Env: LITE_STATSMATH_TORTURE_MODULE  module under test (default ../StatsMath.js;
//                                     relative paths resolve against the cwd)
//      LITE_STATSMATH_TORTURE_SEED    xorshift32 seed (default 0x9E3779B9)
//      LITE_STATSMATH_TORTURE_LEAK    '1' | 'destroy' -- the RED controls above

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---- preflight: fail closed before any lane ----------------------------------
const ARGV = process.execArgv;
const PRE = [];
if (typeof globalThis.gc !== 'function') PRE.push('--expose-gc (globalThis.gc missing)');
if (!ARGV.includes('--min-semi-space-size=1') && !ARGV.includes('--min_semi_space_size=1')) {
    PRE.push('--min-semi-space-size=1');
}
if (!ARGV.includes('--max-semi-space-size=1') && !ARGV.includes('--max_semi_space_size=1')) {
    PRE.push('--max-semi-space-size=1');
}
const LEAK = process.env.LITE_STATSMATH_TORTURE_LEAK ?? '';
if (LEAK !== '' && LEAK !== '1' && LEAK !== 'destroy') {
    PRE.push('LITE_STATSMATH_TORTURE_LEAK must be unset, "1" or "destroy" (got "' + LEAK + '")');
}
const SEED_RAW = process.env.LITE_STATSMATH_TORTURE_SEED;
const SEED = SEED_RAW === undefined ? 0x9E3779B9 : Number(SEED_RAW);
if (!Number.isInteger(SEED) || !(SEED > 0) || !(SEED <= 0xFFFFFFFF)) {
    PRE.push('LITE_STATSMATH_TORTURE_SEED must be an integer in [1, 2^32-1] (got "' + SEED_RAW + '")');
}
if (PRE.length > 0) {
    console.error('TORTURE preflight FAIL -- run: node --expose-gc --min-semi-space-size=1 ' +
        '--max-semi-space-size=1 test/torture.mjs');
    for (const p of PRE) console.error('  missing/invalid: ' + p);
    console.log('GATE preflight | FAIL');
    process.exit(1);
}

const { measureOps, checkOps, checkNoGc, captureFingerprint, GcProfiler } =
    await import('@zakkster/lite-gc-profiler');
const { createLeakTracker } = await import('@zakkster/lite-leak');

const MODULE_PATH = process.env.LITE_STATSMATH_TORTURE_MODULE === undefined
    ? fileURLToPath(new URL('../StatsMath.js', import.meta.url))
    : resolvePath(process.env.LITE_STATSMATH_TORTURE_MODULE);
const MODULE_SHA = createHash('sha256').update(readFileSync(MODULE_PATH)).digest('hex');
const { StatsMath } = await import(pathToFileURL(MODULE_PATH).href);
if (typeof StatsMath !== 'function') {
    console.error('TORTURE: ' + MODULE_PATH + ' exports no StatsMath class');
    console.log('GATE module | FAIL');
    process.exit(1);
}

// ---- pinned fixture: the median-of-three killer, as its +0.5 twin (cold) ----------
const KILLER_N = 4096;
const KILLER_FILE = 'm3killer-pair-4096.f32';
const KILLER_SHA = '3961b9f2a6590d3d2db0d916fc0db17bee55e4f82ca091d117344fba46c467a3';
const KILLER_PATH = fileURLToPath(new URL('./fixtures/' + KILLER_FILE, import.meta.url));

function fixtureFail(why) {
    console.error('TORTURE: fixture ' + KILLER_PATH + ' -- ' + why);
    console.log('GATE fixture | FAIL');
    process.exit(1);
}

function loadKillerTwin() {
    let buf = null;
    try {
        buf = readFileSync(KILLER_PATH);
    } catch (e) {
        fixtureFail('cannot read it (' + (e && e.code) + ')');
    }
    const sha = createHash('sha256').update(buf).digest('hex');
    if (sha !== KILLER_SHA) fixtureFail('sha256 ' + sha + ' is not the pinned ' + KILLER_SHA);
    if (buf.length !== 4 * KILLER_N) fixtureFail('size ' + buf.length + ' B, want ' + 4 * KILLER_N);
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const twin = new Float32Array(KILLER_N);
    for (let i = 0; i < KILLER_N; i++) {
        const v = dv.getFloat32(4 * i, true);
        const t = Math.fround(v + 0.5);
        // Exact and fractional, or fail closed (NaN fails the first test).
        if (t - 0.5 !== v || t === Math.floor(t)) fixtureFail('the +0.5 twin is not exact at index ' + i + ' (value ' + v + ')');
        twin[i] = t;
    }
    return twin;
}

const KILLER_TWIN = loadKillerTwin();

const CYCLES = 4096;
const R3_CYCLES = 512;
const RES = Math.max(16, (CYCLES / 1000) | 0); // 16
const SIZES = [64, 1024, 4096];
const DATASETS = ['uniform', 'sorted', 'levels16', 'constant'];
const OPS_RET = 4096;
const WARM_RET = 512;
const OPS_GC = 131072;
const OPS_GC_SLOW = 4096; // constant data at n >= 1024: the 1.0.1 Lomuto partition is O(n^2) there
const OPS_GC_KILLER = 4096; // the killer window: O(n^2) per op on a build without the guard (1.0.3)
const OPS_BOX = 524288;   // 2^19
const NOOP = function () {};
const SINK = new Float64Array(4);
const FAILS = [];
const warns = [];

console.log('TORTURE module=' + MODULE_PATH + ' sha256=' + MODULE_SHA);
console.log('TORTURE seed=0x' + (SEED >>> 0).toString(16) + ' leak=' + (LEAK === '' ? 'off' : LEAK) +
    ' execArgv=' + ARGV.join(' '));
console.log('TORTURE fixture=' + KILLER_FILE + ' sha256=' + KILLER_SHA.slice(0, 16) + ' n=' + KILLER_N +
    ' data=+0.5 twin (exact)');

// ---- cold helpers -------------------------------------------------------------
const RNG = new Uint32Array(1);
RNG[0] = SEED;
function rngNext() {
    let x = RNG[0];
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    RNG[0] = x;
    return RNG[0];
}

// Minimal RingBuffer stand-in: StatsMath only calls copyTo(dst, offset) -> count.
class FakeRing {
    constructor(src) {
        this._src = src;
        this._n = src.length;
    }
    copyTo(dst, offset) {
        const src = this._src;
        const n = this._n;
        for (let i = 0; i < n; i++) dst[offset + i] = src[i];
        return this._n;
    }
}

function makeData(kind, n) {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        if (kind === 'uniform') a[i] = (rngNext() >>> 8) / 16777216 * 100;
        else if (kind === 'sorted') a[i] = 0.37 * i + 0.1;
        else if (kind === 'levels16') a[i] = 10 + (rngNext() & 15) * 0.37;
        else a[i] = 16.67;
    }
    return a;
}

function makeOut() {
    return { avg: 0, min: 0, max: 0, p01: 0, p99: 0, quantile: 0, q: 0 };
}

// Oracle by the TRUE definition: a full sort of a copy, nearest rank
// idx = round((n - 1) * p); avg summed in source order (the same order compute()
// uses, so the double sum is exact, not approximate).
function oracleCheck(name, s, rb, src, out) {
    const n = src.length;
    const sorted = Float32Array.from(src).sort();
    let sum = 0;
    for (let i = 0; i < n; i++) sum += src[i];
    const want = {
        avg: sum / n,
        min: sorted[0],
        max: sorted[n - 1],
        p01: sorted[Math.round((n - 1) * 0.01)],
        p99: sorted[Math.round((n - 1) * 0.99)],
        quantile: sorted[Math.round((n - 1) * 0.5)],
    };
    s.compute(rb, out);
    s.quantile(rb, 0.5, out);
    for (const k of ['avg', 'min', 'max', 'p01', 'p99', 'quantile']) {
        if (out[k] !== want[k]) {
            FAILS.push('oracle ' + name + ' ' + k + ' got=' + out[k] + ' want=' + want[k]);
            return false;
        }
    }
    return true;
}

async function settle(ms) {
    await new Promise((r) => setTimeout(r, ms));
}

// ---- hot lane bodies (Smi / object args only; checksum into SINK) ---------------
function laneCompute(s, rb, out, ops) {
    for (let i = 0; i < ops; i++) {
        s.compute(rb, out);
        SINK[0] += out.p99;
    }
}

function laneQuantile(s, rb, out, ops) {
    for (let i = 0; i < ops; i++) {
        s.quantile(rb, 0.99, out);
        SINK[1] += out.quantile;
    }
}

// REPORTED, never gated (addendum A-5): a custom key goes through the generic
// keyed store, which may box one HeapNumber per call.
function laneQuantileKey(s, rb, out, ops) {
    for (let i = 0; i < ops; i++) {
        s.quantile(rb, 0.99, out, 'q');
        SINK[3] += out.q;
    }
}

// C2 / C2i: ONE call site shared by 5 classes -> megamorphic -> select() is not
// inlined, so a fractional a[k] crosses a real call boundary and boxes.
class SelA { select(a, k) { return a[k]; } }
class SelB { select(a, k) { return a[k]; } }
class SelC { select(a, k) { return a[k]; } }
class SelD { select(a, k) { return a[k]; } }
class SelE { select(a, k) { return a[k]; } }
const SELS = [new SelA(), new SelB(), new SelC(), new SelD(), new SelE()];

function laneBox(sels, data, ops) {
    for (let i = 0; i < ops; i++) {
        SINK[2] += sels[i % 5].select(data, i & 63);
    }
}

// ---- phase 1: retention (finalization authority) ---------------------------------
const RWIN = new Float32Array(64);
for (let i = 0; i < 64; i++) RWIN[i] = 0.25 + i * 1.5;
RWIN[3] = NaN; RWIN[17] = NaN; RWIN[40] = NaN;
RWIN[9] = Infinity; RWIN[51] = -Infinity;
const RRING = new FakeRing(RWIN);
const ROUT = makeOut();
const PIN = [];
const HOLD = [];

const trackR1 = createLeakTracker({
    name: 'statsmath-torture-r1',
    onWarning: (w) => warns.push('r1 ' + w.kind + ':' + w.reason),
});
const trackR2 = createLeakTracker({
    name: 'statsmath-torture-r2',
    onWarning: (w) => warns.push('r2 ' + w.kind + ':' + w.reason),
});

// Each cycle in its OWN frame so no loop-body straggler masks a collectable target.
function cycleR1(i) {
    const s = new StatsMath(64);
    s.compute(RRING, ROUT);
    s.quantile(RRING, 0.5, ROUT);
    trackR1.track(s, NOOP, i);
    if (LEAK === '1') PIN.push(s);
    s.destroy();
}

function cycleR2(i) {
    const s = new StatsMath(64);
    s.compute(RRING, ROUT);
    s.quantile(RRING, 0.5, ROUT);
    HOLD.push(s);
    trackR2.track(s.scratchpad, NOOP, i);
    if (LEAK !== 'destroy') s.destroy();
}

// R3: the killer window. The instance is HELD (as in R2) and its OLD scratchpad is
// tracked, so the pad is collectable only if destroy() dropped it AND the select
// (its cold fallback included) kept no reference to the array it worked on.
const KRING = new FakeRing(KILLER_TWIN);
const HOLD3 = [];
const trackR3 = createLeakTracker({
    name: 'statsmath-torture-r3',
    onWarning: (w) => warns.push('r3 ' + w.kind + ':' + w.reason),
});

function cycleR3(i) {
    const s = new StatsMath(KILLER_N);
    s.compute(KRING, ROUT);
    HOLD3.push(s);
    trackR3.track(s.scratchpad, NOOP, i);
    if (LEAK === '1') PIN.push(s.scratchpad);
    if (LEAK !== 'destroy') s.destroy();
}

for (let i = 0; i < CYCLES; i++) cycleR1(i);
for (let i = 0; i < CYCLES; i++) cycleR2(i);
const r3Oracle = oracleCheck('R3 killer', new StatsMath(KILLER_N), KRING, KILLER_TWIN, makeOut());
for (let i = 0; i < R3_CYCLES; i++) cycleR3(i);

for (let k = 0; k < 10; k++) {
    globalThis.gc();
    await settle(15);
}

const r1 = trackR1.size();
const r2 = trackR2.size();
const r3 = trackR3.size();
const findings = trackR1.audit().concat(trackR2.audit(), trackR3.audit());
const held = HOLD.length;
const held3 = HOLD3.length;
const retentionOk = r1 <= RES && r2 <= RES && r3 <= RES && r3Oracle && held3 === R3_CYCLES &&
    findings.length === 0 && warns.length === 0;
console.log('GATE retention r1=' + r1 + '/' + RES + ' r2=' + r2 + '/' + RES + ' (held ' + held +
    ') r3=' + r3 + '/' + RES + ' (held ' + held3 + ', killer oracle=' + r3Oracle +
    ') findings=' + findings.length + ' warnings=' + warns.length + ' | ' + (retentionOk ? 'ok' : 'FAIL'));
if (!retentionOk) {
    if (r1 > RES) FAILS.push('R1 residual ' + r1 + ' > ' + RES + ' -- a destroyed instance outlived destroy()');
    if (r2 > RES) FAILS.push('R2 residual ' + r2 + ' > ' + RES + ' -- destroy() did not release the scratchpad');
    if (r3 > RES) FAILS.push('R3 residual ' + r3 + ' > ' + RES + ' -- a scratchpad that ran the killer window outlived destroy()');
    if (held3 !== R3_CYCLES) FAILS.push('R3 ran ' + held3 + ' cycles, want ' + R3_CYCLES);
    for (const f of findings) FAILS.push('finding ' + f.kind + ':' + f.reason);
    for (const w of warns) FAILS.push('warning ' + w);
}
PIN.length = 0;
HOLD.length = 0;
HOLD3.length = 0;

// ---- lanes ------------------------------------------------------------------------
const LANES = [];
for (const n of SIZES) {
    for (const d of DATASETS) {
        const src = makeData(d, n);
        for (const kind of ['compute', 'quantile']) {
            LANES.push({ name: kind + '/' + d + '/' + n, kind, n, d, src });
        }
    }
}

// Lane 25, after the grid so the grid lanes keep their order: compute() on the killer twin.
LANES.push({ name: 'compute/killer/' + KILLER_N, kind: 'compute', n: KILLER_N, d: 'killer', src: KILLER_TWIN });

function laneOps(lane) {
    if (lane.d === 'killer') return OPS_GC_KILLER;
    return lane.d === 'constant' && lane.n >= 1024 ? OPS_GC_SLOW : OPS_GC;
}

// Builds a fresh instance + ring + out for a lane and oracle-checks it once.
function buildLane(lane, tag) {
    const s = new StatsMath(lane.n);
    const rb = new FakeRing(lane.src);
    const out = makeOut();
    const okOracle = oracleCheck(tag + ' ' + lane.name, s, rb, lane.src, out);
    return { s, rb, out, okOracle };
}

// ---- phase 2: alloc-retained ------------------------------------------------------
// Two measureOps windows per lane; the gated window is the one with the LOWER
// bytesPerOp (null = bracket inverted counts as +Infinity; both null -> the
// inconclusive verdict fails closed). A one-off retention inside a window (a
// tier-up / feedback / IC allocation, measured at up to ~18 KB = 4.5 B/op at
// 4096 ops, moving with lane ORDER and not with the module) is paid once and is
// absent from the other window; a per-op retention is present in BOTH, so the
// minimum still sees it (C1 below is gated the same way). The 1 B/op budget is
// unchanged -- same rule as the census min-over-2-windows.
function retained(fn) {
    const w = [];
    for (let k = 0; k < 2; k++) {
        const res = measureOps(fn, { ops: OPS_RET, warmup: WARM_RET, stabilize: 'deep' });
        w.push({
            bpo: res.bytesPerOp,
            abGrowth: res.summary.arrayBuffers.growthBytes,
            ops: checkOps(res, { maxBytesPerOp: 1 }).verdict,
            ab: checkNoGc(res.summary, { maxArrayBuffersGrowth: 0 }).verdict,
        });
    }
    const v0 = w[0].bpo === null ? Infinity : w[0].bpo;
    const v1 = w[1].bpo === null ? Infinity : w[1].bpo;
    const g = v0 < v1 ? w[0] : w[1];
    return { w, g };
}

function fmtBpo(v) {
    return v === null ? 'null' : v.toFixed(3);
}

const C1SINK = [];
let worstRetained = 0;
let worstRetainedName = '';
let retainedOk = true;
const WARM_B = buildLane(LANES[0], 'warm');
retained(function () { laneCompute(WARM_B.s, WARM_B.rb, WARM_B.out, 1); }); // discarded: absorbs the first-measureOps one-off retention
for (const lane of LANES) {
    const b = buildLane(lane, 'retained');
    const s = b.s, rb = b.rb, out = b.out;
    const fn = lane.kind === 'compute'
        ? function () { laneCompute(s, rb, out, 1); }
        : function () { laneQuantile(s, rb, out, 1); };
    const r = retained(fn);
    const g = r.g;
    const ok = b.okOracle && g.ops === 'pass' && g.ab === 'pass';
    if (g.bpo !== null && g.bpo > worstRetained) { worstRetained = g.bpo; worstRetainedName = lane.name; }
    console.log('  retained ' + lane.name + ' w0=' + fmtBpo(r.w[0].bpo) + ' w1=' + fmtBpo(r.w[1].bpo) +
        ' gated bytesPerOp=' + fmtBpo(g.bpo) + ' abGrowth=' + g.abGrowth + ' ops=' + g.ops + ' ab=' + g.ab +
        ' oracle=' + b.okOracle + ' | ' + (ok ? 'ok' : 'FAIL'));
    if (!ok) {
        retainedOk = false;
        FAILS.push('retained ' + lane.name + ' ops=' + g.ops + ' ab=' + g.ab + ' bpo=' + g.bpo);
    }
}

// C1: allocating control -> MUST fail both rules (on the minimum window too).
const c1Lane = LANES[0];
const c1b = buildLane(c1Lane, 'C1');
const c1n = c1Lane.n;
const c1R = retained(function () {
    laneCompute(c1b.s, c1b.rb, c1b.out, 1);
    C1SINK.push(new Float32Array(c1n));
});
C1SINK.length = 0;
const c1g = c1R.g;
const c1Bpo = c1g.bpo;
const c1Flagged = c1g.ops === 'fail' && c1g.ab === 'fail' && c1Bpo !== null && c1Bpo >= 64;
console.log('CONTROL C1 alloc+retain w0=' + fmtBpo(c1R.w[0].bpo) + ' w1=' + fmtBpo(c1R.w[1].bpo) +
    ' gated bytesPerOp=' + fmtBpo(c1Bpo) + ' abGrowth=' + c1g.abGrowth + ' ops=' + c1g.ops + ' ab=' + c1g.ab +
    ' flagged=' + c1Flagged + ' | ' + (c1Flagged ? 'ok' : 'FAIL'));
if (!c1Flagged) FAILS.push('C1 allocating control NOT flagged -- the retained gate is blind');
console.log('GATE alloc-retained lanes=' + LANES.length + ' worst=' + worstRetained.toFixed(3) +
    ' B/op (' + (worstRetainedName || 'none') + ') budget=1 | ' + (retainedOk ? 'ok' : 'FAIL'));

// REPORTED custom-key lane (not gated): quantile(rb, 0.99, out, 'q') on uniform n=1024.
const KEY_LANE = LANES.find((l) => l.kind === 'quantile' && l.d === 'uniform' && l.n === 1024);
const keyRetB = buildLane(KEY_LANE, 'report-key');
const keyRet = retained(function () { laneQuantileKey(keyRetB.s, keyRetB.rb, keyRetB.out, 1); });
console.log('REPORT retained quantile-key(q)/uniform/1024 w0=' + fmtBpo(keyRet.w[0].bpo) +
    ' w1=' + fmtBpo(keyRet.w[1].bpo) + ' gated-equivalent bytesPerOp=' + fmtBpo(keyRet.g.bpo) +
    ' abGrowth=' + keyRet.g.abGrowth + ' oracle=' + keyRetB.okOracle + ' (not gated)');

// ---- phase 3: GC census -------------------------------------------------------------
// driver(k) runs k ops of the lane. Window pair: gc() + await before each window,
// await before every summary read (GC entries arrive asynchronously).
async function census(driver, ops) {
    driver((ops / 4) | 0);
    const win = [];
    for (let w = 0; w < 2; w++) {
        globalThis.gc();
        await settle(10);
        const prof = new GcProfiler().start();
        driver(ops);
        await settle(30);
        const sum = prof.summary();
        prof.stop();
        const rep = checkNoGc(sum, { maxMajor: 0, maxMinor: 0, maxPauseMs: 4 });
        win.push({ major: sum.gc.major, minor: sum.gc.minor, maxMs: sum.gc.maxMs, verdict: rep.verdict });
    }
    const major = Math.max(win[0].major, win[1].major);
    const minor = Math.min(win[0].minor, win[1].minor);
    // The gated window is the one with the fewest minors (ties -> the later, warmer one).
    const g = win[0].minor < win[1].minor ? win[0] : win[1];
    const ok = major === 0 && minor === 0 && g.verdict === 'pass' && g.maxMs <= 4;
    return { win, major, minor, maxMs: g.maxMs, ok };
}

function fmtCensus(c) {
    return 'w0 major=' + c.win[0].major + ' minor=' + c.win[0].minor + ' maxMs=' + c.win[0].maxMs.toFixed(2) +
        ' w1 major=' + c.win[1].major + ' minor=' + c.win[1].minor + ' maxMs=' + c.win[1].maxMs.toFixed(2) +
        ' | gated major=' + c.major + ' minor=' + c.minor;
}

let censusOk = true;
let gMajor = 0;
let gMinor = 0;
let gMaxMs = 0;
let worstCensusName = '';
for (const lane of LANES) {
    const b = buildLane(lane, 'census');
    const s = b.s, rb = b.rb, out = b.out;
    const driver = lane.kind === 'compute'
        ? function (k) { laneCompute(s, rb, out, k); }
        : function (k) { laneQuantile(s, rb, out, k); };
    const ops = laneOps(lane);
    const c = await census(driver, ops);
    const ok = b.okOracle && c.ok;
    if (c.major > gMajor || c.minor > gMinor) worstCensusName = lane.name;
    if (c.major > gMajor) gMajor = c.major;
    if (c.minor > gMinor) gMinor = c.minor;
    if (c.maxMs > gMaxMs) gMaxMs = c.maxMs;
    console.log('  census ' + lane.name + ' ops=' + ops + ' ' + fmtCensus(c) + ' oracle=' + b.okOracle +
        ' | ' + (ok ? 'ok' : 'FAIL'));
    if (!ok) {
        censusOk = false;
        FAILS.push('census ' + lane.name + ' major=' + c.major + ' minor=' + c.minor + ' maxMs=' + c.maxMs);
    }
}

// C2 / C2i box controls on n=64 data.
const FRAC = makeData('uniform', 64);
const INTS = new Float32Array(64);
for (let i = 0; i < 64; i++) INTS[i] = (rngNext() & 1023);
let fracCheck = 0;
for (let i = 0; i < 64; i++) if (FRAC[i] !== Math.floor(FRAC[i])) fracCheck++;
const c2 = await census(function (k) { laneBox(SELS, FRAC, k); }, OPS_BOX);
const c2i = await census(function (k) { laneBox(SELS, INTS, k); }, OPS_BOX);
const c2Flagged = !c2.ok && c2.minor >= 4;
const c2iClean = c2i.ok && c2i.minor === 0;
console.log('CONTROL C2 megamorphic-box fractional=' + fracCheck + '/64 ' + fmtCensus(c2) +
    ' flagged=' + c2Flagged + ' | ' + (c2Flagged ? 'ok' : 'FAIL'));
console.log('CONTROL C2i megamorphic-int ' + fmtCensus(c2i) + ' clean=' + c2iClean +
    ' | ' + (c2iClean ? 'ok' : 'FAIL'));
if (!c2Flagged) FAILS.push('C2 box control NOT flagged (minor=' + c2.minor + ') -- the census is blind to a box');
if (fracCheck < 60) FAILS.push('C2 data is not fractional (' + fracCheck + '/64) -- the box control is vacuous');
if (!c2iClean) FAILS.push('C2i integer control not clean (minor=' + c2i.minor + ') -- the census is noisy');

// REPORTED custom-key census (not gated). Transient B/op is estimated from C2's
// calibration (C2 boxes exactly one 16 B HeapNumber per op over OPS_BOX ops).
const keyCenB = buildLane(KEY_LANE, 'report-key');
const keyCen = await census(function (k) { laneQuantileKey(keyCenB.s, keyCenB.rb, keyCenB.out, k); }, OPS_GC);
const keyEst = c2.minor > 0 ? (keyCen.minor / c2.minor) * 16 * (OPS_BOX / OPS_GC) : NaN;
console.log('REPORT census quantile-key(q)/uniform/1024 ops=' + OPS_GC + ' ' + fmtCensus(keyCen) +
    ' est=' + keyEst.toFixed(1) + ' B/op (C2-calibrated) oracle=' + keyCenB.okOracle + ' (not gated)');

// C3: a forced gc() inside the window -> MUST fail maxMajor.
const c3b = buildLane(LANES[0], 'C3');
const c3 = await census(function (k) {
    laneCompute(c3b.s, c3b.rb, c3b.out, k);
    globalThis.gc();
}, 1024);
const c3Flagged = !c3.ok && c3.major >= 1;
console.log('CONTROL C3 forced-gc ' + fmtCensus(c3) + ' flagged=' + c3Flagged + ' | ' + (c3Flagged ? 'ok' : 'FAIL'));
if (!c3Flagged) FAILS.push('C3 forced-gc control NOT flagged (major=' + c3.major + ') -- maxMajor is blind');
console.log('GATE gc-census lanes=' + LANES.length + ' major=' + gMajor + ' minor=' + gMinor +
    ' maxMs=' + gMaxMs.toFixed(2) + ' worst=' + (worstCensusName || 'none') + ' | ' + (censusOk ? 'ok' : 'FAIL'));

// ---- summary --------------------------------------------------------------------------
const controlsOk = c1Flagged && c2Flagged && c2iClean && c3Flagged;
const fp = captureFingerprint();
const ok = FAILS.length === 0 && retentionOk && retainedOk && censusOk && controlsOk;
console.log('GATE controls C1=' + c1Flagged + ' C2=' + c2Flagged + ' C2i=' + c2iClean + ' C3=' + c3Flagged +
    ' | ' + (controlsOk ? 'ok' : 'FAIL'));
console.log('GATE leak=size ' + (r1 + r2 + r3) + '/' + (3 * RES) + ' findings=' + findings.length +
    ' warnings=' + warns.length +
    ' | gc major=' + gMajor + ' minor=' + gMinor + ' maxMs=' + gMaxMs.toFixed(2) +
    ' | alloc=' + Math.max(0, Math.round(worstRetained)) + ' B/op' +
    ' | ' + (ok ? 'ok' : 'FAIL'));
console.log('TORTURE seed=0x' + (SEED >>> 0).toString(16) + ' node ' + fp.node + ' v8 ' + fp.v8 + ' ' +
    fp.platform + '/' + fp.arch + ' module=' + MODULE_PATH + ' sha256=' + MODULE_SHA.slice(0, 16) +
    ' sink=' + (SINK[0] + SINK[1] + SINK[2] > 0 ? 'live' : 'dead'));
if (!ok) {
    for (const f of FAILS) console.error('  ' + f);
    process.exitCode = 1;
}
