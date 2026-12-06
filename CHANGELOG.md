# Changelog

Versions up to 1.0.1 predate this changelog.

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
