# lite-stats-math -- ROADMAP

Created 2026-12-04 (from the LiteUtils main session, on the maintainer's request) to hold the quickselect item
below. Not shipped (package.json `files` is an explicit list without it). Current release: 1.0.6 (826fe2e, published 2026-12-10 on the maintainer's word; adds test/zero-sign.test.mjs, no source change). Earlier: 1.0.5 (ea83404, 2026-12-10; capacity refusal above 2^31, see CHANGELOG), 1.0.4 (ccaecbd, published 2026-12-08; it ships the item 7 guard), 1.0.3 (bc73d75, published 2026-12-06; fix commit 86b5d39); rulings R10-R15, D1 and Q1 in section 3. Item 7 (worst-case guard): RULED 2026-12-07, implemented 2026-12-07 (planned in .handoff/archive/1.0.4/PLAN-1.0.4-item7.md; code + tests a24cca4, docs c4be592; the bench control, the bench self-check change and bench/release-check.mjs are the 1.0.4 cycle's bench unit); Q7-12 RULED 2026-12-08 (third waiver: the release check reports saw2 and tri2 at n = 1024 and no longer gates them); R1 (the ONE release-gating run of bench/release-check.mjs) ran once on 2026-12-08, "VERDICT: PASS (exit 0)": 65 of the 84 gated rows judged and none of them flagged, 19 demoted as noisy and not judged ("R1 result" below); README / CHANGELOG state the result (9bd2b54; the A11 (4) doc step); released as 1.0.4 (ccaecbd, published 2026-12-08 on the maintainer's word); item 7 is CLOSED for 1.0.4 (section 1, "Item 7 research (2026-12-06 / 07)"). Item 10 (pivot boost; section 1, unit plan item 10): research rung R8 RAN 2026-12-08 (no boost form is ready for a planner); Q10-1 .. Q10-3 RULED 2026-12-08, all (a): held for one cause rung, R9 (research only); R9a (the cost half of R9) RAN 2026-12-08 (no form clean on both lanes; cause of the compute() cost NOT FOUND); Q10-5 RULED 2026-12-09, (b): one more rung, R9c, the size threshold (research only); R9c RAN 2026-12-09 (threshold on compute(): added `_quickSelect` size is free up to 201 bytecodes and costs at 213; on quantile(0.5) no column clean); Q10-6 RULED 2026-12-09, (a): R9b as rewritten (the size gate first, then the q50 instrument, then ONE strict run; research only); R9b RAN 2026-12-09 (no form at or under 201 bytecodes clean on both lanes: all five timed forms CLEAN on compute(), KILL on quantile(0.5)); Q10-7 RULED 2026-12-09, (a): item 10 DECLINED (closed; no planner pass, no source edit). F1 of the item 7 qa (D2 in section 1) RULED Q-MW1 (a) 2026-12-10 and fixed (the cap unit, 39c3418, shipped with its docs in 1.0.5, maintainer ruling 2026-12-10 "Wait for the cap (Recommended)"). Item 11 (adaptive select for p01 / p99; section 1, research/adaptive-select.md): three timing runs, DECLINED 2026-12-22 (Q-AQ8 (a);
LEDGER #65). Open, none scheduled: D1's deferred re-bench, retargeted 2026-12-10 to the current shipped build (section 3; section 1, item 8; changing windows proposed, not ruled, see item 11). Q1's F1 / F2 doc sentences shipped in CHANGELOG [1.0.5] (32cffa7; section 3), and README / CHANGELOG [1.0.5] state that hump / valley / sawtooth windows keep 1.0.3's read cost (32cffa7). No unit-plan item of section 1 is in progress.

## 1. Quickselect: fix the O(n^2) duplicate case (shipped in 1.0.2)

### Status (2026-12-06)
Landed at 70d829a ("fix: linear quickselect on duplicates, zero-alloc quantile stores"). 1.0.2 = proposal 2 (Hoare,
median-of-three, unguarded) + the A-5 keyed-store fix + R8 / R8b / R9. Measured (CHANGELOG [1.0.2]): compute() 32 B/op and
quantile() 16 B/op on fractional windows in 1.0.1 -> default-key paths read at the empty-loop floor; custom keys box
16 B/call once >= 2 distinct custom keys are used (documented). Unit-plan items 1-5 and 9 DONE (bench landed,
FR_GUARD dropped per R7); item 6 dropped; item 7 (introselect guard) OPEN at that date (RULED 2026-12-07: "Item 7 research" below; since implemented and released in 1.0.4, see "Item 7 research" status); item 8 DONE (RUN-20261206T061726Z).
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
copy of NEW and reads within IQR of NEW in every row. Scripts + raw logs: .handoff/archive/1.0.2/research/quickselect/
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
candidates exact. Scripts + logs: .handoff/archive/1.0.2/research/quickselect/bench3.mjs, RESULTS-round3.txt.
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
refinements improve stats-math? Script: .handoff/archive/1.0.2/research/quickselect/bench5.mjs (columns OLD, P2,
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
Raw log: .handoff/archive/1.0.2/research/quickselect/RESULTS-round4.txt.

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
Drop: .handoff/archive/1.0.2/research/neon/ (INTAKE.md pre-registration sha 7ed8f64b logged 05:27Z before the first run 06:25Z;
INTAKE-ADDENDUM-1.md; REPORT.md; scripts, drivers, logs/<batch>/manifest.txt). Review (saved verbatim):
.handoff/archive/1.0.2/research/neon-review/REVIEW-OPUS-R5.md + probes/. Provenance: Apple M4 Pro, node v26.8.2 only, quiet-lock;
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
5. Parity: every existing quantile test unchanged; CHANGELOG [1.0.2] Fixed ("Quickselect was O(n^2) on duplicate-heavy
   windows"); README / llms.txt claims checked by a sweeper. DONE (1.0.2)
6. DROPPED (2026-12-04): running the p99 select on [idx01, count-1] trims only ~1% of the range (expected gain
   ~1%, nominal). Replaced by the round-4 candidates below (shared first partition, Floyd-Rivest).
7. Worst-case guard (introselect), OPEN after round 5 (CLOSED for 1.0.4 since: the end of this item): proposal 2 is
   O(n^2) on inputs built against
   median-of-three (m3killer: ~1019-1026 reads / comparisons per element, 1.15-1.2 ms per op at n = 4096). Round 4's
   INTRO cost 10-37%; round 5's guards on P2 cost up to 34% (P2_WORK / P2_STALL sorted 0.66x / 0.65x at 4096). The
   guard design that holds (round 5): 8n work budget -> cold, void, 3-way-DNF median-of-medians; cheap on the FR
   path only. Not part of the 1.0.2 fix: 1.0.2 ships P2 unguarded unless the maintainer rules otherwise. RULED 2026-12-07 (Q7-1 .. Q7-11), implemented 2026-12-07 (planned in .handoff/archive/1.0.4/PLAN-1.0.4-item7.md; code + tests a24cca4, docs c4be592; the bench control, the bench self-check change and bench/release-check.mjs are the 1.0.4 cycle's bench unit); Q7-12 RULED 2026-12-08 (third waiver: the release check reports saw2 and tri2 at n = 1024 and no longer gates them); R1 (the ONE release-gating run of bench/release-check.mjs) ran once on 2026-12-08, "VERDICT: PASS (exit 0)": 65 of the 84 gated rows judged and none of them flagged, 19 demoted as noisy and not judged ("R1 result" below); README / CHANGELOG state the result (9bd2b54; the A11 (4) doc step); released as 1.0.4 (ccaecbd, published 2026-12-08 on the maintainer's word); item 7 is CLOSED for 1.0.4. The ruled design is the
   budget-only guard in "Item 7 research (2026-12-06 / 07)" below; the 8n budget of round 5 is not the design adopted
   (without a pivot fix it fires on hump windows, see there).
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
10. Pivot boost for hump / valley / sawtooth windows (new 2026-12-07, ruled Q7-9 (a); DECLINED 2026-12-09,
   Q10-7 (a): the end of this item). These windows keep 1.0.3's cost
   (about 1.5 * log2(n) * n at the middle quantiles); the guard of item 7 does not change it. The pivot boost (ADAPT9:
   after a split that kept > 7/8 of its range, move three triple-medians so the next median-of-three picks the
   ninther) fixes the read counts: at n = 65536, p50 reads per element 4.1 on hump, valley, sinehalf and saw2 (3.0 on
   tri2) against 1.0.3's 28.2 on hump and 24.3 on valley (DETERMINISTIC; PROPOSAL 4.2). It costs quantile(0.5) 9-38% on
   scan-heavy windows after it has fired (PRELIMINARY; 6-36% in the quiet strict run). RULED Q7-9 (a), "(a) New item,
   research first (Recommended)": its own item; research rung R8 first = pre-register an "after it fired" sequence
   with repeated blocks under `--strict`; a boost kept out of the inlined hot code in a shippable form; evidence so far
   in PROPOSAL 4.2 and 4.8 (section 1, "Item 7 research (2026-12-06 / 07)"). R8 RAN 2026-12-08: one research burst,
   no source edit, no planner pass; its PROPOSAL is .handoff/archive/item10/PROPOSAL-item10.md (gitignored). Result: no boost form is
   ready for a planner. DETERMINISTIC, all passed: the boost keeps the read counts above on the 1.0.4 base, keeps the
   1.0.4 read-count gates (the 20n rows hold; the pinned pair killer < 60n) and the fallback oracle, stays at 0
   B/op and changes no output value; it changes 2 of the 63 scratchpad digests of the parity grid
   (`test/guard.test.mjs` G4: uniform and infmix at n = 4096), so an adopted boost needs that golden re-cut.
   STATISTICAL: ONE local QUIET `--strict` run (K = 11 interleaved rounds, 3 module instances per column; a measurement
   on one host, no hosted workflow), read once by the rule fixed before the run. Lane quantile(0.5): 24 of the 35 gated
   rows judged; every form trips the kill rule -- the boost as built on 24 of 24 judged rows (7-36% slower than 1.0.4),
   the two exit-path forms on 2 and 1 of 24 (levels16 and frametime at n = 4096: 1.069 .. 1.075). Lane compute(): NO
   VERDICT (0 of 35 gated rows judged: 1.0.4's own three instances spread 6.5% .. 34.7% in every gated row). RULED
   2026-12-08 (maintainer, in chat, in their words: "Q-ids - all reccommended options - a)"; ruled on the PROPOSAL text
   at sha c7a7985c; option text = ruling text): Q10-1 = (a) "Hold for one cause rung, R9 (Recommended)": item 10 stays
   open, no planner pass. R9 is research only (no source edit), scoped by Q10-2 and read by Q10-3; it ends with a new
   PROPOSAL. If R9 finds no form that is clean on both lanes, its recommendation is to decline.; Q10-2 = (a) "Both
   questions (Recommended)": (1) the compute() cost: single-factor columns against 1.0.4 -- the detection alone with an
   exit that does nothing new (the loop's shape without a boost), 1.0.4 with `_quickSelect` padded to the candidates'
   bytecode length (size alone), and the exit forms -- with an inlining trace per column; plus why 1.0.4's own
   instances split (in R8e on one of the three pre-fire rows already), with the SLOW control on a module instance of
   its own. (2) the trigger: variants that fire less on normal windows (two bad splits in a row; 15/16 instead of 7/8;
   a larger minimum range), each first through R8b's counters and read counts (the 10n gate on hump and saw2 must still
   hold), then timed.; Q10-3 = (a) "Add a second flag for item 10's research (Recommended)": keep the 5% rule as it is;
   in addition a gated row is flagged when the candidate's FASTEST instance is more than 5% slower than the control's
   SLOWEST instance, whatever the control's spread; five control instances instead of three; per-instance ns in the
   log. Research rungs of item 10 only; the 1.0.4 release check (bench/release-check.mjs) is unchanged.
   (End of the ruling text.) Item 10 stayed open behind R9. No planner pass for it before that rung (item 10's R9; not
   item 7's run R9 of 2026-12-07) was run and ruled. R9 was split into R9a (the cost question) and R9b (the trigger
   variants). R9a RAN 2026-12-08: two research bursts (one session), no source edit, no planner pass; its PROPOSAL is
   .handoff/archive/item10/PROPOSAL-item10-v2.md (gitignored), sha256 prefix 9975cde2. STATISTICAL: ONE local QUIET `--strict` run
   (2026-12-08T23:40:44Z .. 23:43:55Z, exit 0; K = 11 interleaved rounds; five 1.0.4 control instances, three module
   instances per column; node v26.8.2; one host, one node version, one run: a measurement, no hosted workflow), read
   once by the rule fixed before the run (the 5% rule plus the second flag of Q10-3 (a)). Columns: DET_ONLY (the
   detection alone, with an exit that does nothing new), PAD_QS (1.0.4 with `_quickSelect` padded to the candidates'
   bytecode length: size alone), and the two exit-path forms A9OUT and A9SEP. Verdicts. Lane compute(): 5 of the 35
   gated rows judged (30 noisy); every column trips the kill rule: DET_ONLY on 1 row, PAD_QS on 15, A9OUT on 14, A9SEP
   on 15. Lane quantile(0.5): 11 of 35 judged (24 noisy); DET_ONLY, PAD_QS and A9OUT get NO VERDICT (no flagged row,
   too few judged rows); A9SEP trips the kill rule on 1 row (levels16 at n = 4096, 1.078). No form is clean on both
   lanes (the test of Q10-1 (a)). Pooled ratio to 1.0.4, median over the 35 gated rows: compute() 1.079 / 1.104 /
   1.105 / 1.092 (DET_ONLY / PAD_QS / A9OUT / A9SEP); quantile(0.5) 1.001 / 1.003 / 1.003 / 1.014. The cause of the
   compute() cost by the pre-registered decision table: NOT FOUND (the cost reproduces in both exit forms and in
   PAD_QS; DET_ONLY trips the kill rule on 1 row, below the table's bar of 7); mechanism not established. Why 1.0.4's
   own instances split on compute(): the R8 inference (the class shared with the SLOW control) is not confirmed;
   named instead: the compiled state differs between control instances -- the first-loaded control instance has the
   standalone `_calcQuantile` as TurboFan code, the other four as Maglev code, in every gated row. On quantile(0.5)
   the control is split too (tight in 11 of 35 rows) with no status difference and no named cause. Post hoc (not the
   rule's verdict): the two columns that hold no boost are slow on compute() too, so the cost tracks the 211 .. 214
   bytecode size class of `_quickSelect`, boost or no boost; size is not separated from those columns' history.
   RULED 2026-12-09T00:03Z (maintainer, in chat, by choosing the option in the burst's question dialog; ruled on the
   PROPOSAL text at sha 9975cde2, section 4; option text = ruling text): Q10-5 = (b) "One more rung, R9c: the size
   threshold": research only. PAD columns at four sizes between 146 and 213 bytecodes, and first a repaired instrument
   (the control's first-loaded instance and the q50 control's split, 2.4), pre-registered; ONE strict run. It answers
   whether ANY added size is free on compute(): if none is, decline; if a threshold exists, R9b runs with forms under
   it. R9b waits. (End of the ruling text.) "2.4" is section 2, item 4 of PROPOSAL-item10-v2.md (the q50 control's
   split). Item 10 stayed open behind R9c (research only; no source edit, no planner pass); R9b (the trigger variants,
   part (2) of Q10-2 (a)) waited for R9c and was to run only if R9c found a size threshold; no planner pass for item
   10 before R9c was run and ruled. R9c RAN 2026-12-09: one research burst, no source edit, no planner pass; its
   PROPOSAL is .handoff/archive/item10/PROPOSAL-item10-v3.md (gitignored), sha256 prefix c2f3d8af. Columns (DETERMINISTIC): P1 .. P5
   = 1.0.4 with a pad that can never run in `_quickSelect` (one executed compare per call), 165 / 177 / 189 / 201 /
   213 bytecodes on node v26.8.2 (1.0.4: 146); anchors from R9a: PAD_QS 213, A9SEP 211. Each P column reads 1.0.4's
   integer read count in 82 of 82 cells, pad counter 0. Instrument step (A/A, 1.0.4 bytes only): seven variants, each
   once; ONE passed the pre-registered bar (R9a's instrument + a discarded first-loaded instance + K = 21 rounds) and
   was fixed as the instrument before any candidate was timed for evidence (the pre-registered smoke had run the
   final layout at K = 3; its numbers were never read); the variants are not load-matched. STATISTICAL: ONE
   local QUIET `--strict` run (2026-12-09T02:36:14Z .. 02:44:21Z, exit 0; K = 21 interleaved rounds; five 1.0.4
   control instances, three module instances per column; node v26.8.2; one host, one node version, one run: a
   measurement, no hosted workflow), read once by the rule fixed before the run. Lane compute(): 20 of the 35 gated
   rows judged (15 noisy); P1 .. P4 CLEAN (pooled ratio to 1.0.4 1.012 / 0.983 / 0.996 / 0.980); P5 trips the kill
   rule on 16 rows (1.100), PAD_QS on 14 (1.086), A9SEP on 13 (1.079). By the pre-registered threshold table:
   THRESHOLD -- the largest free size is 201 bytecodes, the smallest size that costs is 213; no size between them was
   built. Lane quantile(0.5): 12 of 35 judged (23 noisy; a CLEAN needs 18, so no column could be CLEAN); P1 .. P4 trip
   the kill rule on the same one row (nearlyConst at n = 4096, 1.086 .. 1.088); P5 on 2 rows; PAD_QS NO VERDICT; A9SEP
   on 1 row (levels16 at n = 4096, 1.068). So no column is clean on both lanes. The forms on disk are 203, 211,
   214 and 214 bytecodes: none at or under 201. Limits: the threshold is a property of this V8 version, located
   between two columns 12 bytecodes apart; lane compute ended at load1 2.60, above the lock's NOISY bound (the lock
   labels a hold at its start); no trace, no mechanism; on the never-gated reported rows the free sizes read up to
   1.537 on compute() (post hoc). RULED 2026-12-09T02:59Z (maintainer, in chat, in their words: "a) R9b as rewritten";
   ruled on the PROPOSAL text at sha c2f3d8af, section 5; option text = ruling text): Q10-6 = (a) "R9b as rewritten:
   the size gate first, then the q50 instrument, then ONE strict run (Recommended)": research only. Step 0,
   deterministic: the trigger variants of Q10-2 (a) part (2) (two bad splits in a row; 15/16 instead of 7/8; a larger
   minimum range) and the exit forms are built so that `_quickSelect` is at most 201 bytecodes on node v26.8.2; every
   length is logged; a form above 201 is not timed; if no form is at or under 201, R9b stops there and recommends
   decline. Step 1, deterministic: R8b's counters and read counts (the 10n gate on hump and saw2 at 4096 and 65536
   must hold; levels16 and frametime at n = 4096 must stop firing at p50), oracle, 0 B/op. Step 2: an A/A step (SHIP
   bytes only) that fixes, before any form is timed, how lane quantile(0.5) reaches 18 judged rows in the final
   layout; if no variant does, that is reported and asked before timing. Step 3: ONE `--strict` run with that
   instrument, both lanes, the surviving forms plus P4 (201) and A9SEP (211) as anchors. Stop gate: a new PROPOSAL; by
   Q10-1 (a), if no form is clean on both lanes the recommendation is to decline. (End of the ruling text.) Item 10
   stayed open behind R9b (research only; no source edit, no planner pass); no planner pass for item 10 before R9b
   was run and ruled. R9b RAN 2026-12-09: one research burst, no source edit, no planner pass; its PROPOSAL is
   .handoff/archive/item10/PROPOSAL-item10-v4.md (gitignored), sha256 prefix 8301f1fe; pre-registered in
   .handoff/archive/item10/research/item10/INTAKE-r9b.md (sha256 prefix 2375e56e, logged before any candidate was loaded). Step 0
   (DETERMINISTIC): twelve named forms (exit kinds SEP / OUT / IN x triggers T16 = 15/16 instead of 7/8, T2 = two
   bad splits in a row, TMIN = a larger minimum range) built with `_quickSelect` at or under 201 bytecodes on node
   v26.8.2 (193 .. 200; 1.0.4: 146); each named form rewrites 1.0.4's `const n = right - left + 1;` line to `let len
   = right - left; const n = len + 1;` and carries `len` through the loop. Step 1 (DETERMINISTIC): 6 forms pass
   every gate (the T16 and T2 forms of every exit kind); every TMIN form (minimum range up to m >= 2048) fails the
   firing gate on levels16 at n = 4096. Five forms were timed: SEP_T16, SEP_T2x, OUT_T16, OUT_T2x, IN_T16 (the sixth
   passing form, IN_T2x, passed and was past the cap of five, so it was not timed). Step 2 (STATISTICAL): the q50
   instrument was fixed by an A/A step on 1.0.4 bytes only (four variants; V1, R9c's instrument, fixed) before any
   form was timed. Step 3 (STATISTICAL): ONE local QUIET `--strict` run (2026-12-09T05:04:29Z .. 05:12:36Z, exit 0;
   K = 21 interleaved rounds; five 1.0.4 control instances, three module instances per column; node v26.8.2; one
   host, one node version, one run: a measurement, no hosted workflow), read once by the rule fixed before the run.
   Lane compute(): 23 of the 35 gated rows judged; all five forms CLEAN; anchors P4 (201) CLEAN and A9SEP (211) KILL
   on 20 rows, so R9c's threshold reproduces. Lane quantile(0.5): 26 of 35 judged; every column trips the kill rule:
   SEP_T16 and OUT_T16 on one row each (flagged by the second flag only: a noisy row; post hoc: the same row,
   levels16 at n = 65536), SEP_T2x on 8, OUT_T2x on 10, IN_T16 on 29, P4 on 7, A9SEP on 2. No form is clean on both
   lanes (the test of Q10-1 (a)). RULED 2026-12-09T05:23Z (maintainer, in chat, by choosing the option in the
   burst's question dialog; ruled on the PROPOSAL text at sha 8301f1fe, section 6; option text = ruling text): Q10-7
   = (a) "Decline item 10 (Recommended)": item 10 closes as declined by Q10-1 (a): in R9b (one QUIET `--strict` run,
   one host) no boost form at or under 201 bytecodes was clean on both lanes -- all five timed forms were CLEAN on
   compute() and tripped the kill rule on quantile(0.5), the two T16 exit forms on one noisy row each. Hump, valley
   and sawtooth windows keep 1.0.3's cost; the research (R8, R9a, R9c, R9b) stays on disk. Next: one docs unit
   (ROADMAP item 10 + status line). (End of the ruling text.) Not chosen: (b) "Park item 10"; (c) "One more rung,
   R9d: SEP_T16 and OUT_T16 only". Item 10 is CLOSED: DECLINED (2026-12-09, Q10-7 (a)). No planner pass; no source
   edit; StatsMath.js is unchanged by item 10. The research stays on disk under .handoff/archive/item10/research/item10/ (moved 2026-12-10)
   (gitignored). This docs unit is the "one docs unit" the ruling names.

11. Adaptive select for p01 / p99 (new 2026-12-13; DECLINED 2026-12-22, Q-AQ8 (a), maintainer in chat: "Close and record
   it"). Maintainer, in chat, 2026-12-13: "In the future it's worth implementing". One step takes the median of
   small-group minima (or maxima) as the pivot, so it lands next to the target rank, then the shipped guarded select
   finishes the small rest (Alexandrescu, SEA 2017; research/adaptive-select.md). Research only, no source edit;
   StatsMath.js 4c7f828a (1.0.6). Each timing run was ONE pre-registered `--strict` run, K = 15 rounds, node v26.8.2,
   one host.
   - Run 1 (2026-12-13): VOID, a harness defect (the control's module ran on object arrays before it was timed; LEDGER
     #66).
   - Run 2 (2026-12-15, VALID, 82 of 96 cells at n <= 4096 judged; lanes compute() and quantile(0.5)): TAIL3 ADVANCE,
     TAIL2 and AQ DECLINE. TAIL3 = the step from 512 samples up, for ranks within 1/6 of an end, sampling every second
     element. compute(): uniform 0.39 to 0.41, frametime 0.36 to 0.38 of 1.0.6's time at n = 512 to 4096, level at
     n = 64. STATISTICAL.
   - Final form, untimed (2026-12-15): the bound 1/6 read up to 30% more elements than the shipped select at its edge;
     a rule written before the counts chose 1/16 (TAIL4), which read fewer elements in 168 of 168 new cells
     (DETERMINISTIC). TAIL4 is correct and allocates 0 B/op on node 18 to 27 (macOS; node 22 to 27 on Linux arm64 in
     a VM). A release would have had to change two repo gates: the guard golden (the scratchpad is left in another
     order; no value changes) and torture's warm-up (a one-off 7 to 8 KB allocation).
   - Run 3 (2026-12-22, VALID, 212 of 216 cells at n <= 4096 judged; lanes compute(), quantile(0.5), quantile(0.95);
     n = 64 to 65536): TAIL4 DECLINE with the step from 512, 256 and from 128 samples alike, so no cutoff qualifies
     (Q-AQ2 (a)). All three are slower on quantile(0.95) over a noisy ramp, 1.19 to 1.21 times 1.0.6's time at
     n = 1024 and 1.30 to 1.32 at 4096 (slower in 15 of 15 rounds at 4096; cause not looked at); each also has
     smaller losses of its own. What it would have given: compute() 2.4 to 3.5 times faster on random data from the
     cutoff up (n = 128 to 4096), quantile(0.95) 1.4 to 1.8 times. STATISTICAL.
   Reported, deciding nothing: run 2's quantile(0.5) loss on constant and nearly constant windows at n = 4096 (1.08,
   not judged) read 0.98 to 1.00 in run 3. On node v24.22.3 (a REPORTED part of run 3) compute() at n = 64, where the
   step never runs, read 3.5% to 13% slower in 23 of 36 cells. INFERRED: the loss traced (untimed) on node 24 in the
   final form, `_partition` out of the caller's inlined loop (1.0.6 5 of 5 inlined, TAIL4 0 of 5); its cause is OPEN:
   `_calcQuantile` grows from 209 to 228 bytecodes, but TAIL5, cut to 123, lost it too.
   Reopening needs a new mechanism for the noisy-ramp quantile(0.95) loss and for that small-window loss (LEDGER #65).
   Evidence: .handoff/aqs/ (run2/, final/, run3/ with RESULTS-run3.md) and .handoff/PROPOSAL-aqs.md (local, untracked).
   Finding that stands alone: bench/bench.mjs times one window again and again, and the shipped select reads 3251 ns
   on a repeated uniform window against 10814 ns on changing ones (n = 1024; 16847 against 46222 at 4096). Proposed,
   not ruled: D1's re-bench (item 8; section 3) uses changing windows. The README speed cells for random data describe
   a repeated window until then.

### Item 7 research (2026-12-06 / 07)
Status: RULED 2026-12-07 (Q7-1 .. Q7-11). Research only; no tracked file was edited (that describes the research burst). Implementation: implemented 2026-12-07 (planned in .handoff/archive/1.0.4/PLAN-1.0.4-item7.md; code + tests a24cca4, docs c4be592; the bench control, the bench self-check change and bench/release-check.mjs are the 1.0.4 cycle's bench unit); Q7-12 RULED 2026-12-08 (third waiver: the release check reports saw2 and tri2 at n = 1024 and no longer gates them); R1 (the ONE release-gating run of bench/release-check.mjs) ran once on 2026-12-08, "VERDICT: PASS (exit 0)": 65 of the 84 gated rows judged and none of them flagged, 19 demoted as noisy and not judged ("R1 result" below); README / CHANGELOG state the result (9bd2b54; the A11 (4) doc step); released as 1.0.4 (ccaecbd, published 2026-12-08 on the maintainer's word); item 7 is CLOSED for 1.0.4. Build under test in the research:
StatsMath.js at bc73d75 (v1.0.3), sha256 4a142c62. Provenance: Apple M4 Pro, 12 cores, node v26.8.2; integer PRNG
xorshift32, seed 0x9E3779B9; R0-R4 2026-12-06T22:01Z-22:40Z under the quiet lock, host QUIET in every log header (load1
1.03-2.22, baseline 1.34); R5 / R6 2026-12-06 23:06Z-23:41Z; R7 2026-12-07T01:02Z-01:03Z; R9 2026-12-07T02:17Z-02:18Z.
Evidence under .handoff/archive/1.0.4/research/item7/ (moved there after the 1.0.4 release; not shipped; INTAKE.md,
PROGRESS.md, PROPOSAL.md sha256 527b9f30 when this section was written and 17e72b2c as archived, RESULTS.md,
logs/, cand/, killers/). Tiers: counts (element reads through a counting Proxy, the work model, B/op lanes) are
DETERMINISTIC. Time ratios are STATISTICAL (3 module instances per column, K interleaved rounds, pooled median, oracle
first, must-fail SLOW control) and each time below is labelled QUIET `--strict` (quiet host, run under `--strict`),
QUIET non-strict (host QUIET in the log header, under the lock, not `--strict`) or PRELIMINARY (host not quiet). One
host, one node: treat every ratio as PRELIMINARY for any public claim; nothing here enters README / llms.txt /
CHANGELOG (that describes the research; the "R1 result" paragraph below is the release check, in README / CHANGELOG).

Killers pinned (DETERMINISTIC; PROPOSAL 2): McIlroy's antiqsort built against the exact shipped `_quickSelect`. Reads
per element for the whole op on 1.0.3, pair (p01 then p99) / p50 / uniform control: n = 1024 262.5 / 195.5 / 5.6 and
4.1; n = 4096 1030.3 / 771.5 / 5.1 and 3.5; n = 16384 4102.0 / 3075.5 / 5.6 and 2.9. Quadratic (x4 per x4 n).
compute() at n = 4096: 1.24-1.59 ms on the killer vs ~12.6 us on uniform (times, not counts: R0 / R2, QUIET non-strict). Pinned: killers/m3killer-{pair,p50}-{1024,
4096}.f32 + killers/MANIFEST.json (sha256 prefixes pair-4096 3961b9f2a6590d3d, pair-1024 bd2d77fc4f891b57). The killer
is fragile: rotated by one sample it reads 5.7 per element; 1% of the window swapped leaves 36.6.

Natural windows (DETERMINISTIC; PROPOSAL 3): random windows never passed 6.07n of work in 1,237,000 selects (n = 9 ..
65536, six distributions; work W = sum of partitioned range lengths). Windows with one rise and one fall (hump, valley,
half sine) or two ramps (sawtooth) cost 1.0.3 about 1.5 * log2(n) * n at the middle quantiles: first / middle / last
are (low, high, low), so the median of three is a low value. W / n at n = 1024 / 4096 / 16384 / 65536 / 262144: hump p50
13.44 / 17.50 / 20.87 / 26.60 / 28.55; saw2 p50 13.82 / 17.77 / 21.76 / 25.75 / 29.75; uniform p50 2.79 / 2.39 / 1.98 /
2.56 / 3.25. Not adversarial and not fragile (256 phases of sine / triangle / sawtooth: worst 21.84n at n = 16384). It
decides the design: an 8n budget would fire on these windows with about all of the range left (638 of 27,648 selects),
a 7/8 stall counter on 28% of them.

The declined cost's cause is NOT isolated (PROPOSAL 4.1; both times R1, QUIET non-strict): the round-5 closure harness
re-run reads P2_WORK 1.56x slower on sorted@4096 (K = 11, one run; 0-7% on six other sets), while the same S1 design
in the shipped class shape (W8_MOM, K = 9, one run) reads 0.996 on that row. Code shape is a hypothesis; no
single-factor test was run; round 4's INTRO (10-37%) was not re-run.

After-it-fired cost of an inlined rare path on quantile(0.5) (PROPOSAL 4.7, 4.8 (1)-(3)). The pivot boost as built
costs 9-38% on scan-heavy windows (sorted, constant, frametime) after it has fired (PRELIMINARY, R6; 6-36% in the QUIET
strict run of 4.7), at n = 4096 as well as 65536, with the same element reads (DETERMINISTIC; PROPOSAL 4.7: identical
across the four boost columns in all eight rows, and equal to 1.0.3 in six of them). It depends on the
history of the process (H1 confirmed), not on n = 65536 and not on the 8n budget; compute() shows none (0.96-1.08, one
noisy cell 0.857; PRELIMINARY). Trace (deterministic lines): all columns deoptimize `quantile` once at the boost
condition; the slow column (A9W8_MOM) deoptimizes again inside the inlined `sort3` and then compiles `_quickSelect` as a
separate top-tier function; the fast column (A9WL_HEAP, standard row order) does not. H3 (inlining shape) supported;
H4 (initialiser) not the cause; H2 (tier) untested, the tier decoder was VOID; no disassembly, so why the recompiled
shape runs the scan loops slower is unknown. The BIG variant (boost padded so it should not inline; a diagnostic, not a
shippable form) is at parity at n = 65536 and keeps 4-9% at 4096 (PRELIMINARY).

The measured guard WLF_HEAP (cand/WLF_HEAP.mjs sha256 17e51958; as measured in research; the shipped guard was implemented afterwards, see the Status line above): work budget
n * 2 * bitlen(n) as the loop bound, cold two-sided heap select after the loop, no pivot change, void `_quickSelect`.
DETERMINISTIC: the pinned pair killer at n = 4096 reads 1030 -> 48.7 per element; own adversary at n = 256 / 1024 /
4096 / 16384: pair 28.7 / 42.6 / 68.9 / 91.9, p50 20.2 / 23.7 / 27.9 / 32.0 (O(n log n), not linear); never fired on
natural input measured (0 of 1.24M random selects, 0 of 27,648 structured selects); steady 0.000 B/op on the normal
path and on its own killers (n = 4096, control 32 B/op); the first cold fallback op in a process allocates once, 0.44-0.56
MB across the fallbacks measured, 0.46 MB for this one (a research figure, "nominal" until re-measured on the
implemented code); `_quickSelect` bytecode 63 -> 146, source +1.9 kB. Time, normal windows in the standard row order:
no row > 5% slower on all 3 instances in any quiet run (R1, QUIET non-strict: compute 1.003, q50 0.957; R4, QUIET
`--strict`, n = 64 / 1024 / 4096: 0.977 / 0.957). compute() on its own killer at n = 4096: 104 us vs 1.24 ms; at 16384:
667 us vs 19.5 ms (R2, K = 7, QUIET non-strict). It does not fix hump / valley / sawtooth windows: they keep
1.0.3's read counts.

The sorted@4096 second-block transition (QUIET `--strict`, R7; PROPOSAL 4.8 (5)): WLF_HEAP quantile(0.5), blocks 1 / 2 /
3, without the fire 1.010 / 1.117 (1.014 .. 1.118) / 1.000 (0.990 .. 1.004); with the fallback fired after block one
1.004 / 1.249 (1.220 .. 1.281) / 0.996 (0.996 .. 1.004). 1.0.3 itself reads 6850 -> 5333 -> 5212 ns over the three
blocks (no fire), about 24% faster between block one and three; the candidate reaches the same speed one block later.
The only row > 5% slower on all 3 instances is block two right after the fallback first fired. Reading the third block
is post hoc (the run's own question was about the second block). The cause is unknown.

The two R1 structured rows and R9. R1 structured batch (QUIET host, K = 7, NOT `--strict`; PROPOSAL 4.2, Q7-10):
compute() WLF_HEAP saw2@1024 1.129 (1.088 .. 1.199; SHIP IQR 15.6%) and tri2@1024 1.140 (1.096 .. 1.161; SHIP IQR
8.9%), both > 5% slower on all 3 instances; the quantile(0.5) lane has none (max 1.010); the same sets at n = 4096 /
65536 read 1.049-1.078, not flagged. Three reviews missed these rows (RESULTS.md showed only the pooled ratio;
PROGRESS "Handshake"). R9 (QUIET `--strict`, run ONCE, K = 11, 3 instances, compute(), n = 1024, blocks 1 / 2 / 3;
PROPOSAL 4.9): tri2 block one 1.092 (1.069 .. 1.144), tripped; tri2 blocks two / three 1.035 (1.001 .. 1.088) / 1.018
(1.013 .. 1.077), not flagged; saw2 1.002 / 1.066 / 1.053, not flagged in any block; valley 0.832 and 0.826 in blocks
two and three; run median 0.997. Cause of the tri2 cost unknown (same reads as 1.0.3, no trace taken); not re-run;
n = 1024 only.

The three waivers. INTAKE's pre-registered kill rule ("a row > 5% slower on all 3 instances") tripped three times for
the adopted guard and the maintainer waived the rows each time. Each is a post hoc reading rule (written after seeing
the data).
(1) Q7-1 (a) + Q7-7 (a): sorted@4096 in the block right after the fallback first fired (1.249, >= 1.220 on all 3
instances); standing rule: the transition block is reported, not gated. (2) Q7-11 (a): tri2@1024 on the compute lane
in the first block (R9: 1.092, >= 1.069 on all 3 instances); standing rule for saw2 and tri2 at n = 1024: block one
reported, blocks two and three gated. Replaced by (3). (3) Q7-12 (a), 2026-12-08: saw2@1024 and tri2@1024 on the
compute lane, on the build as implemented, in passes after the first as well: the quiet `--strict` re-time of the
release check's structured part (run once, under a reading rule fixed before it; plan addenda A9 / A10) read "Q7-1
reopens". Its numbers stay in the research record (PROPOSAL 4.10) and enter no doc. Standing rule: saw2 and tri2 at
n = 1024 on the compute lane are timed and REPORTED in every pass of the release check; its structured part gates
nothing. This waiver is not for a transitional row, the cause is unknown and no trace was taken.

Rulings (2026-12-07; the words are the option labels the maintainer selected, quoted from PROPOSAL 6 and PROGRESS
"Handshake" / "R9"; Q7-12: 2026-12-08, quoted from plan addendum A11):

| Q-id  | subject | the maintainer's words | what it rules |
|-------|---------|------------------------|---------------|
| Q7-1  | scope | "Waive, adopt" (asked: "Waive the one transitional row and adopt the budget-only guard, or hold the rule as written?") | adversary bound only (work budget + cold fallback, no pivot change); hump windows stay as in 1.0.3 and the pivot boost becomes its own item (Q7-9); the 5% row rule waived for the one transitional row (sorted@4096 right after the fallback first fired); reopened by R9 as Q7-11 and by the A9 re-time as Q7-12, stands |
| Q7-2  | budget | "(a) n * 2 * bitlen(n) work (Recommended)" | n * 2 * bitlen(n) of work: never fired on any natural window measured; worst case O(n log n) (92 reads per element at 16384) |
| Q7-3  | fallback | "(a) Heap select (Recommended)" | heap select; under an O(n log n) budget a linear fallback does not improve the bound; +1.9 kB source; native sort on a view is out (104 B/op) |
| Q7-4  | `_quickSelect` return | "(a) Becomes void (Recommended)" | void; callers and tests already read arr[k] |
| Q7-5  | cold-path first-call allocation | "(a) Accept, document (Recommended)" | accept 0.44-0.56 MB once, then 0 B/op, and document it as warm-up |
| Q7-6  | small-window lookup table | "(a) Declined (Recommended)" | declined: measured slower at every size |
| Q7-7  | gates | "(a) Transition reported (Recommended)" | the gates below; the block right after the last first-execution is a declared transition, reported, not gated |
| Q7-8  | release vehicle | "(a) 1.0.4 patch (Recommended)" | 1.0.4 patch: no API change, same outputs, no pivot change |
| Q7-9  | hump windows | "(a) New item, research first (Recommended)" | new ROADMAP item (10), research rung first |
| Q7-10 | the two R1 structured rows | "(a) Re-time first (Recommended)" | one quiet `--strict` re-time of those rows before any planner pass; any row of that run (six structured sets x three blocks) > 5% slower on all 3 instances in any block reopens Q7-1; none in any block = the Q7-1 ruling stands (R9: one row did) |
| Q7-11 | Q7-1 reopened by R9 | "(a) Adopt, second waiver (Recommended)" | Q7-1 = (a) stands; the kill rule is waived for tri2@1024 on the compute lane in the first block; its standing rule for saw2 / tri2 (block one reported, blocks two and three gated) is replaced by Q7-12 |
| Q7-12 | Q7-1 reopened by the A9 re-time (2026-12-08) | "(a) Adopt, third waiver (Recommended)" | Q7-1 = (a) stands and the guard stays as implemented; the kill rule is waived for saw2@1024 and tri2@1024 on the compute lane in every block; the release check REPORTS them in every pass (its structured part keeps its five passes and its fire, and gates nothing); a full run = 156 rows = 84 gated + 72 reported; the judged-row floor stays at half, 42 of 84 (was 45 of 90); after R1, README / CHANGELOG state what compute() measured on these two shapes in R1's log; post hoc, and it replaces Q7-11 (a)'s rule for these rows; the option text concedes "nobody has looked for the cause"; not chosen: "(b) Hold for the cause", "(c) Hold the rule as written" |

Process rulings: "Run R0-R4 in one go"; "Yes, finish those"; "Hold for R6"; "Run it when quiet"; "Run it here
now (Recommended)" (R9).
Gates the planner must carry (Q7-7 (a), Q7-10 window list, Q7-11 (a); the release check as amended by Q7-12 (a)). DETERMINISTIC, each must fail on 1.0.3:
read-count gate on the pinned pair killer at n = 4096 < 60n (1.0.3: 1030n; WLF_HEAP: 48.7n); only if a boost is
adopted, hump and saw2 p50 at n = 4096 and 65536 < 10n (1.0.3: 17-28n); the existing 20n gates unchanged; B/op < 1.0
on the killer path; the fallback oracle. ONE STATISTICAL release check on the code AS IMPLEMENTED: compute() and
quantile(0.5) at n = 1024, 4096 and 65536 on the seven normal sets of PROPOSAL 4.1;
interleaved A/B against 1.0.3, 3 instances, no gated row > 5% slower on all of them, from a `--strict` run;
the same rows again AFTER every rare path of the guard has executed (its fallback on a pinned killer), reading the
SECOND block after the last first-execution (the block right after it is reported, not gated). The six structured sets
(hump, valley, sine1, sinehalf, saw2, tri2) at n = 1024 on the compute lane run three blocks before the rare path
and two after it and are REPORTED in every block: they gate nothing (Q7-12 (a); it replaces the Q7-11 (a) rule
"block one reported, blocks two and three gated; after the rare path they are read like every other row" for saw2
and tri2).
As implemented in bench/release-check.mjs (maintainer rulings of 2026-12-07 / 08, plan addenda A2, A6, A11): a full
run = 156 rows = 84 gated + 72 reported; a gated row whose own three 1.0.3 instances spread more than 5% is reported
as noisy and is not judged; a full run with fewer than 42 of its 84 gated rows judged is void (exit 2, decided before
exit 1).
STATISTICAL host: none hosted; local `--strict` run (Q7-7 (a)). R1 command (run once, on 2026-12-08; "R1 result" below):
`node ~/.claude/hooks/quiet-lock.mjs run --strict "lite-stats-math 1.0.4 release-check" -- node bench/release-check.mjs --log .handoff/evidence/release-check-<UTC>.log`
Reading rule: exit 75 / 76 / the check's own 2 = no verdict (never re-run for a 0); exit 1 is a verdict and goes to the maintainer; that log is the only source of timing numbers for CHANGELOG / README.
R1 result (2026-12-08; STATISTICAL tier; one run on one host: a measurement, not a law). R1 ran ONCE under `--strict`
(plan addendum A15) on a QUIET host: load1 2.16 at the start and 1.84 at the end, baseline 1.34, no other busy node
at either point; Apple M4 Pro x 12, node v26.8.2, K = 11; StatsMath.js 1642f467 against bench/old-1.0.3.mjs
4a142c62, script 0c991731. Its last line: "VERDICT: PASS (exit 0): no judged gated row flagged; 65 of 84
recipe-gated rows judged, 19 demoted as noisy". The judged-row floor is met (65 of 84; at least 42 needed); void
reasons: none. Of the 19 demoted rows 15 are at n = 65536. Highest per-instance low among the judged rows: 1.021
(q50, pass 1, n = 65536, sorted; the flag rule needs more than 1.05). Flagged for information, failing nothing: one
demoted row (q50, pass 1, n = 65536, levels16: 1.141 [1.053 .. 1.210]) and two reported rows (tri2 at n = 1024 on
the compute lane, passes 2 and 4: 1.085 [1.083 .. 1.122] and 1.070 [1.069 .. 1.074]); the cause of the tri2 cost is
unknown (Open 3). What the run could not see: q50 at n = 65536 on uniform, levels16 and frametime was demoted in
both gated passes (six rows), and compute() at n = 65536 was judged only on sorted and reverse in pass 1 and on
sorted, reverse and nearlyConst in pass 3. Log: .handoff/archive/1.0.4/evidence/release-check-20261208T072218Z.log
(250 lines, sha256 b9ac1700; not shipped; moved there after the release). R1 is SPENT: the check is not run again
for 1.0.4. README / CHANGELOG state the result (9bd2b54).
D2 (2026-12-08, plan addendum A16, asked after R1's verdict): "Defer past 1.0.4 (Recommended)". 1.0.4 ships as timed
by R1, with no word about qa finding F1 of the item 7 qa pass: `_partition` computes `mid = (left + right) >>> 1`,
which wraps for a window of at least 2^31 + 2 samples (qa's figure, not re-measured; already in 1.0.3; not the F1 of
Q1 in section 3). D2 is CLOSED for 1.0.4; F1 stayed open as a later item.
Q-MW1 RULED 2026-12-10 (maintainer, in chat, question dialog, on the r2-approved text sha256/8 6c9f975f): (a) "Cap
capacity at 2^31 (Recommended)": the constructor throws RangeError with its own message when Math.floor(capacity) >
2^31 -- a public contract change (1.0.4 accepts those capacities); cold path, no hot-path bytes, no timed run; a
planner pass + coder unit with a gate that fails on 1.0.4; README / llms.txt / d.ts / CHANGELOG state the range [1,
2^31]. Not chosen: (b) overflow-safe midpoint, (c) document the limit only, (d) leave it open. Done 2026-12-10: the
cap unit is APPROVED (review r2; `test/capacity.test.mjs`) and the docs are written; F1 is fixed and committed with
its docs as 39c3418 and shipped in 1.0.5 (ea83404). Release order, maintainer ruling 2026-12-10:
"Wait for the cap (Recommended)" -- the cap and its docs ship together as 1.0.5.

Open (none blocks the planner):
1. Not reviewed: the ruling-quote lines (Q7-2 .. Q7-11) and v9's Q7-10 wording fixes. Reviewed: the R9 addendum.
2. Every R6 time (4.8 (1)-(4)) is PRELIMINARY; 4.7's strict part, 4.8 (5) and 4.9 are QUIET.
3. Causes unknown, all five: why 1.0.3 speeds up on sorted@4096 across repeated blocks (and on hump / valley at 1024
   after block one); why tri2@1024 costs 9% in a first block with the same reads; why valley reads 0.83 later; why the
   recompiled boost shape is slower (no disassembly; tier decoder VOID). Fifth: why saw2@1024 and tri2@1024 on the
   compute lane read slower than 1.0.3 in later passes too on the build as implemented (Q7-12; no trace taken).
4. frametime@65536 (and uniform / levels16 at 65536) on the q50 lane are unusable (1.0.3 spreads to 1.44).
5. Strict compute() evidence for WLF_HEAP in the standard order stops at n = 4096; R9 ran n = 1024 only.
6. VOID, not re-run: logs/r1-fin-q50.log, logs/r2-killer-q50.log. R6 P4 was not run.
7. The v6 review text was never saved.
8. RESULTS.md has no r9 section and its r1s table has no per-instance flag column.

Next (written before implementation; planned, implemented and released as 1.0.4 since, see the Status line): the planner pass for the 1.0.4 patch (Q7-8 (a)); the coder burst is a separate session; the pivot boost is
item 10 above. R9a ran on 2026-12-08 and Q10-5 is ruled (b) (item 10 above). R9c ran on 2026-12-09 and Q10-6 is ruled
(a) (item 10 above). R9b ran on 2026-12-09 and Q10-7 is ruled (a): item 10 is DECLINED (item 10 above). Next now:
nothing scheduled. F1 of the item 7 qa (`_partition`'s `mid = (left + right) >>> 1` wraps for a window of at least
2^31 + 2 samples; D2 above) is RULED Q-MW1 (a) and fixed, shipped in 1.0.5 (39c3418).
Item 11 (adaptive select for p01 / p99) is DECLINED 2026-12-22 (Q-AQ8 (a)). Open and not scheduled: D1's deferred re-bench, retargeted 2026-12-10 to the current shipped build (section 3; item 8).
Q1's F1 / F2 doc sentences shipped in CHANGELOG [1.0.5] (written 2026-12-10, 32cffa7; section 3); README / CHANGELOG
[1.0.5] also state that hump / valley / sawtooth windows keep 1.0.3's read cost (32cffa7). The Open list above
(research notes of item 7) is unchanged.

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
- D1 (2026-12-06): 1.0.3 ships without a re-bench. The README / llms.txt speed cells stay the numbers measured on the 1.0.2 build (sha256 e2d21cc5), labelled as such; a quiet `run --strict` re-bench on the 1.0.3 build (section 1, item 8) stays deferred. Retargeted 2026-12-10 (maintainer, in chat): "Retarget, stay deferred (Recommended)" -- "ROADMAP edit this burst: D1's 1.0.3 target is superseded by 1.0.4; the open item becomes 'a quiet --strict re-bench of the README speed cells on the current shipped build', still deferred. Cells stay labelled 1.0.2 (law 13). No timed run." Reason: 1.0.4 (ccaecbd) replaced the 1.0.3 build; its release check (bench/release-check.mjs, R1 2026-12-08) times compute() / quantile(0.5) as ratios against 1.0.3 and does not re-measure the README speed cells (README :237-274, bench/bench.mjs), which stay a 1.0.2-build measurement (sha256 e2d21cc5; README.md:274 and llms.txt:51 say so). The re-bench now targets the current shipped build.
- Q1 (2026-12-06): 1.0.3 ships as prepared. qa findings F1 (a count >= 2^32 throws `RangeError` in every case) and F2 (an object count that cannot be converted to a number or a string throws the conversion's own error) both fail closed; their doc sentences are fillers for a later patch. Doc sentences written 2026-12-10 (CHANGELOG [1.0.5], README, llms.txt, StatsMath.d.ts); shipped in 1.0.5 (32cffa7).
- Item 7 (introselect guard, section 1): research done, implemented 2026-12-07 (see its Status line); the release-gating run R1 ran once on 2026-12-08 ("VERDICT: PASS (exit 0)") and the guard shipped in 1.0.4 (ccaecbd): item 7 is CLOSED for 1.0.4. Written as "stays OPEN pending a research burst"; research done and RULED 2026-12-07 (Q7-12: 2026-12-08): section 1, "Item 7 research (2026-12-06 / 07)".
