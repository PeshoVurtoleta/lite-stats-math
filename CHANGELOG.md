# Changelog

Versions up to 1.0.1 predate this changelog.

## [1.0.6] - 2026-12-10

### Added

- `test/zero-sign.test.mjs` (2 tests; `npm test` runs 188): pins the first-seen zero sign of compute()'s min / max over 5460 exhaustive windows with Object.is. DETERMINISTIC, gated in `npm test`; fails on a two-accumulator min / max split.

## [1.0.5] - 2026-12-10

### Changed

- The constructor refuses a capacity that floors to more than 2^31 (2147483648) with `RangeError: LiteStatsMath: capacity must floor to an integer in [1, 2147483648] (got <input>)` (the raw input), before the scratchpad is allocated; 1.0.4 accepted it. The accepted range is [1, 2^31] after flooring. A Symbol capacity, or an object whose conversion to a string throws (`Object.create(null)`, a throwing `toString`), still throws that error (`TypeError` for the first two), also before the allocation (probed in the cap code review, not gated). Why: `_partition`'s midpoint `(left + right) >>> 1` wraps once `left + right` >= 2^32, which needs a window of at least 2^31 + 2 samples and a rank k >= 2^32 - count + 1; on 1.0.4, 7 of 9 such selects returned a wrong value without throwing (it failed open) in a research probe that entered the select at an internal range [2^31, 2^31 + d], d = 1..9, of a virtual Proxy window (one run, node v26.8.2, 2026-12-09, `research/mid-wrap/logs/probe-20261209T221636Z.log`, not shipped; no real 8 GiB array was built). Hot paths unchanged (byte-identical).

### Added

- `test/capacity.test.mjs` (7 tests; `npm test` runs 186): the constructor capacity cap, with a stubbed `Float32Array` so no large allocation is made. Cases: 2^31 and 2^31 + 0.5 accepted; 2^31 + 1 and + 1.5, 2^32, 2^53 and `Number.MAX_VALUE` refused with the exact message before any allocation; the 1.0.4 refusals keep their message. DETERMINISTIC, gated in `npm test`; fails on the 1.0.4 build (cases CAP3-CAP5).

### Documented

- Hump, valley, half-sine, sawtooth and triangle windows keep the 1.0.3 cost in element reads (not time): about 1.5 * log2(n) * n at the middle quantiles (about log2(n) * n on two triangles, `tri2`), the same count as 1.0.3 less its one return read per select in every cell measured (p50 and the p01 / p99 pair at n = 1024, 4096 and 65536), still bounded at O(n log n) by the work budget. REPORTED, not gated in `npm test`: one run of research rung R8, 2026-12-08, Apple M4 Pro, node v26.8.2, n = 65536, one select at p50: hump 28.164, valley 24.295, half-sine 25.978, `saw2` 27.256, `tri2` 15.520, uniform 3.723 reads per window element. A pivot fix was measured and not adopted.
- A count of 2^32 or more throws `RangeError` whatever the scratchpad length (the guard reads the count as an unsigned 32-bit integer); an object count throws `RangeError` too (`new Number(3)`, `[3]`), except `Object(3n)` (`TypeError`, like a BigInt) and an object whose conversion to a number or to a string throws (`Object.create(null)`, a throwing `valueOf` / `toString`): that error is thrown instead, `out` untouched. Probed in the 1.0.3 qa (node v26.8.2, 2026-12-06), not gated in `npm test`.

## [1.0.4] - 2026-12-08

### Fixed

