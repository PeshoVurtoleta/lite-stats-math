# lite-stats-math -- ROADMAP

Created 2026-12-04 (from the LiteUtils main session, on the maintainer's request) to hold the quickselect item
below. Not shipped (package.json `files` is an explicit list without it). Current release: 1.0.2 (721d574, published 2026-12-06). 1.0.3: release prepared 2026-12-06 (fix commit 86b5d39); rulings R10-R15 and D1 in section 3.

## 1. Quickselect: fix the O(n^2) duplicate case (next patch, 1.0.2)

### Status (2026-12-06)
Landed at 70d829a ("fix: linear quickselect on duplicates, zero-alloc quantile stores"). 1.0.2 = proposal 2 (Hoare,
median-of-three, unguarded) + the A-5 keyed-store fix + R8 / R8b / R9. Measured (CHANGELOG [Unreleased]): compute() 32 B/op and
quantile() 16 B/op on fractional windows in 1.0.1 -> default-key paths read at the empty-loop floor; custom keys box
16 B/call once >= 2 distinct custom keys are used (documented). Unit-plan items 1-5 and 9 DONE (bench landed,
FR_GUARD dropped per R7); item 6 dropped; item 7 (introselect guard) OPEN; item 8 DONE (RUN-20261206T061726Z).
Maintainer rulings 2026-12-06:
- R1: vitest -> node:test (1:1 port; the 50 ms timing case replaced by the read-count gate).
- R2: torture devDeps (lite-gc-profiler, lite-leak) via local suite symlinks in node_modules.
- R3: the release HOLDS until the quiet-host bench fills the README speed cells (bench/readme-gate.mjs in prepublishOnly).
- R4: -0/+0 zero-sign diffs vs 1.0.1 accepted (CHANGELOG line).
- R5: void-return only if boxing is proven -> not triggered.
- R6: the keyed-store box is fixed in 1.0.2 (A-5).
- R7: FR_GUARD bench column dropped (near-verbatim outside code); FR_GUARD is named as declined, not benchmarked.
- R8: quantile() with p = NaN writes NaN to the output (fail closed; 1.0.1 wrote undefined on a non-empty window and 0
  on an empty one) -- in 1.0.2.
- R8b: quantile() with any non-number p (typeof p !== 'number') also writes NaN, checked before copyTo, also on an empty window.
- R9: the clamp is `p <= 0` so p = -0 gives a +0 index (1.0.1 gave -0); pinned by quantile-p P8, not by a bytes/op lane (it passed on the old builds).

### Defect (deterministic, in 1.0.1)
StatsMath.js:152-172 `_partition` is a Lomuto partition with `arr[j] <= pivot`. On a window where many samples
equal the pivot, every equal element goes left, the pivot lands at `right`, and each pass removes ONE element:
O(n^2). Telemetry windows hit this often: vsync-locked frame times, quantized sensors, idle counters, a constant
reading. Measured: a constant window of n = 4096 costs ~7.2 ms per compute() quantile pair, vs ~10 us for a
duplicate-safe partition (table below). Median-of-three (lines 153-156) protects sorted input only, not duplicates.

### Candidates measured (2026-12-04, PRELIMINARY: one host, quiet-lock QUIET)
Provenance: Apple M4 Pro, node v26.8.2, load1 1.56-1.61 (baseline 1.34), quiet-lock run, K = 9 interleaved rounds
(order reversed on odd rounds), median ns per op + IQR; one op = copy the window into a Float32Array scratchpad,
select the p01 index, then the p99 index (what compute() does). Oracle first: every candidate matched the
sorted-copy answer on all 6 datasets at both sizes, else the run was void. A/A twin: NEW2 is a byte-identical
copy of NEW and reads within IQR of NEW in every row. Scripts + raw logs: .handoff/research/quickselect/
(bench2.mjs, RESULTS-4way.txt; bench.mjs / RESULTS-3way.txt = the first run without HOARE).
- OLD = 1.0.1 (Lomuto `<=` + median-of-three).
- NEW = the maintainer's proposal (median-of-three + 3-way Dutch National Flag partition, returns the pivot when
  k lands in the equal band).
