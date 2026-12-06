# @zakkster/lite-stats-math

[![npm version](https://img.shields.io/npm/v/@zakkster/lite-stats-math.svg?style=for-the-badge&color=latest)](https://www.npmjs.com/package/@zakkster/lite-stats-math)
[![sponsor](https://img.shields.io/badge/sponsor-PeshoVurtoleta-ea4aaa.svg?logo=github)](https://github.com/sponsors/PeshoVurtoleta)
[![npm bundle size](https://img.shields.io/bundlephobia/minzip/@zakkster/lite-stats-math?style=for-the-badge)](https://bundlephobia.com/result?p=@zakkster/lite-stats-math)
[![npm downloads](https://img.shields.io/npm/dm/@zakkster/lite-stats-math?style=for-the-badge&color=blue)](https://www.npmjs.com/package/@zakkster/lite-stats-math)
[![npm total downloads](https://img.shields.io/npm/dt/@zakkster/lite-stats-math?style=for-the-badge&color=blue)](https://www.npmjs.com/package/@zakkster/lite-stats-math)
![TypeScript](https://img.shields.io/badge/TypeScript-Types-informational)
![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](https://opensource.org/licenses/MIT)

**Single-pass avg / min / max / quantile aggregation over a `RingBuffer`. NaN-filtering. Caller-owned output object. Zero per-frame allocation (default quantile key).**

```js
import { RingBuffer } from '@zakkster/lite-ring-buffer';
import { StatsMath }   from '@zakkster/lite-stats-math';

const rb    = new RingBuffer(1024);
const stats = new StatsMath(rb.capacity);
const out   = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };  // hoist & reuse

function frame(dt) {
  rb.push(dt);
  stats.compute(rb, out);
  // out.avg, out.min, out.max, out.p01, out.p99 are all up to date.
  // Zero allocation per frame.
}
```

---

## Contents

- [Why](#why) | [Install](#install) | [Quick start](#quick-start)
- [How it works](#how-it-works)
- [API reference](#api-reference)
- [Edge cases & guarantees](#edge-cases--guarantees)
- [Benchmark](#benchmark)
- [Testing](#testing)
- [FAQ](#faq) | [License](#license)

---

## Why

You have a sliding window of telemetry -- frame times, audio peaks, mouse velocity -- and you want a HUD that shows mean, min, max, and tail percentiles, **every frame**, **without GC pauses**.

The naive version returns a fresh object:

```js
// One object + four boxed numbers per frame: nominally ~6 KB/sec of garbage at 60 fps (an estimate, not a measurement)
function statsOf(window) {
  const sorted = [...window].sort((a, b) => a - b);
  return {
    avg: window.reduce((a, b) => a + b, 0) / window.length,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    p01: sorted[Math.floor(sorted.length * 0.01)],
    p99: sorted[Math.floor(sorted.length * 0.99)],
  };
}
```

There are *four* allocation sources hiding in there: the spread, the sort, the reduce closure, and the result object. At 60 fps × dozens of metrics they add up.

`@zakkster/lite-stats-math` collapses all four:

- The window is read directly from a `RingBuffer` via `copyTo` into a **caller-owned scratchpad** that lives for the lifetime of the `StatsMath` instance.
- NaN values are **filtered in-place** by compaction during the same single pass that computes mean/min/max.
- The two quantiles share that compacted scratchpad -- no second copy.
- Results are written into a **caller-owned `out` object** that you allocate once and reuse forever.

The hot path: one `copyTo`, one pass that compacts + accumulates, two quantile lookups. No allocations, no closures, no return-value churn.

---

## Install

```bash
npm i @zakkster/lite-ring-buffer @zakkster/lite-stats-math
```

ESM-only. Zero dependencies (the `RingBuffer` is a peer -- `StatsMath` only relies on the `copyTo(dst, dstOffset) -> number` contract).

```js
import { StatsMath } from '@zakkster/lite-stats-math';
```

---

## Quick start

```js
import { RingBuffer } from '@zakkster/lite-ring-buffer';
import { StatsMath }   from '@zakkster/lite-stats-math';

// Allocate once, at startup.
const rb    = new RingBuffer(1024);                                  // sliding window
const stats = new StatsMath(rb.capacity);                            // scratchpad
const out   = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 };           // result object

// Per frame.
function tick(dtMs) {
  rb.push(dtMs);
  stats.compute(rb, out);
  hud.set(out.avg, out.p99);  // your renderer reads from out
}
```

### Single-quantile mode

If you only need one tail (e.g. a TP99 latency display), skip `compute` and call `quantile` directly. It still does the NaN-compaction pass -- the difference is that it skips the avg/min/max accumulation and writes only one output field.

```js
const out = { p99: 0 };
stats.quantile(rb, 0.99, out, 'p99');
```

---

## How it works

### Single-pass NaN-filtering compaction

```mermaid
flowchart LR
    subgraph IN["RingBuffer.copyTo -> scratchpad"]
        direction LR
        S0[5.0] --- S1[NaN] --- S2[3.0] --- S3[NaN] --- S4[7.0] --- S5[2.0]
    end
    subgraph PASS["Single pass: compact + accumulate"]
        direction LR
        P[("for i in 0..rawCount:<br/>if v == v:<br/>  scratchpad[count++] = v<br/>  sum += v<br/>  min = ..; max = ..")]
    end
    subgraph OUT["scratchpad after pass"]
        direction LR
        O0[5.0] --- O1[3.0] --- O2[7.0] --- O3[2.0] --- ON[stale: NaN/7.0]
    end
    IN --> PASS --> OUT
```

`v !== v` is the canonical NaN test (NaN is the only value that's not equal to itself in IEEE-754). It costs a single comparison per sample.

After the pass, `count` is the number of finite samples, and `scratchpad[0..count-1]` is contiguous valid data. Indices `count..rawCount-1` are stale and never read again that frame.

### Quantile selection

For `n <= 8` (typical for tiny startup windows): **insertion sort**. It is the simple choice for small `n`, and as a side-benefit it leaves the scratchpad sorted -- so the second quantile of the same `compute` reads the same array without re-sorting.

For `n > 8`: **quickselect with a median-of-three pivot and a Hoare partition whose scans stop on equal elements**. Sorted, reverse-sorted and duplicate-heavy windows (constant, a few discrete levels) stay linear -- these are the common telemetry shapes. The `compute` selects (`p01` then `p99`) operate on increasingly-rearranged data; that is intentional and harmless because each select only needs the value at its index `k`, not a fully sorted array. Internally `_calcQuantile` returns the selected index and the caller reads `scratchpad[idx]`, so no double crosses the call.

**Not adversary-safe.** An input built against median-of-three (a "median-of-three killer") still costs O(n^2). Telemetry does not do this by accident; if your window can be attacker-controlled, bound the work yourself. An introselect-style guard is an open ROADMAP item, not shipped.

```mermaid
flowchart TB
    %% Node Definitions
    Q{"count <= 8?"}
    IS["insertion sort<br/>O(n^2) but tiny n<br/>+ leaves array sorted"]
    QS["quickselect: median-of-three<br/>+ Hoare partition (stops on equals)<br/>linear on constant / sorted / levels<br/>O(n^2) on an m3 killer input"]
    R["scratchpad idx"]

    %% Edge Connections
    Q -- yes --> IS
    Q -- no --> QS
    IS --> R
    QS --> R
```

### Index calculation

Quantiles use the **nearest-rank method with rounding**:

```js
idx = round((n - 1) * p)
```

For `n = 100`, `p = 0.99`: `idx = round(99 * 0.99) = round(98.01) = 98` -> the sample at sorted-index 98, i.e. the 99th-percentile bucket. For `n < 100` the percentile values collapse toward the extremes, which is why a 1024-sample window is a good default for stable tails.

---

## API reference

### `new StatsMath(capacity)`

| Arg | Type | Description |
|---|---|---|
| `capacity` | `number` | Scratchpad size. Must be >= the largest `count` any RingBuffer passed to `compute()` will hold. **Typically pass `ringBuffer.capacity`.** |

Throws `RangeError` if `capacity` is not a finite positive number.

### Methods

| Method | Returns | Description |
|---|---|---|
| `compute(ringBuffer, out)` | the `out` reference | Single-pass avg / min / max + p01 / p99. Mutates `out`. |
| `quantile(ringBuffer, p, out, key?)` | the `out` reference | Single-quantile mode. Writes to `out[key]` (default `'quantile'`). Allocation-free with the default key (read `out.quantile`); see the custom-key note below. |
| `destroy()` | `void` | Drop the scratchpad reference. Subsequent calls are undefined behavior. |

### `out` shape

Pass an object with all five fields pre-allocated for `compute`:

```ts
{ avg: number, min: number, max: number, p01: number, p99: number }
```

For `quantile`, pass any object -- the implementation only writes `out[key]`.

**Custom `quantile` key.** A custom key costs 0 B/op while it is the only custom key used in the process. Once two or more distinct custom keys have been used (by any `StatsMath` instance), each custom-key call allocates one 16 B HeapNumber (a megamorphic keyed store boxes the double). For zero allocation use the default key and read `out.quantile`.

**Zero sign.** On a window mixing `-0` and `+0`, a returned zero quantile may carry the other sign than 1.0.1 did. The value compares equal (`-0 === 0`).

---

## Edge cases & guarantees

- **Empty or all-NaN window -> all output fields are zeroed.** `compute` will not leave stale values from a previous call. `quantile` zeroes only `out[key]`.
- **NaN is silently filtered.** `+-Infinity` passes through and will appear in `min` / `max` as expected.
- **`compute` is single-pass over the data.** The NaN-compaction and avg/min/max accumulation share one loop; the two quantiles run on the already-compacted scratchpad without re-copying.
- **Quantile clamping.** `p < 0` clamps to 0; `p > 1` clamps to 1. The library never throws on out-of-range `p`.
- **Median-of-three quickselect, Hoare partition.** Linear on sorted, reverse-sorted, random and duplicate-heavy windows. The read-count gate (`test/quickselect.test.mjs`, n = 4096, p01 then p99 on one array) measures element reads per window element: constant 8.03n, sorted 4.04n, reverse 5.04n, levels16 6.22n, uniform 5.10n, frametime 5.47n. Version 1.0.1 aborts that gate at 20n on constant and levels16 (it was O(n^2) on duplicate-heavy windows). A median-of-three killer input is still O(n^2) -- see [How it works](#quantile-selection).
- **Scratchpad capacity is fixed at construction.** It is never resized. If you pass a `RingBuffer` whose `count` exceeds the scratchpad size, the typed-array `set` will throw a `RangeError`. Always size the scratchpad to `ringBuffer.capacity`.
- **`out` is mutated and returned.** The return value is a convenience for chaining; the same reference is mutated in-place.
- **Hot-path zero-allocation.** `compute`, and `quantile` with the default key, read at the empty-loop floor (0.09-0.15 B/op new-space delta). `npm run torture` (24 retained-bytes lanes, worst 0.066 B/op; 24 GC-census lanes, 0 major / 0 minor GCs) gates this. Version 1.0.1 allocated 32 B per `compute` call and 16 B per `quantile` call on fractional-valued windows (HeapNumbers from the keyed store `out[key] = value`). A custom `quantile` key may allocate -- see the API reference.

---

## Benchmark

**Zero-GC result (DETERMINISTIC, gated in `npm test` / `npm run torture`):** `compute()` and default-key `quantile()` allocate at the empty-loop floor (0.09-0.15 B/op; torture: 24 retained-bytes lanes worst 0.066 B/op, 24 GC-census lanes 0 major / 0 minor). The gate bites: the pre-fix keyed-store `compute()` and a one-`{v}`-object-per-op control both read 32.09 B/op on the same probe (raw new-space delta, like the floor above; `npm test` nets out the empty loop and asserts its `{v}` control >= 16 B/op), and the megamorphic boxing control C2 is flagged (8 minor GCs). Host for these runs: node v26.8.2, Apple M4 Pro.

**Speed (REPORTED, not a gate).** `npm run bench` (`bench/bench.mjs`, not shipped) times the selector the way `compute()` uses it: copy the window into a Float32Array scratchpad, select p01, select p99 (the "pair" lane), plus an end-to-end `compute()` lane. Columns: OLD (the vendored 1.0.1 selector), shipped, A/A (a second instance of the shipped file -- the noise twin; outside 0.90x-1.10x of shipped the row is flagged NOISY), SLOW (must-fail control: the shipped op twice with a re-copy; below 1.5x of shipped in any row voids the run), DNF (median-of-three + 3-way Dutch National Flag partition), SHARED (Hoare partitions until one split separates both ranks, then one select per side). Datasets: uniform, sorted, reverse, constant, nearlyConst, levels16, frametime, m3killer (a median-of-three adversary); n = 64 / 1024 / 4096; xorshift32 seed 0x9E3779B9.

Speed cells are PENDING-QUIET-RUN until a quiet-host run fills them. Each cell is a median over interleaved rounds (see the run provenance below).

| Dataset | n | OLD | shipped | A/A | SLOW | DNF | SHARED |
|---|---|---|---|---|---|---|---|
| uniform | 64 / 1024 / 4096 | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN |
| sorted | 64 / 1024 / 4096 | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN |
| reverse | 64 / 1024 / 4096 | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN |
| constant | 64 / 1024 / 4096 | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN |
| nearlyConst | 64 / 1024 / 4096 | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN |
| levels16 | 64 / 1024 / 4096 | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN |
| frametime | 64 / 1024 / 4096 | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN |
| m3killer | 64 / 1024 / 4096 | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN | PENDING-QUIET-RUN |

End-to-end `compute()` lane (OLD / shipped / A/A / SLOW, same datasets and sizes): PENDING-QUIET-RUN.

How to read it:

- Selector speedups come from the pair lane only. The end-to-end OLD-vs-shipped difference is the partition change PLUS the removal of 1.0.1's 32 B/op keyed-store boxing, which only affects fractional-valued windows; do not read it as a partition effect. Integer-valued rows (sorted, reverse, levels16, m3killer) have no box component. The shipped 0 B/op figure is the torture gate's, not this table's.
- The m3killer row is the known limitation: the shipped selector is not adversary-safe. The bench self-check measures 1030 reads per element at n = 4096 (262 at n = 1024) on that input.
- Declined candidates, by name: the DNF and SHARED columns are benchmarked comparisons that were not adopted; FR_GUARD (Floyd-Rivest with an 8n work budget falling back to median-of-medians) was declined in round 5 and is not benchmarked.

Provenance: PENDING-QUIET-RUN (date, host, node version, load, run count are filled by the quiet-host run; `bench/readme-gate.mjs` blocks publish while this marker is present).

---

## Testing

`npm test` runs 45 tests with `node:test` (no other framework): the 20 ported cases in `test/StatsMath.test.js`, `test/quickselect.test.mjs` (read-count gate), `test/parity.test.mjs` (parity against a golden cut from 1.0.1), and `test/hygiene.test.mjs` (ASCII-only, bytes/op, retention).

`npm run torture` (`node --expose-gc --min-semi-space-size=1 --max-semi-space-size=1 test/torture.mjs`) runs lite-leak retention lanes (finalization authority, 4096 cycles, residual <= 16) and lite-gc-profiler retained-bytes and GC-census lanes, with must-fail controls C1 / C2 / C3, the must-pass control C2i, and the red-control runs `LITE_STATSMATH_TORTURE_LEAK=1` / `LITE_STATSMATH_TORTURE_LEAK=destroy` (each must exit 1). `npm run verify` = `npm test` + `npm run torture`. `npm run bench` runs the (unshipped) benchmark above.

---

## FAQ

**Why does the input have to be a `RingBuffer`?**
It doesn't, technically -- `StatsMath` only depends on the `copyTo(dst, dstOffset) -> number` contract. Any object that implements it (a `Float32Array` wrapper, a custom buffer) works. The peer-dep is conventional, not enforced.

**Why not use `Math.min(...arr)` / `Math.max(...arr)`?**
The spread allocates an arguments array, and `Math.min` overflows the call stack on very large windows (the limit is engine-dependent). The single explicit loop has no such limit.

**Why round in the nearest-rank quantile? Don't most libraries interpolate?**
Linear interpolation between bucket boundaries is more "correct" by some statistical definitions, but it requires two memory reads instead of one and gives values that don't necessarily appear in your data. For HUD displays, "the 99th-percentile sample" is more useful than "a number computed between two samples". If you need linear-interpolation quantiles, fork the `_calcQuantile` method (it returns the selected index; the caller reads `scratchpad[idx]`) and replace the index lookup.

**Can I get more than two quantiles per `compute` call?**
Only if you call `quantile` separately afterwards. `compute` is hard-coded to p01/p99 because those are the standard "tail" displays. For arbitrary multi-quantile output, call `compute` then `quantile(rb, 0.5, out, 'p50')` etc. -- each `quantile` does its own copy and NaN-compaction pass (one extra O(n) pass per call; not measured here). Two or more distinct custom keys cost one 16 B HeapNumber per custom-key call (see the custom-key note in the API reference).

**What about `stddev`?**
Not included -- it requires a second pass over the compacted data. Add it locally:
```js
let sumSq = 0;
for (let i = 0; i < count; i++) {
  const d = scratchpad[i] - out.avg;
  sumSq += d * d;
}
out.std = Math.sqrt(sumSq / count);
```

---

## Companion libraries

- **[@zakkster/lite-ring-buffer](https://www.npmjs.com/package/@zakkster/lite-ring-buffer)** -- the sliding-window source.
- **[@zakkster/lite-canvas-graph](https://www.npmjs.com/package/@zakkster/lite-canvas-graph)** -- pair this with a stats overlay rendered via the `labelBitmapHook`.

---

## License

MIT (c) Zahary Shinikchiev