- Quickselect worst case is bounded. `_quickSelect` charges every partition round the length of the range it scans against a work budget of `n * 2 * bitlen(n)` scanned elements (`bitlen(n) = 32 - Math.clz32(n)`); when the budget cannot pay for the next round, a cold heap select finishes on the range that is left. An input built against median-of-three (1.0.3 and earlier: O(n^2)) now costs O(n log n). Read count on the pinned killer window (`test/fixtures/m3killer-pair-4096.f32`, n = 4096, p01 then p99 on one array): 48.70 element reads per window element; the 1.0.3 build reads 1030.3 on the same window (DETERMINISTIC, node v26.8.2; `npm test` gates it below 60, `test/guard.test.mjs` G1).
- `compute()` allocated 15.9 B per call in 1.0.3 on a fractional-valued median-of-three killer window: one boxed double per call from the old `_quickSelect` return value (measured on the pinned killer's +0.5 twin). `_quickSelect` now returns nothing and that path is gated under 1.0 B/op (DETERMINISTIC, `test/guard.test.mjs` G3, with an allocating control that must read at least 16 B/op).

### Changed

- `_quickSelect` returns nothing (it returned `arr[k]`); `compute()` and `quantile()` already read `scratchpad[idx]`. Anyone forking or calling `_quickSelect` must read `arr[k]` after the call.
- The pivot rule, the partition and the public API are unchanged, and every output on the parity grid equals the 1.0.3 build's (DETERMINISTIC, `test/guard.test.mjs` G4: 63 of 63 grid rows, scratchpad bytes included).
- Read-count gate (`test/quickselect.test.mjs`, n = 4096, p01 then p99 on one array): every row reads 2 elements fewer than on 1.0.3, whose return value was one counted read per select. Now: constant 8.03n, sorted 4.03n (1.0.3: 4.04n), reverse 5.04n, levels16 6.22n, uniform 5.10n, frametime 5.47n (DETERMINISTIC).
- Zero sign: where the fallback runs and the selected rank lands on a zero of a window mixing -0 and +0, the zero may carry the other sign than in 1.0.3 (the values compare equal). REPORTED, not gated: seen on zero-mixed variants of the two pinned killer windows; the parity gate G4 is sign-exact on its 63 grid rows, where the fallback never runs, and compares the killer rows with the two zeros as equal.
- `bench/bench.mjs` (not shipped, not part of `npm test` or `prepublishOnly`): the read-count self-check's two m3killer rows now read the committed 1.0.3 build (`bench/old-1.0.3.mjs`, byte copy of `StatsMath.js` at commit 86b5d39, sha256-pinned; thresholds unchanged), because the guarded select bounds that input and can no longer show it is a killer; the uniform row still reads the shipped file; the shipped select's read count on m3killer is printed as a REPORTED line.

### Added

- `test/guard.test.mjs` (13 tests; `npm test` runs 179): G1 read count on the pinned killer, G2 fallback oracle on a budget-zero twin of the build (10296 cases: n = 2..40, every k, plus sub-ranges), G3 bytes/op on the killer path, G4 parity against a golden cut from the 1.0.3 build (`test/golden/parity-86b5d39.json`, cut by `test/golden/cut-guard.mjs`). Each has a must-fail control; G1, G2 and G3 fail on the 1.0.3 build.
- `test/fixtures/`: two pinned median-of-three killer windows (Float32, n = 4096), sha256-checked at load; a missing or changed file fails, it never skips.
- `npm run torture`: lane `compute/killer/4096` in the retained-bytes and the GC-census phase (25 lanes each, was 24), and retention lane R3 (512 cycles of `compute()` on the killer window's +0.5 twin, so the cold fallback runs in every cycle; residual <= 16). Both leak switches trip R3 as well.
- `bench/release-check.mjs` (not shipped, no npm script): the release A/B check (STATISTICAL tier), run once per release outside `npm test`. It compares the shipped file against the committed 1.0.3 build on `compute()` and `quantile(0.5)` (n = 1024 / 4096 / 65536, three module instances each, K = 11 interleaved rounds; 156 rows: 84 gated, 72 reported); a gated row fails when the shipped build is more than 5% slower on all three instances, unless its own three 1.0.3 instances spread more than 5% (it is then printed as reported (noisy) and cannot fail the check). The six structured windows (n = 1024, `compute()`) are timed and reported, not gated: the 5% rule is waived for `saw2` and `tri2` there. A full run (release or `--dry`) with fewer than 42 of its 84 gated rows judged (judged = gated and not demoted as noisy) is a void run (exit 2, no verdict), and the last line of every run states the judged and demoted counts. The release run starts only on a quiet host (`--dry` runs anywhere, no verdict). The result of the release run is the last item under Documented.

### Documented

- README, llms.txt and the typings describe the bounded worst case; "not adversary-safe" is gone. The README m3killer speed cells are kept as measurements of the 1.0.2 build, taken before the guard; they were not re-measured on the guarded build.
- The README m3killer cells and the bench self-check figures (1030 / 262 reads per element) describe the unguarded select.
- Warm-up: the zero-allocation figures are steady-state. In a fresh process the first calls allocate (nominal, not gated: on the order of 1 MB of new space for the first `compute()` on the pinned killer's +0.5 twin, n = 4096, the figure `test/guard.test.mjs` prints; less on smaller windows). The warm-up is per process, not per instance, and it is not new: the 1.0.3 build reads the same order in the same print.
- Release check result (`bench/release-check.mjs`, tier STATISTICAL; one run on one host: a measurement, not a law). 2026-12-08, Apple M4 Pro x 12, node v26.8.2, quiet host (load1 2.16 at the start and 1.84 at the end, quiet-lock QUIET, baseline 1.34; no other `node` process at 10% CPU or more at either point), K = 11, three module instances per build, `StatsMath.js` sha256 1642f467 against `bench/old-1.0.3.mjs` 4a142c62; log `release-check-20261208T072218Z.log` (not shipped). Exit 0: 65 of the 84 gated rows were judged and none was more than 5% slower than 1.0.3 on all three instances. 19 gated rows were demoted as noisy and not judged (15 of them at n = 65536), so the run gives no evidence on those; one of the 19 was flagged (`quantile(0.5)`, n = 65536, levels16, pass 1: pooled ratio 1.141, per-instance [1.053 .. 1.210], its 1.0.3 instances [0.901 .. 1.281]). Reported rows, `compute()` at n = 1024 on the two waived windows, pooled ratio to 1.0.3 with [lowest .. highest] of the three per-instance ratios, passes 1 to 5: `saw2` 1.034 [1.017 .. 1.070], 1.013 [0.997 .. 1.019], 1.018 [0.964 .. 1.027], 1.012 [1.002 .. 1.038], 1.012 [0.981 .. 1.018], not flagged in any pass; `tri2` 1.062 [1.048 .. 1.105], 1.085 [1.083 .. 1.122], 1.039 [1.030 .. 1.054], 1.070 [1.069 .. 1.074], 0.984 [0.975 .. 0.989], flagged (more than 5% slower on all three instances) in passes 2 and 4. The cause of the `tri2` cost is not known. No other reported row was flagged.

## [1.0.3] - 2026-12-06

### Changed

- `compute()` and `quantile()` throw `RangeError` when `copyTo` returns a count that is not an integer in [0, scratchpad length] (count > capacity, negative, NaN, undefined, null, Infinity, non-integer, numeric string, boolean), for every ring, bounds-checking or not. Thrown after the copy: `out` untouched, scratchpad contents unspecified. `-0` counts as 0 (empty window); a BigInt / Symbol count throws `TypeError`. `quantile()`'s invalid-`p` check still runs first (NaN to `out[key]`, no ring read, no throw). Message: `LiteStatsMath: ring count must be an integer in [0, <len>] (got <count>)`. 1.0.2 zeroed `out` (null / negative / NaN / undefined count), coerced numeric junk to a window length (`"3"` and `2.5` read 3 samples, `true` read 1), read past the copy and wrote garbage (count > capacity on a non-checking ring), or hung (Infinity).
- After `destroy()`, any call that reads the ring throws `TypeError` (1.0.2: a destroyed instance whose ring returned 0 wrote zeros). `quantile()` with an invalid `p` after `destroy()` still writes NaN without reading the ring.

### Documented

- A window mixing `+Infinity` and `-Infinity` gives `avg` NaN (`Infinity + -Infinity`); `min` is `-Infinity`, `max` is `+Infinity`. No code change.
- The `quantile` key must be an ordinary own-property name; `'__proto__'` is not stored (on an `out` that inherits from `Object.prototype` the write hits its accessor and the value is dropped; a null-prototype `out` gets an own key). No code change.

### Added

- `test/ring-count.test.mjs` (22 tests, ring-count guard) and `test/qa-boundary.test.mjs` (51 tests, boundary pins). `npm test` runs 166 tests.
- `test/qa-boundary.test.mjs` imports the real `@zakkster/lite-ring-buffer`, a declared devDependency; inside the suite it is a local symlink, like the torture devDependencies.

## [1.0.2] - 2026-12-06

### Fixed

- Quickselect was O(n^2) on duplicate-heavy windows (constant, a few discrete levels): the Hoare partition scans now stop on equal elements, so such windows stay linear. Read-count gate (`test/quickselect.test.mjs`, n = 4096, p01 then p99 on one array): constant 8.03n, sorted 4.04n, reverse 5.04n, levels16 6.22n, uniform 5.10n, frametime 5.47n reads; 1.0.1 aborts the gate at 20n on constant and levels16.
- `compute()` allocated 32 B per call on fractional-valued windows (two 16 B HeapNumbers from the keyed store `out[key] = value`) and `quantile()` 16 B. Both, with the default key, now read at the empty-loop floor (0.09-0.15 B/op; torture: 24 retained-bytes lanes worst under the 1 B/op budget, 24 GC-census lanes 0 major / 0 minor GCs).
- `quantile(rb, p, out, key)` fails closed on an invalid p: NaN or any non-number p now writes NaN to `out[key]` (default key `out.quantile`), also on an empty window, without reading the ring. 1.0.1 wrote `undefined` (NaN, undefined, strings) or 0 (empty window), and coerced null / booleans / numeric strings. Gate: `test/quantile-p.test.mjs`.
- `quantile()` with p = -0 clamps to index 0; 1.0.1 computed a -0 index (a non-Smi double; pinned by test P8). The value returned is unchanged.
- Zero sign: on windows mixing -0 and +0, a zero quantile may carry the other sign than in 1.0.1 (accepted; the values compare equal).

### Changed

- `_calcQuantile` now returns the selected index; callers read `scratchpad[idx]`. Anyone forking `_calcQuantile` must follow that contract.
- `quantile()` with a custom key: 0 B/op while it is the only custom key in the process; once 2 or more distinct custom keys have been used, each custom-key call allocates one 16 B HeapNumber. Use the default key and read `out.quantile` for zero allocation.
- `test/quantile-p.test.mjs` is added to `npm test`.
- Test tooling: the old third-party test runner is dropped; tests run on `node:test` only.
- README and llms.txt claims rewritten to measured, tiered statements (the old unmeasured average-case, timing-budget and heap-growth claims are gone).

### Added

- Gates: `test/quickselect.test.mjs` (read counts), `test/parity.test.mjs` (parity against a golden cut from 1.0.1), `test/hygiene.test.mjs` (ASCII, bytes/op, retention), `test/quantile-p.test.mjs` (invalid-p, clamp and copyTo-spy cases); `npm test` runs 93 tests.
- `npm run torture`: lite-leak retention and lite-gc-profiler retained-bytes and GC-census lanes with must-fail controls; `npm run verify` = test + torture.
- `npm run bench` (`bench/bench.mjs`, not shipped): selector benchmark; README Benchmark section. Speed numbers (README Benchmark) come from one quiet-host run, 2026-12-06 (REPORTED, not gated).
- `bench/readme-gate.mjs` (`prepublishOnly`): blocks publish while the benchmark docs still hold the pending-run marker or lack a provenance line.

### Known limitation

- Not adversary-safe: an input built against median-of-three still costs O(n^2) (bench self-check: 1030 reads per element at n = 4096, 262 at n = 1024). An introselect guard is an open ROADMAP item.