- HOARE = median-of-three + Hoare partition whose scans STOP on elements equal to the pivot (`while (a[i] < p)`
  / `while (a[j] > p)`, swap, i++ / j--); recurse into [left, j] or [i, right]; k strictly between -> arr[k].

n = 4096, ns per op (OLD / NEW / HOARE), speedup vs OLD:
| dataset   | OLD       | NEW     | HOARE  | NEW vs OLD | HOARE vs OLD |
|-----------|-----------|---------|--------|------------|--------------|
| uniform   | 14,153    | 21,104  | 11,165 | 0.67x      | 1.27x        |
| sorted    | 10,824    | 91,996  | 8,360  | 0.12x      | 1.29x        |
| reverse   | 19,342    | 158,163 | 9,214  | 0.12x      | 2.10x        |
| constant  | 7,214,192 | 6,258   | 10,258 | 1153x      | 703x         |
| levels16  | 52,342    | 17,904  | 14,061 | 2.92x      | 3.72x        |
| frametime | 14,147    | 16,065  | 10,122 | 0.88x      | 1.40x        |
(levels16 = 16 distinct values; frametime = 16.67 +- 0.5 ms rounded to 0.01. n = 1024 shows the same ordering:
NEW 0.71x / 0.21x / 0.23x on uniform / sorted / reverse; HOARE 1.26x / 1.26x / 2.08x; RESULTS-4way.txt.)

### Reading
- NEW fixes the duplicate defect (O(n) on constant windows) but is SLOWER than 1.0.1 on distinct data (0.67x
  uniform, 0.88x frametime) and much slower on sorted / reverse windows (0.12x at n = 4096, and superlinear:
  ~7x time for 4x n). Likely cause (not proven): the `v > pivot` swaps to `gt` reverse the upper part, so the
  next median-of-three sees a poor sample. A monotone window (a ramp, a warming-up metric) is realistic here.
- HOARE fixes the duplicate defect (linear on constant: 2.8 us at 1024, 10.3 us at 4096) AND beats 1.0.1 on
  every dataset. NEW is ~1.6x faster than HOARE only on the all-constant window, where both are already
  ~700-1150x faster than 1.0.1.
- Round-2 lead: a Hoare partition; NEW measured and declined (sorted / reverse regression). Superseded by
  round 3 below.

### Round 3 (2026-12-04): the maintainer's Hoare proposal (proposal 2) and the inlining question
Proposal 2 = `_quickSelect` loop `if (k <= j) right = j; else left = j + 1;` over a separate `_partition` method:
median-of-three, then a sentinel-guarded Hoare loop (`do { i++ } while (a[i] < p); do { j-- } while (a[j] > p);
if (i >= j) return j; swap`) starting at i = left, j = right. The median-of-three leaves a[left] <= p <= a[right],
so both scans stop inside the range without bounds checks, and the returned j satisfies left <= j < right (both
sides strictly shrink; constant windows split in the middle, O(n)).
Same provenance as round 2 (M4 Pro, node v26.8.2, quiet-lock QUIET load1 1.87-1.95, K = 9 interleaved, median).
Oracle: 6 datasets x k in {p01, p99, 0, n-1, n/2}, plus n = 2..40 x 50 random 4-level arrays x EVERY k: all 5
candidates exact. Scripts + logs: .handoff/research/quickselect/bench3.mjs, RESULTS-round3.txt.
METHOD = proposal 2 as written (class, this._partition call); METHOD2 = identical copy (A/A); INLINE = the same
logic hand-inlined; HOARE1 = round 2's HOARE.

