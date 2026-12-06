# Changelog

Versions up to 1.0.1 predate this changelog.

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
