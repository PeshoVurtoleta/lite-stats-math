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

There are *four* allocation sources hiding in there: the spread, the sort, the reduce closure, and the result object. At 60 fps x dozens of metrics they add up.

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

For `n > 8`: **quickselect with a median-of-three pivot and a Hoare partition whose scans stop on equal elements**. Sorted, reverse-sorted and duplicate-heavy windows (constant, a few discrete levels) stay linear -- these are the common telemetry shapes. The `compute` selects (`p01` then `p99`) operate on increasingly-rearranged data; that is intentional and harmless because each select only needs the value at its index `k`, not a fully sorted array. Internally `_calcQuantile` returns the selected index and the caller reads `scratchpad[idx]`, so no double crosses the call. `_quickSelect` itself returns nothing; callers read `scratchpad[idx]`.

**Worst case bounded.** Each partition round is charged the length of the range it scans against a work budget of `n * 2 * bitlen(n)` scanned elements (`bitlen(n) = 32 - Math.clz32(n)`: 26n per select at n = 4096). When the budget cannot pay for the next round, a cold heap select finishes on the range that is left, so any window costs O(n log n) -- including an input built against median-of-three (a "median-of-three killer"), which was O(n^2) in 1.0.3 and earlier. DETERMINISTIC, gated in `npm test` (`test/guard.test.mjs`): on the pinned killer window at n = 4096 (p01 then p99 on one array) the select reads 48.70 elements per window element, gate below 60; the 1.0.3 build reads 1030.3 on the same window. A killer window still costs more than the windows of the read-count gate (4.03n to 8.03n, see [Edge cases & guarantees](#edge-cases--guarantees)): the cost is bounded, not equal. The pivot rule and the partition are unchanged.

Hump, valley, half-sine, sawtooth and triangle windows keep the 1.0.3 cost. Cost here means element reads, not time. Their first, middle and last elements put the median of three near the window's minimum or maximum (a hump reads (low, high, low), a valley (high, low, high), two ramps or two triangles low at all three), so the pivot is poor: about 1.5 * log2(n) * n reads at the middle quantiles (about log2(n) * n on two triangles). In every cell measured (R8: p50 and the p01 / p99 pair at n = 1024, 4096 and 65536) the guarded build reads 1.0.3's count less 1.0.3's one return read per select: the work budget does not change it. REPORTED (not gated in `npm test`; one run of research rung R8, 2026-12-08, Apple M4 Pro, node v26.8.2, counting Proxy, one select at p50, n = 65536, log `r8-reads.log`, not shipped): hump 28.164, valley 24.295, half-sine 25.978, two ramps (`saw2`) 27.256, two triangles (`tri2`) 15.520, uniform 3.723 element reads per window element; the 1.0.3 build read 28.2 (hump) and 24.3 (valley) in the item 7 research. A pivot fix was measured and not adopted. For time at n = 1024 on `saw2` and `tri2` see the Release-check result in [Testing](#testing); the time is not claimed equal to 1.0.3's. These windows are still bounded at O(n log n) by the work budget, like every window.

```mermaid
flowchart TB
    %% Node Definitions
    Q{"count <= 8?"}
    IS["insertion sort<br/>O(n^2) but tiny n<br/>+ leaves array sorted"]
    QS["quickselect: median-of-three<br/>+ Hoare partition (stops on equals)<br/>linear on constant / sorted / levels<br/>work budget, then heap select<br/>O(n log n) worst case"]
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
| `capacity` | `number` | Scratchpad size. Must be >= the largest `count` any RingBuffer passed to `compute()` or `quantile()` will hold. **Typically pass `ringBuffer.capacity`.** |

`capacity` is floored to an integer, which must lie in [1, 2^31] (2147483648). Throws `RangeError` if `capacity` is not a finite positive number, and `RangeError` with the message `LiteStatsMath: capacity must floor to an integer in [1, 2147483648] (got <input>)` (the raw input) if it floors to more than 2^31. A Symbol capacity, or an object whose conversion to a string throws (`Object.create(null)`, a throwing `toString`), throws that error instead (`TypeError` for the first two; probed in the cap code review, not gated). Every refusal is thrown before the scratchpad is allocated.

Why the cap: the quickselect midpoint `(left + right) >>> 1` stays exact for windows up to 2^31 samples. On 1.0.4 a window of 2^31 + 2 or more samples could select a wrong value without throwing; 1.0.4 accepted those capacities, so this is a contract change (see CHANGELOG).

### Methods

| Method | Returns | Description |
|---|---|---|
| `compute(ringBuffer, out)` | the `out` reference | Single-pass avg / min / max + p01 / p99. Mutates `out`. |
| `quantile(ringBuffer, p, out, key?)` | the `out` reference | Single-quantile mode; `p` is clamped to [0, 1], and NaN or a non-number `p` writes NaN. Writes to `out[key]` (default `'quantile'`). Allocation-free with the default key (read `out.quantile`); see the custom-key note below. |
| `destroy()` | `void` | Drop the scratchpad reference. Subsequent calls are undefined behavior, but a call that reads the ring throws `TypeError` (1.0.2: an instance whose ring returned 0 wrote zeros). `quantile()` with an invalid `p` after `destroy()` still writes NaN without reading the ring. |

### `out` shape

Pass an object with all five fields pre-allocated for `compute`:

```ts
{ avg: number, min: number, max: number, p01: number, p99: number }
```

For `quantile`, pass any object -- the implementation only writes `out[key]`.

**Custom `quantile` key.** A custom key costs 0 B/op while it is the only custom key used in the process. Once two or more distinct custom keys have been used (by any `StatsMath` instance), each custom-key call allocates one 16 B HeapNumber (a megamorphic keyed store boxes the double). For zero allocation use the default key and read `out.quantile`.

**Custom key must be an ordinary own-property name.** On an `out` that inherits from `Object.prototype` (any `{}` literal), `'__proto__'` is not stored: the write hits the `Object.prototype` accessor, no own key is created and the value is dropped. On a null-prototype `out` it becomes an own key.

**Zero sign.** On a window mixing `-0` and `+0`, a returned zero quantile may carry the other sign than 1.0.1 did. The value compares equal (`-0 === 0`).

---

## Edge cases & guarantees

- **Empty or all-NaN window -> all output fields are zeroed.** `compute` will not leave stale values from a previous call. `quantile` zeroes only `out[key]`, except that a `p` of NaN or any non-number writes NaN to `out[key]` (even on an empty window).
- **NaN is silently filtered.** `+-Infinity` passes through and will appear in `min` / `max` as expected.
- **A window mixing `+Infinity` and `-Infinity` gives `avg` NaN** (`Infinity + -Infinity`); `min` is `-Infinity` and `max` is `+Infinity`.
- **`compute` is single-pass over the data.** The NaN-compaction and avg/min/max accumulation share one loop; the two quantiles run on the already-compacted scratchpad without re-copying.
- **Quantile clamping.** `p < 0` clamps to 0; `p > 1` clamps to 1; `-0` reads like 0. A `p` that is NaN or not a number (undefined, null, boolean, string, object, bigint) writes NaN to `out[key]` instead of throwing, checked before the ring is read. The library never throws on a bad `p`.
- **Median-of-three quickselect, Hoare partition, work budget.** Linear on sorted, reverse-sorted, random and duplicate-heavy windows. The read-count gate (`test/quickselect.test.mjs`, n = 4096, p01 then p99 on one array) measures element reads per window element: constant 8.03n, sorted 4.03n, reverse 5.04n, levels16 6.22n, uniform 5.10n, frametime 5.47n (DETERMINISTIC; each row reads 2 elements fewer than on 1.0.3, whose `_quickSelect` return value was one counted read per select: sorted read 4.04n there). Version 1.0.1 aborts that gate at 20n on constant and levels16 (it was O(n^2) on duplicate-heavy windows). A median-of-three killer input is bounded at O(n log n) by the work budget (48.70 reads per element on the pinned n = 4096 killer window, gated below 60; 1.0.3: 1030.3) -- see [How it works](#quantile-selection).
- **Scratchpad capacity is fixed at construction.** It is never resized. For every ring, bounds-checking or not, the library throws `RangeError` when `copyTo` returns a count that is not an integer in [0, scratchpad length] (count > capacity, negative, NaN, undefined, null, Infinity, non-integer, numeric string, boolean). It is thrown after the copy: `out` is untouched and the scratchpad contents are unspecified. `-0` counts as 0 (empty window); a BigInt or Symbol count throws `TypeError`. The invalid-`p` check in `quantile` still runs first. A count of 2^32 or more throws `RangeError` whatever the scratchpad length (the guard reads the count as an unsigned 32-bit integer), and an object count throws `RangeError` too (`new Number(3)` and `[3]` included), except `Object(3n)`, which throws `TypeError` like a BigInt, and an object whose conversion to a number or to a string throws (`Object.create(null)`, a throwing `valueOf` or `toString`), which throws that error instead, with `out` untouched (probed in the 1.0.3 qa, not gated). 1.0.2 zeroed `out` on a null, negative, NaN or undefined count, coerced a numeric string, fraction or boolean to a window length (`"3"` and `2.5` read 3 samples, `true` read 1), read past the copy and wrote garbage on a count above capacity from a non-checking ring, and hung on Infinity. Always size the scratchpad to `ringBuffer.capacity`.
- **`out` is mutated and returned.** The return value is a convenience for chaining; the same reference is mutated in-place.
- **Hot-path zero-allocation.** `compute`, and `quantile` with the default key, read at the empty-loop floor (0.09-0.15 B/op new-space delta). `npm run torture` (25 retained-bytes lanes, worst under the 1 B/op budget; 25 GC-census lanes, 0 major / 0 minor GCs; the 25th lane is `compute()` on the pinned killer window's +0.5 twin, whose p99 select takes the fallback) gates this. Version 1.0.1 allocated 32 B per `compute` call and 16 B per `quantile` call on fractional-valued windows (HeapNumbers from the keyed store `out[key] = value`). A custom `quantile` key may allocate -- see the API reference. These are steady-state figures. In a fresh process the first calls are warm-up and allocate (nominal, not gated: on the order of 1 MB of new space for the first `compute()` on that n = 4096 killer twin, the figure `test/guard.test.mjs` prints; less on smaller windows). The warm-up is per process, not per instance: the first `compute()` of a new instance in a warmed process reads like a steady-state call.

---

## Benchmark

**Zero-GC result (DETERMINISTIC, gated in `npm test` / `npm run torture`):** `compute()` and default-key `quantile()` allocate at the empty-loop floor (0.09-0.15 B/op; torture: 25 retained-bytes lanes worst under the 1 B/op budget, 25 GC-census lanes 0 major / 0 minor). The gate bites: the pre-fix keyed-store `compute()` and a one-`{v}`-object-per-op control both read 32.09 B/op on the same probe (raw new-space delta, like the floor above; `npm test` nets out the empty loop and asserts its `{v}` control >= 16 B/op), and the megamorphic boxing control C2 is flagged (8 minor GCs). The killer path has its own bytes/op gate in `npm test` (`test/guard.test.mjs` G3: under 1.0 B/op net of the empty loop, with an allocating control that must read at least 16 B/op); the 1.0.3 build reads 15.9 B/op there, one boxed double per `compute()` from the old `_quickSelect` return value. Host for these runs: node v26.8.2, Apple M4 Pro.

**Speed (REPORTED, not a gate).** `npm run bench` (`bench/bench.mjs`, not shipped) times the selector the way `compute()` uses it: copy the window into a Float32Array scratchpad, select p01, select p99 (the "pair" lane), plus an end-to-end `compute()` lane. Columns: OLD (the vendored 1.0.1 selector), shipped (the file as shipped on the run date: the 1.0.2 build, before the worst-case guard), A/A (a second instance of the shipped file -- the noise twin; outside 0.90x-1.10x of shipped the row is flagged NOISY), SLOW (must-fail control: the shipped op twice with a re-copy; below 1.5x of shipped in any row voids the run), DNF (median-of-three + 3-way Dutch National Flag partition), SHARED (Hoare partitions until one split separates both ranks, then one select per side). Datasets: uniform, sorted, reverse, constant, nearlyConst, levels16, frametime, m3killer (a median-of-three adversary); n = 64 / 1024 / 4096; xorshift32 seed 0x9E3779B9.

Cells are ns per op, median of K = 11 interleaved rounds from one quiet-host run (provenance below), shown as n = 64 / 1024 / 4096; IQR is omitted (see the run log). Rows the A/A twin flags NOISY are marked.

| Dataset | n | OLD | shipped | A/A | SLOW | DNF | SHARED |
|---|---|---|---|---|---|---|---|
| uniform | 64 / 1024 / 4096 | 124 / 2481 / 9797 | 139 / 2048 / 7796 | 142 / 2042 / 7743 | 319 / 4657 / 17214 | 201 / 4507 / 13407 | 125 / 1544 / 8964 |
| sorted | 64 / 1024 / 4096 | 120 / 1638 / 6289 | 116 / 1778 / 6711 | 112 / 1774 / 6873 | 235 / 3694 / 14126 | 275 / 10581 / 76128 | 99 / 1433 / 5335 |
| reverse | 64 / 1024 / 4096 | 105 / 3384 / 13917 | 131 / 1743 / 7299 | 130 / 1752 / 7576 | 277 / 3724 / 15092 | 394 / 18023 / 131402 | 113 / 1543 / 5930 |
| constant | 64 / 1024 / 4096 | 955 / 216708 / 3415492 | 131 / 1601 / 6943 | 118 / 1690 / 6275 | 299 / 3776 / 15264 | 93 / 1063 / 4213 | 122 / 1571 / 6079 |
| nearlyConst | 64 / 1024 / 4096 | 995 / 211507 / 3327742 | 116 / 1678 / 7486 | 118 / 1676 / 7590 | 294 / 4038 / 17806 | 90 / 1177 / 4661 | 126 / 1669 / 7043 |
| levels16 | 64 / 1024 / 4096 | 98 / 2776 / 26046 | 119 / 1912 / 8556 | 113 / 1876 / 8423 | 246 / 4280 / 18822 | 165 / 2757 / 10858 | 117 / 1753 / 9501 |
| frametime | 64 / 1024 / 4096 | 173 / 3465 / 7348 | 131 / 2418 / 7552 | 130 / 2391 / 7428 | 303 / 5384 / 16530 | 273 / 4393 / 13889 | 111 / 2050 / 8798 |
| m3killer (1.0.2 build, pre-guard) | 64 / 1024 / 4096 | 253 / 2402 / 19611 | 447 / 79111 / 1213344 | 420 / 79670 / 1179042 | 977 / 165796 / 2563575 | 248 / 3367 / 15246 | 111 / 3071 / 28924 |

**End-to-end `compute()`** (ns per op, same format; NOISY marking as above):

| Dataset | n | OLD | shipped | A/A | SLOW |
|---|---|---|---|---|---|
| uniform | 64 / 1024 / 4096 | 274 / 5103 / 18034 | 243 / 3746 / 13492 | 240 / 3735 / 13532 | 478 / 7490 / 26980 |
| sorted | 64 / 1024 / 4096 | 265 / 3777 / 17144 | 215 / 3236 / 12564 | 203 / 3317 / 13647 | 429 / 6398 / 25123 |
| reverse | 64 / 1024 / 4096 | 274 / 5972 / 23503 | 234 / 3270 / 12475 | 245 / 3253 / 12455 | 465 / 6520 / 24944 |
| constant | 64 / 1024 / 4096 | 1924 / 409614 / 5780125 | 239 / 3461 / 12852 | 247 / 3371 / 12868 | 475 / 6753 / 25728 |
| nearlyConst | 64 / 1024 / 4096 | 1660 / 462313 / 5599833 | 237 / 3545 / 13577 | 240 / 3789 / 13597 | 475 / 7091 / 27039 |
| levels16 | 64 / 1024 / 4096 | 223 / 5688 / 46488 | 223 / 3400 / 14658 | 221 / 3430 / 14711 | 447 / 6754 / 29327 |
| frametime | 64 / 1024 / 4096 | 362 / 6199 / 15377 | 251 / 4062 / 13401 | 249 / 4075 / 13395 | 503 / 8165 / 26838 |
| m3killer (1.0.2 build, pre-guard; NOISY at 4096) | 64 / 1024 / 4096 | 488 / 4866 / 38411 | 486 / 82176 / 1291732 | 512 / 84143 / 1465109 | 957 / 164282 / 2531617 |

How to read it:

- Selector speedups come from the pair lane only. The end-to-end OLD-vs-shipped difference is the partition change PLUS the removal of 1.0.1's 32 B/op keyed-store boxing, which only affects fractional-valued windows; do not read it as a partition effect. Integer-valued rows (sorted, reverse, levels16, m3killer) have no box component. The shipped 0 B/op figure is the torture gate's, not this table's.
- Pair lane, n = 4096: on constant, OLD takes 3415492 ns vs shipped 6943 ns; on nearlyConst, OLD 3327742 ns vs shipped 7486 ns. On m3killer the 1.0.2 build (pre-guard) LOSES: 1213344 ns vs OLD 19611 ns (pair n = 4096) and 1291732 ns vs 38411 ns end-to-end (NOISY row). These cells measure the unguarded select; they were not re-measured on the guarded build.
- The m3killer rows show what the worst-case guard bounds: the unguarded select (1.0.3 and earlier) is O(n^2) on that input. On the 1.0.2 build the bench self-check measured 1030 reads per element at n = 4096 (262 at n = 1024). The guarded select reads 48.70 per element on the pinned n = 4096 killer window (DETERMINISTIC, `test/guard.test.mjs`, gated below 60). `npm run bench` proves the m3killer input on the committed 1.0.3 control (`bench/old-1.0.3.mjs`, the unguarded select, sha256-pinned): its self-check requires that build to read at least 500 per element at n = 4096 (100 at n = 1024), and it prints the shipped select's read count on the n = 4096 input as a REPORTED line with no threshold.
- Declined candidates, by name: the DNF and SHARED columns are benchmarked comparisons that were not adopted; FR_GUARD (Floyd-Rivest with an 8n work budget falling back to median-of-medians) was declined in round 5 and is not benchmarked.

Provenance: 2026-12-06, Apple M4 Pro x 12, darwin-arm64, node v26.8.2, load1 2.12 (quiet-lock QUIET, baseline 1.34), K = 11 interleaved rounds, 1 run, StatsMath.js sha256 e2d21cc5, bench.mjs 7706ee8c, seed 0x9E3779B9, log RUN-20261206T061726Z.

The speed cells above were measured on the 1.0.2 build (sha256 e2d21cc5). 1.0.3 adds a ring-count guard (a shift, two compares and one length read per call) on the end-to-end path; the cells were not re-measured on 1.0.3. The worst-case guard that followed 1.0.3 (per select: one budget computation and one closing compare; per partition round: the range length, one subtraction from the budget and one compare) is not in these cells either; they were not re-measured on the guarded build, and the m3killer rows describe the unguarded select only.

---

## Testing

`npm test` runs 188 tests with `node:test` (no other framework): the 20 ported cases in `test/StatsMath.test.js`, `test/quickselect.test.mjs` (read-count gate), `test/parity.test.mjs` (parity against a golden cut from 1.0.1), `test/hygiene.test.mjs` (ASCII-only, bytes/op, retention), `test/quantile-p.test.mjs` (48 cases: invalid p fails closed, clamp, -0 index, no ring read on an invalid p), `test/ring-count.test.mjs` (22 cases: the ring-count guard, a count that is not an integer in [0, capacity] throws), `test/qa-boundary.test.mjs` (51 cases: boundary pins -- n 1-10 against a sorted oracle, capacity, +-Infinity, destroy, re-entrancy, mixed +-Infinity and `'__proto__'` pins; it imports the real `@zakkster/lite-ring-buffer`, a devDependency that is a local symlink inside the suite), `test/guard.test.mjs` (13 cases: the worst-case guard -- G1 read count on the pinned killer window below 60 reads per element, G2 fallback oracle on a budget-zero twin of the build, G3 bytes/op on the killer path, G4 parity against a golden cut from the 1.0.3 build, each with a must-fail control; the two pinned killer fixtures in `test/fixtures/` are sha256-checked at load, and a missing or changed file fails), `test/capacity.test.mjs` (7 cases: the capacity cap -- a stubbed `Float32Array` so no large allocation is made; 2^31 and 2^31 + 0.5 accepted; 2^31 + 1 and + 1.5, 2^32, 2^53 and `Number.MAX_VALUE` refused with the exact message before any allocation; the 1.0.4 refusals keep their message; it fails on the 1.0.4 build), and `test/zero-sign.test.mjs` (2 cases: compute()'s min / max keep the first-seen zero sign on a -0 / +0 tie; every window n = 1..6 over {+0, -0, 1, -1}, 5460 windows, Object.is against a sequential reference; it fails on the two-accumulator min / max candidate).

`npm run torture` (`node --expose-gc --min-semi-space-size=1 --max-semi-space-size=1 test/torture.mjs`) runs three lite-leak retention lanes (finalization authority; R1 and R2 4096 cycles each, R3 512 cycles of `compute()` on the pinned killer window's +0.5 twin, so the cold fallback runs in every cycle; each residual <= 16) and lite-gc-profiler retained-bytes and GC-census lanes (25 each: 24 grid lanes + `compute/killer/4096`, the same twin), with must-fail controls C1 / C2 / C3, the must-pass control C2i, and the red-control runs `LITE_STATSMATH_TORTURE_LEAK=1` / `LITE_STATSMATH_TORTURE_LEAK=destroy` (each must exit 1; both trip R3 as well). The pinned killer fixture is sha256-checked at load and the lanes run on its +0.5 twin (same order, fractional values): a missing or changed file is a hard FAIL (`GATE fixture | FAIL`, exit 1), never a skip. `npm run verify` = `npm test` + `npm run torture`. `npm run bench` runs the (unshipped) benchmark above.

`node bench/release-check.mjs` (unshipped, no npm script) is the release A/B check, tier STATISTICAL: it runs once per release, outside `npm test` and `npm run verify`. It compares the shipped file against the committed 1.0.3 build (`bench/old-1.0.3.mjs`) on `compute()` and `quantile(0.5)` at n = 1024 / 4096 / 65536, three module instances of each file, K = 11 interleaved rounds; 156 rows, 84 gated and 72 reported (seven window sets at each n, three passes per op = 126 rows, 84 of them gated; six structured windows at n = 1024, five `compute()` passes = 30 rows, all reported). The structured windows are timed and reported, not gated: for two of them, `saw2` (two ramps) and `tri2` (two triangles), the 5% rule is waived at n = 1024 on `compute()`, so no structured row can fail the check. A gated row fails when the shipped build is more than 5% slower than 1.0.3 on all three instances; a gated row whose own three 1.0.3 instances spread more than 5% is printed as reported (noisy) and cannot fail the check. Controls: every lane is checked against a sorted copy first, a must-fail SLOW lane (the op twice per iteration) has to read at least 1.5x the 1.0.3 time in every row (below that the run is void), and a read-count proof shows the guarded build's cold fallback ran before the post-fallback rows are timed. A judged row is a gated row that was not demoted as noisy. A full run (release or `--dry`) in which fewer than 42 of the 84 gated rows are judged is a void run, so demoted rows alone can never make the check pass. Exit 2 = void run (no verdict), decided first; 1 = at least one judged row flagged; 0 = no judged row flagged. The last line of every run states how many gated rows were judged and how many were demoted as noisy. The release run starts only on a quiet host (`QUIET_LOCK_HOST=quiet`; any other environment exits 2 before any timing); `--dry` runs on any host with K = 5 and gives no verdict. The result of the release run of 2026-12-08 is stated below the two commands.

```
node bench/release-check.mjs
node bench/release-check.mjs --dry
```

**Release-check result (STATISTICAL; one run on one host: a measurement, not a law).** Run provenance: 2026-12-08, Apple M4 Pro x 12, darwin-arm64, node v26.8.2, quiet host (`QUIET_LOCK_HOST=quiet`; load1 2.16 at the start and 1.84 at the end, quiet-lock QUIET, baseline 1.34; no other `node` process at 10% CPU or more at either point), K = 11 interleaved rounds, three module instances per build, 1 run, `StatsMath.js` sha256 1642f467 against `bench/old-1.0.3.mjs` 4a142c62, `bench/release-check.mjs` 0c991731, seed 0x9E3779B9, log `release-check-20261208T072218Z.log` (not shipped). The run exited 0. Notation below: the pooled ratio of the guarded build to 1.0.3, then [lowest .. highest] of the three per-instance ratios; a row is flagged when the lowest is above 1.05. 65 of the 84 gated rows were judged and none was flagged, that is, none was more than 5% slower than 1.0.3 on all three instances. The other 19 gated rows were demoted as noisy and not judged, so the run gives no evidence on them; 15 of the 19 are n = 65536 rows, among them `quantile(0.5)` on the uniform, levels16 and frametime sets in both gated passes (the three 1.0.3 instances of those six rows spread by 0.231 to 0.476, as a fraction of the row's 1.0.3 median). One demoted row was flagged: `quantile(0.5)`, n = 65536, levels16, pass 1 read 1.141 [1.053 .. 1.210] while its three 1.0.3 instances read [0.901 .. 1.281]; a demoted row cannot fail the check. Of the 72 reported rows, 2 were flagged, both on `tri2`.

`compute()` at n = 1024 on the two waived windows, pass by pass (passes 1 to 3 before the cold fallback ran, pass 4 right after it, pass 5 after that):

| pass | `saw2` | `tri2` |
|------|--------|--------|
| 1 | 1.034 [1.017 .. 1.070] | 1.062 [1.048 .. 1.105] |
| 2 | 1.013 [0.997 .. 1.019] | 1.085 [1.083 .. 1.122] (flagged) |
| 3 | 1.018 [0.964 .. 1.027] | 1.039 [1.030 .. 1.054] |
| 4 | 1.012 [1.002 .. 1.038] | 1.070 [1.069 .. 1.074] (flagged) |
| 5 | 1.012 [0.981 .. 1.018] | 0.984 [0.975 .. 0.989] |

In this run `saw2` read 1.2% to 3.4% slower than 1.0.3 (pooled) and was not flagged in any pass; `tri2` read between 1.6% faster and 8.5% slower and was more than 5% slower on all three instances in two of its five passes. The cause of the `tri2` cost is not known. The other four structured windows were not flagged in any pass.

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