n = 4096, ns per op:
| dataset   | OLD       | HOARE1 | METHOD | METHOD2 (A/A) | INLINE | OLD / METHOD | METHOD / INLINE |
|-----------|-----------|--------|--------|---------------|--------|--------------|-----------------|
| uniform   | 12,363    | 9,655  | 9,150  | 9,206         | 9,129  | 1.35x        | 1.00x           |
| sorted    | 11,187    | 8,900  | 9,971  | 9,813         | 9,935  | 1.12x        | 1.00x           |
| reverse   | 20,520    | 9,469  | 9,868  | 9,816         | 9,764  | 2.08x        | 1.01x           |
| constant  | 7,438,142 | 11,942 | 9,350  | 9,525         | 9,308  | 796x         | 1.00x           |
| levels16  | 51,610    | 11,395 | 10,911 | 10,940        | 11,135 | 4.73x        | 0.98x           |
| frametime | 18,547    | 13,234 | 12,835 | 12,867        | 12,809 | 1.44x        | 1.00x           |
(n = 1024: OLD / METHOD 1.14x-187x; METHOD / INLINE 0.99x-1.05x.)
- Proposal 2 beats 1.0.1 on every dataset and ties HOARE1 (within ~10% either way: ~11% slower on sorted,
  ~22% faster on constant). It is the simpler code (no equal-band exit), so it is the pick.
- Inlining `_partition` by hand buys nothing: METHOD / INLINE = 0.98x-1.05x, inside the A/A spread. Reason,
  from `node --trace-turbo-inlining` (inlining-trace.txt): TurboFan inlines `_partition` (bytecode size 217)
  into `_quickSelect` on its own ("Inlining ... _partition into ... _quickSelect"); the call is gone in the
  optimized code. Keep the two-method shape (readable, testable). This holds while `_partition` stays small
  and monomorphic: a much larger body (over TurboFan's inlining budget) or several receiver shapes could stop it.
- Why not sort (bench4.mjs, RESULTS-sort-vs-select.txt, uniform data): Float32Array.prototype.sort() + two reads
  costs 4.8x (n = 64), 5.6x (1024), 9.1x (4096), 5.8x (65536) the time of two Hoare selects.
- Decision lead (maintainer's call): adopt proposal 2 verbatim.

### Round 4 (2026-12-04, PRELIMINARY host): ninther, Bentley-McIlroy, median of medians, Floyd-Rivest
Maintainer question 2026-12-04: can Tukey's ninther, Bentley-McIlroy, median of medians or Kiwiel's Floyd-Rivest
refinements improve stats-math? Script: .handoff/research/quickselect/bench5.mjs (columns OLD, P2,
P2B A/A, NINTHER, BM, FR, FRT, SHARED, SHAREDFR, INTRO, MOM, SLOW must-fail control; datasets of rounds 2-3 + m3killer
= McIlroy's antiqsort adversary against P2; oracle first; n = 1024 / 4096 / 65536). Expectations (NOMINAL, from
expected-comparison counts, not measured): compute() selects p01 / p99, not the median. For an extreme quantile even a
perfect median pivot costs ~2n comparisons vs ~2.1n for a random one, so ninther / median-of-medians pivots can save
at most ~5%; Floyd-Rivest (pivot sampled near k) costs ~n + min(k, n - k) = ~1.01n per extreme select, up to ~2x
fewer comparisons; a shared first partition for the pair is ~3n vs ~4n. Bentley-McIlroy only pays on duplicate-heavy
windows. Kiwiel (arXiv cs/0204033, cs/0401003, cs/0312055): plain bipartitioning can do poorly inside Select with
equal keys; ternary / quintary partitions fix it -> FRT column. Median of medians as the primary method: expected
several times slower; as an introselect fallback only (item 7).
Column notes: FR = Floyd-Rivest SELECT (sample recursion when the range > 600, two-way partition whose scans stop on
equal keys); FRT = the same sampling + a bounds-checked Bentley-McIlroy ternary partition (Kiwiel's range-check-free
ternary NOT reproduced); SHARED = P2 partitions until one j separates the two targets, then P2 on each side;
SHAREDFR = that split + FR on each side; INTRO = P2 with a 2 * bitlen(n) partition budget, then median-of-medians
pivots; MOM = pure BFPRT (groups of 5).

Run: quiet-lock run (host PRELIMINARY: load1 2.65-2.79, baseline 1.34; the ia-140-s12 burst session was starting,
no other timed run), Apple M4 Pro, node v26.8.2, K = 9 interleaved rounds, median ns per op (copy + p01 + p99).
Self-checks: oracle OK at every n (7 datasets x 6 k pairs x every column, small n 2..40 x every k1 <= k2); SLOW
must-fail control 1.94x-3.48x at every n and dataset (all pass the 1.5x rule); A/A P2B / P2 within 0.96-1.04 at
n = 1024 / 4096, but 0.75-1.33 on uniform / levels16 at n = 65536 (those two n = 65536 rows are NOISY).
Raw log: .handoff/research/quickselect/RESULTS-round4.txt.

n = 4096, P2 / column (> 1 = faster than proposal 2; P2 itself in ns per op):
| dataset   | P2 ns     | NINTHER | BM    | MOM   | INTRO | FR    | FRT   | SHARED | SHAREDFR |
|-----------|-----------|---------|-------|-------|-------|-------|-------|--------|----------|
| uniform   | 8,629     | 0.81x   | 0.61x | 0.09x | 0.80x | 1.80x | 0.98x | 1.90x  | 1.55x    |
| sorted    | 6,487     | 1.02x   | 0.60x | 0.10x | 0.63x | 2.44x | 1.16x | 1.30x  | 2.18x    |
| reverse   | 6,939     | 0.97x   | 0.63x | 0.10x | 0.66x | 1.65x | 0.38x | 1.33x  | 2.02x    |
| constant  | 7,817     | 1.00x   | 1.07x | 0.19x | 0.79x | 0.69x | 0.99x | 1.41x  | 1.02x    |
| levels16  | 11,093    | 1.06x   | 0.59x | 0.13x | 0.80x | 1.83x | 1.32x | 1.46x  | 1.67x    |
| frametime | 8,932     | 0.92x   | 0.68x | 0.10x | 0.85x | 1.79x | 1.02x | 1.14x  | 1.30x    |
| m3killer  | 1,197,479 | 136.7x  | 0.52x | 15.3x | 15.2x | 340x  | 178x  | 42.2x  | 47.0x    |
n = 1024: the same ordering (FR 1.14x-2.24x except constant 0.70x; SHARED 1.29x-1.63x; NINTHER 0.75x-0.98x; BM
0.60x-1.03x; MOM 0.11x-0.18x). n = 65536 (quiet rows only): FR 1.31x-4.11x, SHAREDFR 1.10x-2.52x, SHARED 0.83x-1.41x.
m3killer: the adversary drove P2's pair op to 1026 comparisons per element at n = 4096 (258 at 1024): quadratic,
1.2 ms per op vs 8.6 us on uniform. It is built against P2's median-of-three, so any other pivot rule escapes it;
the column shows P2 is attackable, not that the others are safe (FR's deterministic sample can be attacked too).

Reading:
- Ninther: no gain (0.75x-1.06x), as expected for extreme quantiles. Declined.
- Bentley-McIlroy: 0.6x on every dataset except all-constant (1.03x-1.14x). Declined.
- Median of medians as the method: 5-11x slower. Declined. As an introselect fallback: it bounds the killer (1.2 ms
  -> 79 us at 4096), but this INTRO costs 10-37% on normal data (more than "one counter": the 2 * bitlen(n) budget
  or the extra call layer; not diagnosed). Item 7 stays open with a different budget design.
- Floyd-Rivest: the real win, 1.65x-2.44x at n = 4096 on every dataset except all-constant (0.69x, still linear at
  11 us), bigger at n = 65536. Kiwiel's equal-key point did not show here: FR's stop-on-equal scans handle levels16 /
  frametime well, and the bounds-checked ternary (FRT) loses on reverse (0.38x).
- SHARED (one shared first partition, then P2 on each side): 1.14x-1.90x at n <= 4096, tiny diff from proposal 2,
  rough B/op lane 0.2. Loses at n = 65536 (0.83x-0.88x).
- ALLOCATION NOT CLEARED: the rough heapUsed lane read P2 1.7, SHARED 0.2, but FR 65-194, FRT 64-194, SHAREDFR
  32-160, BM 34, INTRO 16-32, MOM 139-671 B per op. Possible causes: boxed doubles in FR's sampling step
  (Math.log / exp / sqrt), tier-up garbage, recursion frames. Not diagnosed. Under the zero-GC law, FR / SHAREDFR
  cannot be adopted until a proper GC-count lane (lite-gc-profiler or --trace-gc over 1e5+ ops after warm-up)
  shows zero.
- Decision lead (maintainer's call): ship proposal 2 now (1.0.2 unit plan below, unchanged). A follow-up minor
  (round 5, research): FR or SHAREDFR with (a) a zero-GC proof, (b) a quiet `run --strict` A/B, (c) an
  all-constant regression check (0.69x), (d) a decision on the worst-case bound (item 7). SHARED is the cheap
  fallback if FR fails (a).

### Data-quality correction (2026-12-04, applies to rounds 2-5)
Every benchmark script of rounds 2-5 draws its "random" data from the float-multiply LCG
`seed = (seed * 1103515245 + 12345) >>> 0` (no Math.imul). The product exceeds 2^53, so low bits are lost. The
independent round-5 review measured cycle lengths of 419 and 6063 for the seeds it checked (12345, the seed of
rounds 3-4, gives 6063) and found the low 3 bits never set. Consequences: at n <= 4096 a "uniform" window is one
stretch of that cycle (distinct values, fine for these rows); at n = 65536 the data repeats (at most a few
thousand distinct values), so every n = 65536 "uniform" / "levels16" / "frametime" timing in rounds 4 and 5 ran on
periodic input. Read counts at 65536 match a true uniform (reviewer's xorshift probe: P2 6.14 vs 6.28, FR_GUARD 2.67
vs 2.65 reads per element); the timings on a true uniform are UNVERIFIED. Every future bench uses an integer PRNG
(Math.imul LCG or xorshift) and records its seed.

### Round 5 (2026-12-04, neon / Antigravity; independent Opus review: NOT SUPPORTED as recommended)
Drop: .handoff/research/neon/ (INTAKE.md pre-registration sha 7ed8f64b logged 05:27Z before the first run 06:25Z;
INTAKE-ADDENDUM-1.md; REPORT.md; scripts, drivers, logs/<batch>/manifest.txt). Review (saved verbatim):
.handoff/research/neon-review/REVIEW-OPUS-R5.md + probes/. Provenance: Apple M4 Pro, node v26.8.2 only, quiet-lock;
batches QUIET at START only (pair batch load1 1.66, split batch 2.24, baseline 1.34); several later logs ran at
load1 2.35-2.79 (NOISY); K = 11 interleaved rounds, median ns per op; A/A twin 0.965-1.053; SLOW control 1.95-2.21.
All numbers below are REPORTED tier. Every script sha in every manifest matches the file (reviewer CONFIRMED).
Candidates: P2 (proposal 2), SHARED / SHARED_G (shared first partition, +guard), FR_VOID / FR_HYB / FR_HYBEQ
(void-returning Floyd-Rivest, + P2 finisher for ranges <= 600, + post-partition equal-band shrink), FR_GUARD
(FR_HYBEQ + 8n work budget -> cold void 3-way-DNF median-of-medians), SHAREDFR, P2_WORK / P2_STALL (guards on P2),
BFPRT_VOID, FR_SPLIT / FR_SPAIR (round-5 addendum: FR body split out; pair version uses SHARED_G at n <= 600).

n = 4096, pair (p01 + p99), P2 / column (> 1 = faster than P2):
| dataset     | P2 ns     | SHARED | SHARED_G | FR_HYBEQ | FR_GUARD | SHAREDFR | P2_WORK |
|-------------|-----------|--------|----------|----------|----------|----------|---------|
| uniform     | 11,580    | 2.01x  | 2.03x    | 2.26x    | 2.24x    | 1.73x    | 0.97x   |
| sorted      | 6,710     | 0.86x  | 0.85x    | 2.37x    | 2.26x    | 1.64x    | 0.66x   |
| reverse     | 6,886     | 1.29x  | 1.11x    | 1.54x    | 1.52x    | 1.91x    | 0.99x   |
| constant    | 7,342     | 1.24x  | 1.15x    | 1.03x    | 1.03x    | 1.27x    | 0.92x   |
| nearlyConst | 8,221     | 1.28x  | 1.18x    | 0.69x    | 0.70x    | 1.01x    | 0.95x   |
| levels16    | 10,936    | 1.41x  | 1.33x    | 1.86x    | 1.82x    | 1.66x    | 0.96x   |
| frametime   | 8,702     | 1.11x  | 1.07x    | 1.55x    | 1.55x    | 1.33x    | 0.95x   |
| m3killer    | 1,154,194 | 38.6x  | 12.1x    | 338x     | 321x     | 43.6x    | 22.1x   |
(nearlyConst = 99.5% one value + 0.5% spikes on both sides. Cells sampled by the reviewer matched the logs.)
Small windows, FR_GUARD vs P2: n = 64 0.74x-0.91x, n = 512 0.66x-0.87x. FR_SPAIR: n = 64 0.98x-1.22x, n = 512
1.19x-1.57x, but ~10-12% behind FR_GUARD at n = 1024-4096; its nearlyConst at n >= 1024 was never measured.
n = 65536 (periodic input, see correction): FR_GUARD 8.78x uniform, 4.10x levels16, 3.32x frametime, 0.84x
nearlyConst. End-to-end compute() at 4096: FR_GUARD 1.70x uniform, 0.75x nearlyConst.

Facts that hold (reviewer CONFIRMED):
- ZERO-GC MECHANISM FOUND. Round 4's 65-194 B per op on FR was HeapNumber boxing: a function that is not inlined and
  returns a fractional double allocates a 16-byte HeapNumber per return. Controls: FR_RET (returns a[k]) reads
  64.0 B/op on fractional input and 0.0000-0.0328 B/op on integer input, same code (the reviewer's integer control);
  FR_RET and FR_VOID differ only by `return a[k];`. Void-returning selectors (caller reads arr[k]) read 0.0000-0.05
  B/op in alloc-per-op (--max 0.1 PASS) at n = 1024 / 4096, also on m3killer / frkiller. allocation-diff --zero
  (v3, warmed) reads ZERO for P2, FR_SPLIT, FR_SPLIT on frkiller, SHARED_G and compute() with FR_SPAIR. NOT proven:
  allocation-diff ZERO for FR_GUARD itself (v1 / v2 read NONZERO, P2 too, likely a harness artifact; v3 not run on
  it); node 22 / 24 (only v26.8.2 ran).
- The 8n work budget + cold void 3-way-DNF median-of-medians is worst-case linear with duplicates. On FR its
  normal-path median cost is ~+0.5% vs FR_HYBEQ (sorted at 4096: +4.7%). An antiqsort built against FR_GUARD itself
  (reviewer) drives it to 20.35 / 29.27 / 31.55 / 35.04 reads per element at n = 1024 / 4096 / 16384 / 65536:
  bounded, ~11x typical work, 2.7x worse than the drop's frkiller showed. On P2 the same guard costs too much
  (P2_WORK sorted 0.66x at 4096).
- The equal-band shrink fixes all-constant (5.11 vs P2 7.80 reads per element; 0.99x-1.31x).
- `if (min === max)` in compute() (min / max are already computed): 3.03x-3.05x on all-constant windows, 1.00x
  elsewhere (measured at NOISY-grade load).
- FR_GUARD is correct: drop oracle + reviewer's exhaustive-k run (43,449 selects, n = 601..2500, 0 mismatches).
Claims that do NOT hold:
- "Adopt FR_GUARD": fails the drop's own pre-registered criterion 3 (no material regression at n = 64 / 512 or on
  constant / nearlyConst) and criterion 1 (no allocation-diff ZERO on FR_GUARD). Under the matrix as written the
  outcome is "keep P2".
- "0 / 2,000 false triggers on random inputs": the seeds give ~420-430 distinct arrays, mostly rotations of one
  period-419 sequence (correction above).
- "branch prediction" as the cause of the >2x speedup: no counter data; fewer reads alone explain 1.6x at 4096.
- Guard cost "0.0%-1.5%": sorted at 4096 is +4.7%. Proposed gate `reads/N < 30` sits below the fallback's own
  cost (BFPRT 30.7-35.0, own-adversary 29.3-35.0): it would fail on legitimate fallback paths.
- Oracle: compares with `!==`, so -0 / +0 has no teeth (P2 and FR_GUARD return the other-signed zero on ~350 of
  700 k values; cosmetic, not a regression).
- Decision lead (maintainer's call): 1.0.2 = proposal 2 as planned. A Floyd-Rivest minor needs a pre-registered
  round 6: integer PRNG; a fix for nearlyConst and n <= 512 measured on the exact shipping candidate;
  allocation-diff v3 ZERO on that candidate; node 22 / 24 / 26; an antiqsort built against that candidate; a
  release-time statistical gate for any speed claim. Independent of FR: the void-return rule (P2 already reads 0
  B/op because it is inlined) and the `min === max` shortcut.

### Unit plan (one coder batch + review; the suite pipeline applies)
1. FREEZE the before build: `git show 23cddb4:StatsMath.js` -> .handoff/frozen/StatsMath-e043467.js (same StatsMath.js bytes as 23cddb4) (sha256 f587a2cc; copy now in .handoff/archive/1.0.2/frozen/). DONE (1.0.2)
2. Replace `_partition` / `_quickSelect` (StatsMath.js:141-172) with proposal 2 (round 3); keep the precondition
   comment (no NaN after compaction; left <= k <= right) and the median-of-three. Zero allocation unchanged.
   Do not hand-inline `_partition` (round 3: no gain; TurboFan inlines it). DONE (1.0.2)
3. Deterministic gate that FAILS on 23cddb4: count element reads during `_quickSelect` on a constant window
   (plain Array behind a Proxy counting `get` on index keys; n = 4096): HOARE ~ a few x n, OLD ~ n^2 / 2. Assert
   reads < 20 * n; revert check against the frozen build must go red. Same gate on sorted, reverse, levels16.
   Add the post-condition row: for random small arrays (n = 2..40, every k), `_partition` returns j with
   left <= j < right, arr[left..j] <= pivot and arr[j+1..right] >= pivot. DONE (1.0.2)
4. Oracle rows: p01 / p50 / p99 vs a sorted copy on uniform, sorted, reverse, constant, levels16, frametime,
   +-Infinity, -0 / 0 mixes, n = 9 (first quickselect size) and n = 8 (insertion-sort edge). DONE (1.0.2)
5. Parity: every existing quantile test unchanged; CHANGELOG [Unreleased] "Fixed: quantile O(n^2) on windows
   with many equal samples"; README / llms.txt claims checked by a sweeper. DONE (1.0.2)
6. DROPPED (2026-12-04): running the p99 select on [idx01, count-1] trims only ~1% of the range (expected gain
   ~1%, nominal). Replaced by the round-4 candidates below (shared first partition, Floyd-Rivest).
7. Worst-case guard (introselect), OPEN after round 5: proposal 2 is O(n^2) on inputs built against
   median-of-three (m3killer: ~1019-1026 reads / comparisons per element, 1.15-1.2 ms per op at n = 4096). Round 4's
   INTRO cost 10-37%; round 5's guards on P2 cost up to 34% (P2_WORK / P2_STALL sorted 0.66x / 0.65x at 4096). The
   guard design that holds (round 5): 8n work budget -> cold, void, 3-way-DNF median-of-medians; cheap on the FR
   path only. Not part of the 1.0.2 fix: 1.0.2 ships P2 unguarded unless the maintainer rules otherwise. OPEN
8. Speed numbers enter README / CHANGELOG only from a quiet-lock `run --strict` A/B of THIS cycle (interleaved,
   K rounds, must-fail SLOW control, integer PRNG); otherwise worded "expected".
9. Benchmark + README (maintainer request 2026-12-04): a small `bench/` script (not in `files[]`) that reuses the
   research candidates and controls (oracle first, A/A twin, must-fail SLOW lane, integer PRNG); a README benchmark
   section that shows EVERY candidate with its losses, facts and numbers only, led by the zero-GC result (0 B/op for
   the shipped code plus the 64 B/op boxing control that proves the gate bites). The zero-GC headline is gated by a
   deterministic allocation test in the repo and describes only shipped code. README numbers come only from this
   cycle's quiet `run --strict` of that bench, with provenance (date, host, load, node, run count), REPORTED tier.
   RULED (maintainer, 2026-12-04): bundle with the 1.0.2 proposal-2 fix. Scheduling (maintainer, 2026-12-04): after
   the weekly usage reset on Saturday 2026-12-05, LiteUtils 1.4.0 development has the highest priority; this 1.0.2
   unit waits behind it. DONE (1.0.2: bench/ landed; README speed cells filled from RUN-20261206T061726Z)

## 2. Suite-law gaps seen while reading (not in scope of item 1; each needs its own decision)
- Tests run on vitest (package.json devDependencies, `"test": "vitest run"`); suite law is `node:test` only. DONE in 1.0.2 (node:test, R1).
- StatsMath.test.js:127-135 gates a timing claim with a fixed threshold (`elapsed < 50` ms) inside the
  deterministic suite: a STATISTICAL claim in the wrong tier. Item 1's read-count gate can replace it.
  DONE in 1.0.2 (removed; read-count gate).
- No torture harness (test/torture.mjs with lite-leak + lite-gc-profiler) and no CHANGELOG.md in the tree.
  DONE in 1.0.2 (test/torture.mjs, CHANGELOG.md).
- .gitignore with `/.handoff/`: DONE (c21269e).
- StatsMath.js has non-ASCII characters on lines 5, 11, 29, 85, 93, 121 and 151 (suite law: ASCII-only source;
  found by the round-5 review). Fix in the same unit that touches the file. DONE in 1.0.2.

---

## 3. 1.0.3: qa boundary rulings (2026-12-06)

- R10: a ring count above the scratchpad capacity throws `RangeError` (1.0.2 read past the copy on a non-checking ring).
- R11: an invalid ring count throws `RangeError`.
- R12: a window mixing +Infinity and -Infinity gives avg NaN; documented, no code change.
- R13: a `'__proto__'` quantile key is not stored on an `out` that inherits from Object.prototype (a null-prototype `out` gets an own key); documented, no code change.
- R14: the strict integer guard is kept over R11's literal form: it rejects "3", 2.5, null and true; -0 = empty window; BigInt / Symbol count -> `TypeError`.
- R15: `test/qa-boundary.test.mjs` uses the real `@zakkster/lite-ring-buffer` via a local suite symlink.
- Decision (e): after `destroy()`, a call that reads the ring throws `TypeError`.
- D1 (2026-12-06): 1.0.3 ships without a re-bench. The README / llms.txt speed cells stay the numbers measured on the 1.0.2 build (sha256 e2d21cc5), labelled as such; a quiet `run --strict` re-bench on the 1.0.3 build (section 1, item 8) stays deferred.
- Item 7 (introselect guard, section 1) stays OPEN pending a research burst.
