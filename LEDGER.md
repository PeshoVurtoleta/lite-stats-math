# lite-stats-math -- the consolidated ledger

*Every design refused or declined, every defect found and fixed, every V8 / measurement / test-gate / process lesson,
and the rule each one produced. This is the evidence base the package's current behaviour rests on: it is why the
select is a guarded Hoare quickselect and not a Floyd-Rivest one, why the zero-allocation claims are gated by probes
and not by assertion, and why the pivot boost (item 10) was declined. Nothing here is re-litigated without a **new
mechanism**.*

Provenance: built on 2026-12-09 from `ROADMAP.md` (sections 1 to 3, including "Item 7 research" and the rulings
R1-R15, D1, D2, Q1, Q7-1 .. Q7-12, Q10-1 .. Q10-3, Q10-5 .. Q10-7 (Q10-4 drafted and withdrawn, #26)), `CHANGELOG.md`
([1.0.2] to [1.0.4]), `llms.txt`, `.handoff/HISTORY.md` (burst history; local, untracked), and the maintainer's memory
notes for this package (distilled lessons; local, not in the repo). Evidence labels: a bare sha is a commit verified
present in this repo (`git cat-file -e`); `ROADMAP section/item` and `CHANGELOG [x.y.z]` name the tracked file;
`HISTORY <burst name>` is a burst entry in `.handoff/HISTORY.md` (local, untracked); every `.handoff/...` path is
local, untracked (gitignored since c21269e); `memory note <name> (local)` is a file under the maintainer's per-project
memory folder. A cause the sources do not record is written "cause not recorded" or OPEN; an inference is labelled
INFERRED or UNVERIFIED as the source labels it. Tier labels follow the suite's verification tiers: DETERMINISTIC
(counts, parity, allocation, gated in `npm test`), STATISTICAL (timing ratios; the release check is STATISTICAL),
REPORTED (tables, with provenance; gates nothing). Local timings are labelled QUIET or PRELIMINARY as the sources
label them. Every timing here is one host (Apple M4 Pro, node v26.8.2 unless a line says otherwise): a measurement,
not a law. There is no hosted CI workflow for this package (#56).

---

## The laws that fell out (read this first)

1. **A gate that passes on the old code is a false claim.** Every new gate must fail on the build it is meant to
   reject and carry a must-fail control; a bytes/op lane for a box that exists only below V8's top tier, or a control
   sized at the new-space limit, reads low and has no teeth. Gate the mechanism, not a lane the old build also passes.
   *(#31, #32, #33, #35)*
2. **Prove a zero-allocation claim with an isolation probe, not an assumption.** A keyed store of a fractional double,
   a non-inlined return of one, and the `_quickSelect` return value each boxed a HeapNumber; the first suspect was
   wrong once, and only a probe separated them. *(#15, #19, #21, #31)*
3. **Counts are DETERMINISTIC and gate `npm test`; timings are STATISTICAL and never a fixed threshold inside it.**
   The 50 ms case was replaced by a read-count gate; speed is claimed only from an interleaved A/B with a must-fail
   control. *(#20, #30, #36)*
4. **Natural windows, not only adversaries, decide a guard's design.** Hump, valley, half-sine and sawtooth windows
   cost 1.0.3 about 1.5 * log2(n) * n at the middle quantiles; a budget that fires on them was refused, and the
   shipped budget never fired on natural input measured. *(#6, #7, #29)*
5. **A rare path costs after it fires, and row order is history.** An A/B over a fixed row order can pass or fail by
   order alone; pre-register an "after it fired" sequence and compare element reads first. *(#9, #23, #28)*
6. **Bytes in a hot body cost, even when the branch never runs.** On node v26.8.2 `compute()` was free up to 201
   bytecodes of `_quickSelect` and cost at 213; hand-inlining bought nothing because TurboFan already inlines. *(#2,
   #22, #24)*
7. **A timing row is readable only through its control's spread.** A row whose own control instances spread more than
   the rule is demoted, not judged; a pooled ratio hides rows; a run with too few judged rows is void. *(#25, #36,
   #38, #39, #40)*
8. **Decline when no form is clean on both lanes.** The decision rule was fixed before the research rung and applied
   as written; item 10 closed as declined by the maintainer's ruling Q10-7 (a). *(#9)*
9. **Pre-register the reading rule, and label every post hoc reading.** Rules written after the data (the three
   waivers) are labelled as such, and a recommendation withdrawn twice shows why. *(#9, #23, #35, #37, #41)*
10. **An unlogged number or an unverified mechanism is a claim.** It does not enter a brief, a comment or a doc until
   a log exists or a reviewer has measured it. *(#26, #42, #43, #39)*
11. **Test data needs an integer PRNG with a recorded seed, and an oracle needs teeth.** A float-multiply LCG repeats;
   an oracle that compares with `!==` cannot see -0 versus +0. *(#34, #35)*
12. **Fail closed on every unverified input.** A bad `p` writes NaN; a ring count that is not an integer in [0,
   scratchpad length] throws; the strict form was kept over the literal one. *(#11, #16, #17)*
13. **Numbers enter docs only from a run log of the cycle, labelled by the build they measured.** The README speed
   cells stay labelled as the 1.0.2 build until re-measured. *(#12, #20, #38, #45)*
14. **One background wait loop is the accepted answer to a refused `--strict` run.** The maintainer chose it for R7
   (2026-12-07), burst a7-retime and R1 (2026-12-08); the instrument's own exit 2 ends it and is never re-run for a 0.
   *(#44)*

---

## How to add an entry

Entries share one number run across the whole file (`**#<n> ...**`); a section letter is a place, not a sequence. The
next entry is the next free `#<n>` (grep `^\*\*#` for the highest), appended at the END of its section: A designs
refused / declined, B defects found and fixed, C V8 / engine / host lessons, D test-gate and measurement lessons, E
process lessons, F open / known limits. The shape an entry uses (a part with nothing to say is left out):

1. Lead: `**#<n> <unit or area>: <one-line title> (<status>).**` in bold; the status goes in the closing bracket when
   the entry is not simply fixed (#9 "DECLINED, Q10-7 (a)", #24 "mechanism not established", #53 "OPEN").
2. Mechanism: what failed or what was measured, where, on which host and node, and what is CONFIRMED vs UNCONFIRMED. A
   cause the sources do not record is written "cause not recorded" or OPEN; a candidate cause is labelled UNVERIFIED
   or INFERRED as the source labels it (#23, #24).
3. Rule: the one sentence the entry produces ("Rule: ..."), and the numbered law it bears on, if any (#31 "law 1").
4. Ruling: the question id, the option taken, who and when, as the ROADMAP gives it (#9 Q10-7 (a), maintainer,
   2026-12-09T05:23Z; #36 Q7-8 (a)). With no ruling, leave the sentence out and never invent an id.
5. Tier: DETERMINISTIC, STATISTICAL or REPORTED for each claim, and QUIET or PRELIMINARY for a local timing (#14, #24,
   #38).
6. Line numbers and counts cite the commit or file sha they were read at (#14 "StatsMath.js:152-172 at the 1.0.1
   build"; #18 "a24cca4").
7. Evidence at the end: commit shas (verified with `git cat-file -e`), `ROADMAP section/item`, `CHANGELOG [x.y.z]`,
   `HISTORY <burst name>`, `.handoff/...` paths marked "(local, untracked)", and `memory note <name> (local)`. Wrap at
   120 columns, ASCII only (U+00D7 and U+00B5 are the only exceptions).

A REPORTED number carries its run count and provenance. An entry is not re-opened without a new mechanism (the opening
note of this file).

---

## A. Designs refused / declined

Family A1 -- partition and selection schemes (#1 to #5). Family A2 -- worst-case guards (#6 to #8). Family A3 -- the
pivot boost (#9). Family A4 -- code changes declined or documented only, and leads not taken (#10 to #13). Family A5 --
the accumulator split of compute() (#63). Family A6 -- the wasm port of compute() (#64). Family A7 -- the adaptive
select for p01 / p99 (#65).

**#1 Round 2: the 3-way Dutch-National-Flag partition (NEW) declined; Hoare wins.** On n = 4096 (PRELIMINARY: one
host, quiet-lock QUIET, K = 9 interleaved rounds, median ns per op: copy the window, select p01, then p99), NEW was
0.67x of 1.0.1 on uniform, 0.88x on frametime, and 0.12x on sorted and reverse (92.0 and 158.2 us against 10.8 and
19.3 us), superlinear on monotone windows (about 7x time for 4x n; likely cause "not proven": the `v > pivot` swaps
reverse the upper part so the next median-of-three sees a poor sample). It fixed the constant window (6,258 ns against
7,214,192 ns). HOARE (scans stop on elements equal to the pivot) beat 1.0.1 on every dataset: 1.27x uniform, 1.29x
sorted, 2.10x reverse, 703x constant, 3.72x levels16, 1.40x frametime. Rule: a duplicate fix must also hold on
monotone windows, which are realistic telemetry (a ramp, a warming-up metric). Evidence: ROADMAP section 1 "Candidates
measured", "Reading"; `.handoff/archive/1.0.2/research/quickselect/RESULTS-4way.txt` (local, untracked).

**#2 Round 3: hand-inlining `_partition` into `_quickSelect` declined; proposal 2 (separate `_partition` method)
adopted.** Proposal 2 beat 1.0.1 on every dataset at n = 4096 (PRELIMINARY; quiet-lock QUIET load1 1.87-1.95, K = 9;
1.12x sorted, 1.35x uniform, 2.08x reverse, 796x constant, 4.73x levels16, 1.44x frametime) and tied HOARE1 within
about 10%. The hand-inlined copy read METHOD / INLINE 0.98x to 1.01x at n = 4096 (0.99x to 1.05x at n = 1024), inside
the A/A spread. Reason, from `node --trace-turbo-inlining`: TurboFan inlines `_partition` (bytecode size 217) into
`_quickSelect` on its own. The two-method shape is kept (readable, testable); the source notes it holds only while
`_partition` stays small and monomorphic. Rule: do not hand-inline what TurboFan already inlines (law 6; #22). Ruled:
"adopt proposal 2 verbatim" was the decision lead; the unit plan (item 2, "Do not hand-inline `_partition`") made it
the 1.0.2 shape. Evidence: 70d829a; ROADMAP section 1 "Round 3", unit plan item 2;
`.handoff/archive/1.0.2/research/quickselect/inlining-trace.txt` (local, untracked).

**#3 Round 3: sorting instead of selecting declined.** `Float32Array.prototype.sort()` plus two reads costs 4.8x (n =
64), 5.6x (1024), 9.1x (4096) and 5.8x (65536) the time of two Hoare selects on uniform data (bench4.mjs; REPORTED,
PRELIMINARY). Rule: the quantile path stays a select. Evidence: ROADMAP section 1 "Round 3";
`.handoff/archive/1.0.2/research/quickselect/RESULTS-sort-vs-select.txt` (local, untracked).

**#4 Round 4: Tukey's ninther, Bentley-McIlroy and median of medians as the method declined.** PRELIMINARY, P2 / column,
ranges over n = 1024 and 4096: ninther 0.75x to 1.06x (no gain, as the NOMINAL comparison count predicted for an extreme
quantile: even a perfect median pivot saves at most about 5%); Bentley-McIlroy about 0.6x on every dataset except
all-constant (1.03x / 1.07x / 1.14x at n = 1024 / 4096 / 65536; the ROADMAP's 1.03x-1.14x spans the sizes); median of
medians as the primary method 5x to 11x slower. As an introselect fallback only, median of medians bounded the killer
(1.2 ms to 79 us at n = 4096) but the INTRO build cost 10% to 37% on normal data; the extra cost (the 2 * bitlen(n)
budget or the extra call layer) was "not diagnosed". Rule: pivot refinements do not pay when the target quantile is
extreme. Evidence: ROADMAP section 1 "Round 4"; `.handoff/archive/1.0.2/research/quickselect/RESULTS-round4.txt` (local,
untracked).

**#5 Rounds 4 and 5: Floyd-Rivest and the shared first partition not adopted for 1.0.2; the neon drop's "adopt
FR_GUARD" NOT SUPPORTED.** Floyd-Rivest was the real speed win in round 4 (1.65x to 2.44x at n = 4096 except
all-constant 0.69x), SHARED (one shared first partition) 1.14x to 1.90x at n <= 4096 and lost at n = 65536. Round 4
left allocation uncleared (FR 65-194, FRT 64-194 B/op, SHAREDFR 32-160, MOM 139-671) and the zero-GC law forbids
adopting it until a GC-count lane reads zero. Round 5 (a neon / Antigravity drop, pre-registered; independent Opus
review verdict NOT SUPPORTED as recommended) found the zero-GC mechanism (#21) and a worst-case-linear guard, but
"adopt FR_GUARD" fails the drop's own criterion 3 (no material regression at n = 64 / 512 or on constant /
nearlyConst: FR_GUARD nearlyConst 0.70x at n = 4096; n = 64 0.74x to 0.91x; n = 512 0.66x to 0.87x) and criterion 1
(no allocation-diff ZERO on FR_GUARD itself). The maintainer-facing decision lead was "1.0.2 = proposal 2 as planned";
a Floyd-Rivest minor needs a pre-registered round 6 with: integer PRNG; a fix for nearlyConst and n <= 512 measured on
the exact shipping candidate; allocation-diff v3 ZERO on that candidate; node 22 / 24 / 26; an antiqsort built against
that candidate; a release-time statistical gate. No round 6 is scheduled in the ROADMAP; no ruling after the decision
lead is recorded for it. Evidence: ROADMAP section 1 "Round 4", "Round 5"; `.handoff/archive/1.0.2/research/neon/`,
`.handoff/archive/1.0.2/research/neon-review/REVIEW-OPUS-R5.md` (local, untracked); HISTORY 1.0.2-s1.

**#6 Guards on proposal 2 refused: INTRO, P2_WORK, P2_STALL, and the 8n budget of round 5.** INTRO (2 * bitlen(n)
budget, then median-of-medians pivots) cost 10% to 37% on normal data (round 4, PRELIMINARY host); round 5's P2_WORK /
P2_STALL cost up to 34% (sorted 0.66x / 0.65x at n = 4096; round 5, REPORTED); the round-5 guard that holds (8n
budget, cold void 3-way-DNF median-of-medians) is cheap "on the FR path only". The 8n budget was not adopted for the
shipped select because, without a pivot fix, it would fire on hump windows with about all of the range left (638 of
27,648 structured selects) and a 7/8 stall counter on 28% of them (#29). Rule: a guard design is tested on natural
structured windows, not only on the adversary. Evidence: ROADMAP section 1 unit plan item 7, "Item 7 research"
(Natural windows); HISTORY item7-research.

**#7 Item 7: the ruled guard design (Q7-1 .. Q7-8).** Ruled 2026-12-07 by the maintainer, option labels as quoted in
the ROADMAP table: Q7-1 "Waive, adopt" (adversary bound only: work budget plus cold fallback, no pivot change; hump
windows stay as in 1.0.3 and the boost becomes its own item); Q7-2 "(a) n * 2 * bitlen(n) work (Recommended)" (worst
case O(n log n), 92 reads per element at n = 16384; never fired on any natural window measured); Q7-3 "(a) Heap select
(Recommended)" (under an O(n log n) budget a linear fallback does not improve the bound; native sort on a view is out
at 104 B/op); Q7-4 "(a) Becomes void (Recommended)" (#19); Q7-5 "(a) Accept, document (Recommended)" (first cold
fallback allocates 0.44-0.56 MB once, then 0 B/op: #27); Q7-6 "(a) Declined (Recommended)" (a small-window lookup
table: measured slower at every size); Q7-7 "(a) Transition reported (Recommended)"; Q7-8 "(a) 1.0.4 patch
(Recommended)" (no API change, same outputs, no pivot change). The research guard WLF_HEAP read the pinned pair killer
at n = 4096 from 1030 to 48.7 reads per element (DETERMINISTIC), `_quickSelect` bytecode 63 to 146, source +1.9 kB.
Implemented in a24cca4 (code + tests), docs c4be592, shipped in 1.0.4 (ccaecbd). Evidence: aae9599; a24cca4; c4be592;
ccaecbd; ROADMAP section 1 item 7, "Item 7 research" rulings table; CHANGELOG [1.0.4].

**#8 R7: the FR_GUARD benchmark column dropped; FR_GUARD named as declined, not benchmarked (1.0.2).** The bench
reviewer found FR_GUARD near-verbatim outside (neon) code; the maintainer's ruling R7 dropped the column. Rule: a
benchmark column is code the package can defend as its own. Ruled: R7, maintainer, 2026-12-06. Evidence: ROADMAP
section 1 "Status" R7; HISTORY 1.0.2-s1 ("bench REJECTED (3 literal + FR_GUARD near-verbatim neon code, DESIGN ->
maintainer: drop)").

**#9 Item 10: the pivot boost for hump / valley / sawtooth windows (DECLINED, Q10-7 (a)).** Opened 2026-12-07 by Q7-9
(a) "(a) New item, research first (Recommended)": a new ROADMAP item 10, research rung R8 first. The boost (ADAPT9:
after a split that kept more than 7/8 of its range, move three triple-medians so the next median-of-three picks the
ninther) fixes the read counts at n = 65536 (p50 4.1 reads per element on hump, valley, sinehalf and saw2, 3.0 on
tri2, against 1.0.3's 28.2 on hump and 24.3 on valley; DETERMINISTIC). Its cost is on the time lanes, in the order the
rungs found it. R8 (2026-12-08; one QUIET `--strict` run, K = 11, 3 instances per column): lane quantile(0.5) every
form trips the kill rule (the boost as built on 24 of 24 judged rows, 7% to 36% slower than 1.0.4; the two exit-path
forms on 2 and 1 of 24); lane compute() NO VERDICT (0 of 35 gated rows judged: 1.0.4's own three instances spread 6.5%
to 34.7%). Ruled 2026-12-08 (maintainer, in chat: "Q-ids - all reccommended options - a)"): Q10-1 (a) "Hold for one
cause rung, R9 (Recommended)" (if R9 finds no form clean on both lanes, its recommendation is to decline); Q10-2 (a)
"Both questions (Recommended)" (the compute() cost; the trigger); Q10-3 (a) "Add a second flag for item 10's research
(Recommended)". R9a (2026-12-08): no form clean on both lanes; cause of the compute() cost NOT FOUND (#24). Q10-5 (b)
"One more rung, R9c: the size threshold" (2026-12-09T00:03Z). R9c: threshold 201 / 213 bytecodes (#24); quantile(0.5):
no column clean. Q10-6 (a) "R9b as rewritten: the size gate first, then the q50 instrument, then ONE strict run
(Recommended)" (2026-12-09T02:59Z). R9b (2026-12-09, QUIET `--strict`, K = 21): twelve forms built at or under 201
bytecodes (193 to 200); six pass every deterministic gate; every TMIN form still fires on levels16 at n = 4096
(PROPOSAL-item10-v4: no "larger minimum range" up to m >= 2048 stops the boost on levels16); five timed: all CLEAN on
compute() (23 of 35 rows judged), every column trips the kill rule on quantile(0.5) (26 of 35 judged; flagged rows of
all 35 gated rows: SEP_T16 and OUT_T16 one row each, flagged by the second flag only; SEP_T2x 8; OUT_T2x 10; IN_T16
29; anchor P4 7; A9SEP 2). Ruled Q10-7 (a) "Decline item 10 (Recommended)" (maintainer, in the burst's question
dialog, 2026-12-09T05:23Z): item 10 closes as declined by Q10-1 (a); not chosen: (b) "Park item 10", (c) "One more
rung, R9d: SEP_T16 and OUT_T16 only". Hump, valley and sawtooth windows keep 1.0.3's cost (#54). No planner pass, no
source edit: StatsMath.js is unchanged by item 10. Each timing is one local run on one host, one node: STATISTICAL, a
measurement. Evidence: 35f62e5, 15a34f5, 5aa735a, 24614ae; ROADMAP section 1 item 10; HISTORY item10-R8, item10-R9a,
item10-R9a2, item10-R9c, item10-R9b, item10-R9b-u1; `.handoff/archive/item10/PROPOSAL-item10.md`, `-v2.md`, `-v3.md`,
`-v4.md` (sha256 prefixes c7a7985c, 9975cde2, c2f3d8af, 8301f1fe as the ROADMAP gives them),
`.handoff/archive/item10/research/item10/` (local, untracked).

**#10 Code changes declined; the behaviour is documented instead (1.0.2 to 1.0.4).** R12: a window mixing +Infinity
and -Infinity gives avg NaN (`Infinity + -Infinity`), documented, no code change (min -Infinity, max +Infinity). R13:
a `'__proto__'` quantile key is not stored on an `out` that inherits from Object.prototype (a null-prototype `out`
gets an own key), documented, no code change. R4: -0 / +0 zero-sign differences against 1.0.1 accepted (the values
compare equal), a CHANGELOG line; the 1.0.4 fallback can again put the other zero (REPORTED, not gated). R5:
void-return only if boxing is proven, not triggered in 1.0.2 (it was triggered later, #19). Q1 (2026-12-06): 1.0.3
ships as prepared; qa findings F1 (a count >= 2^32 throws RangeError in every case) and F2 (an object count that
cannot be converted throws the conversion's own error) both fail closed, their doc sentences are fillers for a later
patch (#51). D2 (2026-12-08, plan addendum A16, "Defer past 1.0.4 (Recommended)"): qa finding F1 of the item 7 qa pass
(the `mid` wrap, #49) not worded in 1.0.4. Rule: a boundary that already fails closed is documented, not coded around.
Ruled by the maintainer as each id says. Evidence: 86b5d39; bc73d75; ROADMAP section 1 "Status" R4 / R5, section 3
(R12, R13, Q1), section 1 D2; CHANGELOG [1.0.3] Documented, [1.0.4] Changed.

**#11 R14: the strict integer ring-count guard kept over R11's literal form (1.0.3).** R11 asked for `RangeError` on
an invalid ring count; the strict guard (count must be an integer in [0, scratchpad length]) was kept: it rejects "3",
2.5, null and true; -0 is an empty window; a BigInt / Symbol count throws `TypeError`. Qa mutants of the literal R11
form failed 5 tests, and a `>=` mutant failed RC7 and RC8 (HISTORY 1.0.3-s4). Rule: validate the shape, not the one
case that was reported (law 12). Ruled: R14 (2026-12-06). Evidence: 86b5d39; ROADMAP section 3 R10 / R11 / R14;
HISTORY 1.0.3-s3, 1.0.3-s4.

**#12 D1: 1.0.3 ships without a re-bench; the speed cells stay labelled as the 1.0.2 build.** The README / llms.txt
speed cells stay the numbers measured on the 1.0.2 build (sha256 e2d21cc5), labelled as such; a quiet `run --strict`
re-bench on the 1.0.3 build stays deferred (#50); retargeted 2026-12-10 to the current shipped build (#50). The README
m3killer cells likewise stay a measurement of the 1.0.2 build, before the guard (CHANGELOG [1.0.4] Documented). Rule: a
number is labelled by the build it measured (law 13). Ruled: D1, maintainer, 2026-12-06. Evidence: bc73d75; ROADMAP
section 3 D1; CHANGELOG [1.0.4] Documented; `.handoff/archive/1.0.2/bench/RUN-20261206T061726Z.txt` (local, untracked).

**#13 Leads not taken: unit plan item 6 dropped; the min === max shortcut not adopted.** Item 6 (the p99 select on
[idx01, count-1]) was DROPPED 2026-12-04: it trims about 1% of the range (gain about 1%, nominal). Round 5's if (min
=== max) in compute() read 3.03x-3.05x on all-constant windows, 1.00x elsewhere (NOISY-grade load; REPORTED); the
shipped file has no such shortcut and no ruling on it is recorded. Rule: a lead not taken is recorded with its
measured gain and tier. Evidence: ROADMAP section 1 unit plan item 6, "Round 5" (Facts that hold; Decision lead).

**#63 acc: accumulator split of compute() declined (Q-ACC1 (a), Q-ACC2 (a), Q-ACC3 (a)).** Tried: compute()'s one-pass
loop (StatsMath.js:186-193 at 826ccf8, sha256 4c7f828a) split across 2-4 accumulators, five columns built from that file
with only the loop replaced: U2 (unroll x2, nothing split, 8a2e1989), MM2 (min / max split, 13087508), S2 (sum x2,
35854be1), S2MM2 (both, 082688db), S4 (sum x4, unroll x4, 6f5d8678); control CTL = 826ccf8, OLD = v1.0.4 (ccaecbd,
1642f467); Apple M4 Pro, node v26.8.2. H-ZERO CONFIRMED (DETERMINISTIC): compute() keeps the FIRST-seen extreme on a tie
and -0 === +0, so MM2 changes the sign of a zero min in 156 windows and of a zero max in 148, all zero ties (derived),
e.g. [1, -0, +0] min -0 -> +0, while 186 / 186 package tests still passed (an unpinned output). H-EXACT CONFIRMED on the
grid only (DETERMINISTIC, 6790 windows): the sum split is bit-identical to 1.0.4 where sum |v| < 2^53 * q (q = the
window's smallest float32 quantum); "the exact sum fits 53 bits" is NOT the predicate: [2^60, 1, -2^60] gives CTL avg 0
and S2 1/3. Drift appeared only on the synthetic wide / tinybig windows (max S2 676 ulp, S4 2338 ulp vs 1.0.4); outside
the predicate bit-identity is unproven. Bytes (DETERMINISTIC): compute() "Bytecode length" 285 -> U2 458, MM2 494, S2
466, S2MM2 505, S4 649, so every split form is past TurboFan's 460 single-callee limit. Inlining (DETERMINISTIC):
TurboFan identical to CTL in every column; Maglev a real call in every column ("size (285) >= max-size (100)" for CTL,
"exceeds bytecode limit" for MM2 / S2 / S2MM2 / S4); H-BUDGET (a caller inlining compute) was NOT tested. R3 torture
PASS in every column (law 2 held). R4 (STATISTICAL, ONE `--strict` run, 04:56:15Z-05:02:13Z, host QUIET at start, load1
1.92 -> 2.64 at end, one host): the compute lane, which decides, gave NO VERDICT (CTL's own instances spread > 0.05 in
34 of 35 rows, 1 judged row, A/A rule not met), so every column is DECLINED for unreadability by the pre-registered
INTAKE section 3, not for a measured slowdown or speed-up. The loop lane is REPORTED only (INTAKE section 3 bars it from
deciding): S4 0.914-0.920 of CTL by judged-row medians (worst judged row 0.928), U2 1.042-1.058, S2 1.024-1.049, MM2
1.036-1.048, S2MM2 1.030-1.056, all four KILL; the reading that unrolling x2 alone (U2) costs the loop and that S4's
sums' share is not separable from its unroll x4 is post hoc interpretation, as PROPOSAL section 7 labels it. Rule: a
split reduction is declined when it changes an output the suite does not pin (here the zero sign) or breaks bit-exact
parity, whatever its speed; it bears on law 6 (bytes 285 -> 458-649), law 7 (control spread demoted 34 of 35 rows), law
8 (no form clean on both lanes; the deciding lane void), law 9 (pre-registered rule, post hoc reading labelled), law 11
(an oracle with === cannot see -0 versus +0; the zero sign was unpinned) and law 13 (numbers from this cycle's logs
only). Ruling: Q-ACC1 (a) "Decline now (Recommended)" (MM2 and S2MM2 declined), Q-ACC2 (a) "Decide by rule after R4
(Recommended)", Q-ACC3 (a) "No, parity stays (Recommended)" (bit-exact avg parity with 1.0.4 is binding, so no sum split
can be adopted whatever R4 shows), Q-ACC4 (a) "LEDGER + test FILLERS (Recommended)"; maintainer, question dialog,
2026-12-10T04:12:01Z. The zero sign is now pinned by test/zero-sign.test.mjs (exhaustive n <= 6 {+0, -0, 1, -1} grid,
strict Object.is against a sequential oracle; MM2 fails it), added in the same commit stack. Related: #10 R4 (accepted
vs 1.0.1) and #59 (REPORTED on the 1.0.4 fallback path) record the earlier zero-sign differences; #25 is the
control-split pattern (named, not proven). Evidence: 826ccf8; `.handoff/archive/1.0.6/PROPOSAL-acc.md`,
`.handoff/archive/1.0.6/research/acc/` (INTAKE.md, PROGRESS.md, logs/r4-compute.log, logs/r4-loop.log,
cand/MANIFEST.txt) (local, untracked); `.handoff/archive/1.0.6/acc-burst/evidence/r2-a.log`, `r2-b.log`, `r2-c.log`
(local, untracked; zero-sign test runs: HEAD 4c7f828a pass, 1.0.4 1642f467 pass, MM2 13087508 fails 2 / 2 with 112 of
5460 windows per field); HISTORY acc.

**#64 zig-wasm: a Zig / WebAssembly port of compute() measured (not adopted; no build ruling taken).** Tried: the
compute() algorithm (NaN compaction, avg / min / max pass, guarded quickselect, coldSelect) ported to Zig 0.17.1
(wasm32-freestanding, ReleaseFast, stripped), scratchpad inside wasm linear memory so copyTo writes it directly, a thin
JS wrapper with no quantile() and no capacity checks. Three kernels: SCALAR (stats_scalar.wasm 50dc5e9e), SIMD (f32x4
min / max, f64x2 sum, Zig @min / @max; 2c395be3) and SEL (SIMD with @min / @max replaced by @select; ccc8f1cc); control
JS = StatsMath.js 4c7f828a; Apple M4 Pro, node v26.8.2. Parity (DETERMINISTIC, 7277 windows, strict Object.is on all
five outputs): SCALAR 0 differences; SIMD and SEL each give another zero sign for min in 475 and for max in 475 of the
5460 n <= 6 {+0, -0, 1, -1} windows, and avg 0 instead of 0.25 on [2^60, 1, -2^60, 1]; avg was bit-identical on the
uniform, nan10 and constant windows run. Must-fail control: SCALAR with coldSelect emptied differs on 3 of 4 m3killer
windows. Timing (REPORTED, two `--strict` runs, ended 2026-12-12T01:46Z and 01:50Z, host QUIET at start, 11 rounds of
one fresh process per engine and cell, median of the per-round JS / engine ratios, above 1 = faster than JS; a cell
whose JS / JS twin has a median off by more than 0.05 gets no verdict. That rule reads the median, not the spread law 7
asks for: single-round JS / JS ratios ran 0.75-1.27 in run 1 and 0.84-1.13 in run 2). Run 1, uniform n = 1024: SCALAR
1.32, SIMD 0.62; SIMD was slower than JS in all 15 uniform / nan10 / constant cells (0.48-0.87, two of them no-verdict)
and faster only on m3killer (1.24-1.45, n = 4096 no-verdict). Run 2 (added after reading run 1, so post hoc), uniform n
= 1024: SCALAR 1.31, SEL 1.51 (medians JS 3940 ns, SCALAR 3032 ns, SEL 2658 ns); SEL 1.30-1.76 on uniform and nan10,
0.90-1.12 on constant (one no-verdict cell). SCALAR over all cells, no-verdict ones included: 1.13-1.58 (run 1) and
1.01-1.55 (run 2) on uniform and nan10, 1.50-2.33 on m3killer (run 1 only), but below 1 in every constant cell,
0.80-0.98 (run 1) and 0.80-0.97 (run 2). The gate's 1.25 threshold judged SIMD (run 1: 3 PASS, 13 FAIL, 3 no-verdict)
and SEL (run 2: 10 PASS, 4 FAIL, all on constant, 1 no-verdict), never SCALAR. Mechanism of the SIMD loss: the emitted
loop calls fminf and fmaxf once per lane, 8 calls per NaN-free block of 4 samples (DETERMINISTIC, simd_dbg.s); SEL's
loop is the same except that f32x4.pmin / pmax replace those calls, and on uniform and nan10 the loss is gone (a
cross-run reading: SIMD and SEL were never timed in one run). Not run: torture or any allocation / GC measurement of the
wasm path, other node versions, other engines, browsers, a SIMD kernel that keeps the sum and min / max sequential.
Rule: read the emitted code before calling a SIMD kernel slow or fast, and a wasm kernel owes the same bit-exact parity
as a JS one, so the split sum and min / max of SIMD and SEL are out under #63 whatever their speed; it bears on laws 3,
7, 9, 10, 11 and 13. Evidence: 1492a04; `.handoff/zig-wasm/` (kernels/, harness/, logs/gate.log, logs/gate2.log,
logs/parity2.log) (local, untracked).

---

**#65 aqs: the adaptive select for p01 / p99 declined (DECLINED, Q-AQ8 (a)).** Tried (ROADMAP item 11): one step before
the shipped guarded select, for a rank near either end, that takes the median of small-group minima (or maxima) as the
pivot (Alexandrescu, SEA 2017); final form TAIL4 = the step from 512 samples up, ranks within 1/16 of an end, every
second element sampled (sha256 475cc2c4), against StatsMath.js 4c7f828a (1.0.6). Correct (G1, 163,901 selections, 0
failures) and 0 B/op on node 18 to 27 (DETERMINISTIC). Three pre-registered `--strict` timing runs, K = 15, node
v26.8.2, one host, each QUIET at start (STATISTICAL): run 1 VOID (#66); run 2 (2026-12-15, VALID) ADVANCE for TAIL3
(bound 1/6), whose bound then read up to 30% more elements than the shipped select at its edge, hence TAIL4; run 3
(2026-12-22, VALID, 212 of 216 cells judged, host QUIET at start, load1 2.30, baseline 1.34) DECLINE for TAIL4 with the
step from 512, 256 and 128 samples. What stops all three: quantile(0.95) on a noisy ramp, 1.19 to 1.21 at n = 1024 and
1.30 to 1.32 at 4096 (slower in 15 of 15 rounds at 4096), on a lane run 2 never timed; mechanism OPEN (not looked at).
REPORTED, deciding nothing: on node v24.22.3 compute() at n = 64, where the step never runs, read 3.5% to 13% slower in
23 of 36 cells. INFERRED: the loss traced (untimed) on node 24 in the final form, `_partition` out of the caller's
inlined loop (1.0.6 5 of 5 inlined, TAIL4 0 of 5); its cause is OPEN: `_calcQuantile` grows from 209 to 228 bytecodes,
but TAIL5, cut to 123, lost it too. Not adopted, though compute() read 2.4 to 3.5 times faster on random data from n =
128 up. Rule: before a release question, time every rank a change reaches (here p05 / p95, not only p01 / p99 / p50) and
the node versions it ships to; reopening needs a new mechanism for the noisy-ramp quantile(0.95) loss and for the node
24 small-window loss. It bears on laws 6, 8 and 9. Ruling: Q-AQ8 (a), maintainer, in chat, 2026-12-22 ("Close and record
it"); the runs on Q-AQ3 (a), Q-AQ2 (a), Q-AQ7 (a), 2026-12-15. Evidence: 5ed9163; ROADMAP section 1, item 11;
research/adaptive-select.md; `.handoff/PROPOSAL-aqs.md`, `.handoff/aqs/run2/RESULTS-run2.md`,
`.handoff/aqs/run3/RESULTS-run3.md` (local, untracked).

---

## B. Defects found and fixed

**#14 1.0.1: quickselect was O(n^2) on duplicate-heavy windows (fixed in 1.0.2).** `_partition` (StatsMath.js:152-172
at the 1.0.1 build) was a Lomuto partition with `arr[j] <= pivot`: on a window where many samples equal the pivot
every equal element goes left, the pivot lands at `right`, and each pass removes one element. Telemetry hits this
often (vsync-locked frame times, quantized sensors, idle counters, a constant reading). Measured (PRELIMINARY): a
constant window of n = 4096 cost about 7.2 ms per compute() quantile pair against about 10 us for a duplicate-safe
partition. Median-of-three protects sorted input only. Fix: proposal 2, median-of-three plus a sentinel-guarded Hoare
partition whose scans stop on equal elements. Gate (DETERMINISTIC, fails on 23cddb4): element reads counted through a
Proxy at n = 4096, constant 8.03n, sorted 4.04n, reverse 5.04n, levels16 6.22n, uniform 5.10n, frametime 5.47n,
asserted below 20n (1.0.1 aborts the gate at 20n on constant and levels16); a post-condition row on `_partition` (n =
2..40, every k). Rule: gate the work, count reads (law 3, #30). Evidence: 70d829a; CHANGELOG [1.0.2] Fixed; ROADMAP
section 1 "Defect", unit plan items 1-5; HISTORY 1.0.2-s1.

**#15 1.0.1: `compute()` allocated 32 B and `quantile()` 16 B per call on fractional windows (fixed in 1.0.2).** The
keyed store `out[key] = value` with a dynamic key boxes a 16 B HeapNumber per store (two in `compute()`) on node
v26.8.2, even with the helper inlined; named stores (`out.p01 = v`) and typed-array slots do not. The first suspect
(void-return) was wrong; only an isolation probe (named vs keyed vs slot vs void variants, new_space delta, minimum
over windows minus the empty-loop baseline) found the keyed store; TurboFan had inlined `_quickSelect`. Once two or
more distinct custom keys hit one keyed-store site, even the default key boxes unless it has its own named fast path,
hence the documented limit: a custom `quantile` key is 0 B/op only while it is the only custom key in the process;
after two or more distinct custom keys each custom-key call allocates one 16 B HeapNumber (#59). The README had
claimed zero allocation. Fix: `_calcQuantile` returns the selected index, callers read `scratchpad[idx]`; default-key
paths read the empty-loop floor (0.09-0.15 B/op, DETERMINISTIC, `npm run torture`: 24 retained-bytes lanes under the 1
B/op budget, 24 GC-census lanes 0 major / 0 minor; 25 each from 1.0.4). Do not use `total_allocated_bytes` for B/op:
it reads about 200 B/op on an empty loop. Ruled: R6 (the keyed-store box is fixed in 1.0.2, A-5), 2026-12-06. Rule:
probe before trusting a zero-GC claim (law 2). Evidence: 70d829a; CHANGELOG [1.0.2] Fixed / Changed; memory note
`keyed-double-store-boxes` (local); HISTORY 1.0.2-s1.

**#16 1.0.1: `quantile()` was not fail-closed on a bad `p`, and `p = -0` made a -0 index (fixed in 1.0.2).** NaN,
undefined and strings wrote `undefined`, an empty window wrote 0, and null / booleans / numeric strings were coerced.
Rulings: R8 (p = NaN writes NaN), R8b (any non-number p writes NaN, checked before `copyTo`, also on an empty window),
R9 (the clamp is `p <= 0`, so p = -0 gives a +0 index; pinned by quantile-p P8, not by a bytes/op lane because it
passed on the old builds, #31). Gate: `test/quantile-p.test.mjs`. The value returned is unchanged. Rule: law 12.
Ruled: R8, R8b, R9, maintainer, 2026-12-06. Evidence: ab78d92; CHANGELOG [1.0.2] Fixed; ROADMAP section 1 "Status";
HISTORY 1.0.2-s2.

**#17 1.0.2: an invalid ring count was read as a window length (fixed in 1.0.3).** 1.0.2 zeroed `out` (null / negative
/ NaN / undefined count), coerced numeric junk (`"3"` and `2.5` read 3 samples, `true` read 1), read past the copy and
wrote garbage (count > capacity on a non-checking ring), or hung (Infinity); a destroyed instance whose ring returned
0 wrote zeros. Fix: RangeError when `copyTo` returns a count that is not an integer in [0, scratchpad length], for
every ring (thrown after the copy: `out` untouched, scratchpad contents unspecified; the invalid-`p` check still runs
first); after `destroy()` a call that reads the ring throws TypeError (decision (e)). Rulings R10, R11, R14 (#11), R15
(`test/qa-boundary.test.mjs` uses the real `@zakkster/lite-ring-buffer` through a local suite symlink). Gates:
`test/ring-count.test.mjs` (22 tests), `test/qa-boundary.test.mjs` (51), `npm test` 166 (DETERMINISTIC). Qa: frozen
721d574 failed 16 and passed 6. Evidence: 86b5d39; bc73d75; CHANGELOG [1.0.3]; ROADMAP section 3; HISTORY 1.0.3-s3,
1.0.3-s4.

**#18 1.0.3 and earlier: an input built against median-of-three was O(n^2) (fixed in 1.0.4).** McIlroy's antiqsort
built against the exact shipped `_quickSelect` read, on 1.0.3, 1030.3 reads per element for the pair (p01 then p99) at
n = 4096 (262.5 at n = 1024, 4102.0 at 16384; quadratic, x4 per x4 n), 771.5 for p50 at n = 4096, against 5.1 and 3.5
on uniform; compute() cost 1.24-1.59 ms on the killer against about 12.6 us on uniform (QUIET non-strict, REPORTED).
The killer is fragile (rotated by one sample it reads 5.7 per element) but was recorded as a Known limitation in
CHANGELOG [1.0.2] and stayed through 1.0.3. Fix: a work budget of `n * 2 * bitlen(n)` scanned elements (`bitlen(n) =
32 - Math.clz32(n)`), then a cold heap select on the range left (the research guard WLF_HEAP, which the code unit made
byte-equal): 48.70 reads per element on the pinned killer (gated below 60, `test/guard.test.mjs` G1, DETERMINISTIC);
own adversary at n = 256 / 1024 / 4096 / 16384 pair 28.7 / 42.6 / 68.9 / 91.9 (O(n log n), not linear). Gates G1 (read
count), G2 (fallback oracle on a budget-zero twin: 10,296 cases), G3 (bytes/op), G4 (parity of the 63-row grid against
the 1.0.3 golden) each carry a must-fail control; G1, G2 and G3 fail on the 1.0.3 build (#33). Release-time: the
release check (#36). Evidence: a24cca4; c4be592; ccaecbd; CHANGELOG [1.0.4]; ROADMAP section 1 item 7; HISTORY
item7-code, item7-u1-finish.

**#19 1.0.3: `compute()` boxed 15.9 B per call on a fractional median-of-three killer window (fixed in 1.0.4).** One
boxed double per call from the old `_quickSelect` return value, measured on the pinned killer's +0.5 twin; found while
building the item 7 gate (the 1.0.3 build failed G3). Fix: `_quickSelect` returns nothing (Q7-4 (a), #7); the path is
gated under 1.0 B/op with an allocating control that must read at least 16 B/op (DETERMINISTIC, G3). Rule: law 2;
supersedes R5's "not triggered" (#10). Ruled: Q7-4 (a), maintainer, 2026-12-07. Evidence: a24cca4; CHANGELOG [1.0.4]
Fixed; HISTORY item7-code.

**#20 Suite-law gaps in 1.0.1, closed in 1.0.2.** Found while reading the package: tests ran on vitest (R1: 1:1 port
to `node:test`); `StatsMath.test.js:127-135` gated a timing claim with a fixed `elapsed < 50` ms threshold inside the
deterministic suite (a STATISTICAL claim in the wrong tier; replaced by the read-count gate, #30); no torture harness
and no CHANGELOG.md (added, R2: torture devDeps lite-gc-profiler and lite-leak via local suite symlinks); non-ASCII
characters on `StatsMath.js` lines 5, 11, 29, 85, 93, 121 and 151 (found by the round-5 review, fixed;
`test/hygiene.test.mjs` gates ASCII); no `.gitignore` for `/.handoff/` (c21269e); README / llms.txt claims rewritten
to measured, tiered statements (the old unmeasured average-case, timing-budget and heap-growth claims removed). R3:
the 1.0.2 release held until the quiet-host bench filled the README speed cells (`bench/readme-gate.mjs` in
`prepublishOnly`). Rule: law 3, law 13. Evidence: 70d829a; c21269e; 721d574; CHANGELOG [1.0.2]; ROADMAP section 2,
section 1 "Status" R1 / R2 / R3.

**#60 Q-MW1 (a): the constructor caps capacity at 2^31 (fixed 2026-12-10; shipped in 1.0.5, 39c3418).** Closes #49.
`_partition`'s `mid = (left + right) >>> 1` wraps once left + right >= 2^32, which needs a window of at least 2^31 + 2
samples and a rank k >= 2^32 - count + 1; on 1.0.4, 7 of 9 such selects (entered at the internal range [2^31, 2^31 + d],
d = 1..9) returned a wrong value without throwing. CONFIRMED in a research probe on a virtual Proxy window (one run,
node v26.8.2, 2026-12-09; no real 8 GiB array was built;
`.handoff/archive/1.0.5/mid-wrap/logs/probe-20261209T221636Z.log` (local, untracked), not shipped). Fix on the cold
path: the constructor throws `RangeError` (`LiteStatsMath: capacity must floor to an integer in [1, 2147483648] (got
<input>)`, the raw input) when `Math.floor(capacity) > 2^31`, before the scratchpad is allocated; a Symbol capacity or
an object whose string conversion throws still throws its conversion error (TypeError for a Symbol or
Object.create(null)). A public contract change: 1.0.4 accepted those capacities. Gate: `test/capacity.test.mjs` (7
tests, a stubbed `Float32Array` so nothing large is allocated); the 1.0.4 build fails CAP3-CAP5 (run-fix log: `npm test`
186 tests, 186 pass, 0 fail; torture GATE ok). Rule: law 12; law 6 (fixed on the cold path, hot bytes identical); law 1
(the gate fails on the old build). Ruling: Q-MW1 (a) "Cap capacity at 2^31 (Recommended)", maintainer, 2026-12-10, in
chat, question dialog. Tier: DETERMINISTIC (the gate); the probe is DETERMINISTIC research, one run. Counts read at
StatsMath.js 4c7f828a / test/capacity.test.mjs 11db2544; the 1.0.4 build is 32cffa7 = ccaecbd bytes (1642f467).
Evidence: `.handoff/archive/1.0.5/PROPOSAL-mid-wrap.md` (local, untracked); `.handoff/archive/1.0.5/cap/` (local,
untracked); CHANGELOG [1.0.5]; 39c3418 (released as 1.0.5, ea83404).

---

## C. V8 / engine / host lessons

**#21 A non-inlined function that returns a fractional double boxes it (round 5 mechanism; fixed in shape by the void
return).** Round 4's 65-194 B/op on Floyd-Rivest was HeapNumber boxing, 16 bytes per return from a function that is
not inlined. Controls (reviewer CONFIRMED): FR_RET (returns `a[k]`) reads 64.0 B/op on fractional input and
0.0000-0.0328 on integer input, same code; FR_RET and FR_VOID differ only by `return a[k];`; void-returning selectors
read 0.0000-0.05 B/op (alloc-per-op `--max 0.1` PASS) at n = 1024 / 4096, also on the killers. allocation-diff
`--zero` (v3, warmed) read ZERO for P2, FR_SPLIT, SHARED_G and compute() with FR_SPAIR; NOT proven: ZERO for FR_GUARD
itself (v1 / v2 read NONZERO, P2 too, "likely a harness artifact"), node 22 / 24 (only v26.8.2 ran). In the shipped
code P2 already read 0 B/op because TurboFan inlined it (#22); the 1.0.3 return value boxed 15.9 B per compute() on
the killer window (#19; no source records whether that return was inlined: the mechanism there is INFERRED from this
entry, not traced). Rule: a hot path's value stays in a typed-array slot; void-return selectors with the caller
reading `arr[k]` (law 2). Tier: B/op counts DETERMINISTIC; the node-version scope is a limit (#57). Evidence: ROADMAP
section 1 "Round 5" (Facts that hold); a24cca4; memory note `keyed-double-store-boxes` (local).

**#22 TurboFan inlines `_partition` (bytecode size 217) into `_quickSelect`.** From `node --trace-turbo-inlining`
(round 3): "Inlining ... _partition into ... _quickSelect"; the call is gone in the optimized code; hand-inlining read
0.98x to 1.01x at n = 4096 (#2). The ROADMAP records the caveat: this holds while `_partition` stays small and
monomorphic; a much larger body (over TurboFan's inlining budget) or several receiver shapes could stop it. Tier:
trace lines DETERMINISTIC on node v26.8.2 only. Rule: law 6. Evidence: 70d829a; ROADMAP section 1 "Round 3";
`.handoff/archive/1.0.2/research/quickselect/inlining-trace.txt` (local, untracked).

**#23 A rarely-run branch can cost the whole function after it fires (item 7 research, 2026-12-06).** The pivot boost
read at parity until it first fired; after that `quantile(0.5)` was 9% to 38% slower on scan-heavy windows (sorted,
constant, frametime; PRELIMINARY, R6; 6% to 36% in the QUIET strict run) with identical element reads (DETERMINISTIC),
at n = 4096 as well as 65536. Which variant "passed" a strict run depended on which rows ran before it; a
recommendation was withdrawn twice. Trace (deterministic lines): every column deoptimizes `quantile` once at the boost
condition; the slow column (A9W8_MOM) deoptimizes again inside the inlined `sort3` and then compiles `_quickSelect` as
a separate top-tier function, the fast column (A9WL_HEAP) does not. H3 (inlining shape) supported; H4 (initialiser)
not the cause; H2 (tier) untested, the tier decoder was VOID; no disassembly, so why the recompiled shape scans slower
is unknown. INFERRED mechanism (memory note, labelled by it as a why): the first execution deoptimizes the optimized
caller whose rare path had been inlined with no feedback. The shipped guard has no pivot change and a void
_quickSelect, but its cold fallback is itself a rare path: the block right after it first fired read 1.249 on
sorted@4096 (#28; waived as a transition, #37). Rule: pre-register an "after it fired" sequence (law 5, #41): run the
block, make every rare path execute, repeat the same rows, also run the target rows alone; compare element reads
first, equal reads plus different time means compiled shape, so trace one column per process. Evidence: ROADMAP
section 1 "Item 7 research" (after-it-fired paragraph, Open 3); memory note `rare-path-after-fire-timing` (local);
`.handoff/archive/1.0.4/research/item7/PROPOSAL.md` 4.7 / 4.8 (local, untracked).

**#24 The `compute()` cost of the pivot boost tracks `_quickSelect`'s bytecode size on node v26.8.2 (mechanism not
established).** R9a (2026-12-08; one QUIET `--strict` run, K = 11): compute() judged 5 of 35 gated rows (30 noisy);
every column tripped the kill rule, counted as flagged rows of all 35 gated rows (Q10-3 (a)'s second flag applies
whatever the control's spread): DET_ONLY (214 bytecodes) 1 (FLAG1 1, FLAG2 0), PAD_QS (213) 15 (3, 14), A9OUT 14 (3,
13), A9SEP 15 (4, 14); pooled median ratios to 1.0.4 over the 35 gated rows 1.079 / 1.104 / 1.105 / 1.092; the
pre-registered decision table: cause NOT FOUND. Post hoc, not the rule's verdict: the two columns holding no boost are
slow too. R9c (2026-12-09; QUIET `--strict`, K = 21, 3 instances, five 1.0.4 control instances): P1 .. P5 are 1.0.4
with a pad that can never run (165 / 177 / 189 / 201 / 213 bytecodes; 1.0.4: 146); P1 .. P4 CLEAN on compute() (pooled
1.012 / 0.983 / 0.996 / 0.980), P5 (213) trips on 16 rows (1.100), PAD_QS on 14 (1.086), A9SEP (211) on 13 (1.079):
THRESHOLD, the largest free size 201, the smallest that costs 213, nothing built between. R9b reproduced it (anchor P4
at 201 CLEAN, A9SEP at 211 KILL on 20 rows). Limits stated by the ROADMAP: a property of this V8 version, located
between two columns 12 bytecodes apart; no trace and no mechanism; lane compute ended at load1 2.60 above the lock's
NOISY bound. Rule: law 6; forms built for item 10 were limited to 201 bytecodes or fewer (Q10-6 (a) step 0). Evidence:
15a34f5; 5aa735a; 24614ae; ROADMAP section 1 item 10; HISTORY item10-R9a2, item10-R9c, item10-R9b;
`.handoff/archive/item10/PROPOSAL-item10-v2.md`, `-v3.md`, `-v4.md` (local, untracked).

**#25 Control instances of one build differ in compiled state (R9a, named, not proven as the cause).** On compute()
1.0.4's own instances split (6.5% to 34.7% in R8; "in R8e on one of the three pre-fire rows already"). R8's inference
(the class shared with the SLOW control) was not confirmed by R9a; named instead: in every gated row the first-loaded
control instance has the standalone `_calcQuantile` as TurboFan code and the other four as Maglev code. On
quantile(0.5) the control is split too (tight in 11 of 35 rows) with no status difference and no named cause. R9c
answered by discarding the first-loaded instance in the instrument (#40). Rule: judge a candidate against the
control's own spread, not an assumed-uniform one (law 7). Tier: STATISTICAL; one host. Evidence: 15a34f5; 5aa735a;
ROADMAP section 1 item 10 (R9a); HISTORY item10-R9a2.

**#26 Summarising `--trace-turbo-inlining`: attribute by the ROOT address, never by position (R9a).** The first
summariser cut each compile's lines at the next `[` line and produced a false finding ("closures of one column inline
different callees"); a reviewer caught it as a DESIGN blocker and a question drafted on it (Q10-4) was withdrawn. V8
prints these lines from compile threads, in pieces, with other lines in between; 1% to 3% of lines are split mid-line;
anonymous functions print with an empty name. Rule: attribute every `Inlining A into ROOT` line by ROOT's address to
the compile of that closure open between `[compiling method ... (sfi = 0xR) ... (target TURBOFAN_JS)` and its
`[completed compiling` line; parse addresses with `[0-9a-f]+`, allow empty names, count split lines as "maybe", and
have the reviewer re-derive one column by hand. The repaired reading (`r9a-trace-tree.py`, then `r9a-trace-sum.py`)
was logged before the timed run. Evidence: HISTORY item10-R9a, item10-R9a2; memory note
`v8-inlining-trace-by-root-address` (local).

**#27 The cold fallback allocates once per process (warm-up), then 0 B/op.** The first cold fallback op in a process
allocates, 0.44-0.56 MB across the fallbacks measured, 0.46 MB for WLF_HEAP (a research figure, "nominal" until
re-measured on the implemented code); the shipped docs word it "nominal, not gated: on the order of 1 MB of new space
for the first `compute()` on the pinned killer's +0.5 twin, n = 4096". The warm-up is per process, not per instance,
and the 1.0.3 build reads the same order. Ruled: Q7-5 (a) "Accept, document (Recommended)", maintainer, 2026-12-07.
Tier: REPORTED / nominal. Evidence: a24cca4; c4be592; CHANGELOG [1.0.4] Documented; ROADMAP section 1 "Item 7
research" rulings.

**#28 The baseline's own timings depend on process history (item 7 research).** 1.0.3 read 6850 -> 5333 -> 5212 ns on
sorted@4096 across three blocks with no fire, about 24% faster between block one and three; hump / valley at n = 1024
after block one also; the candidate reached the same speed one block later. The only row more than 5% slower on all
three instances was block two right after the fallback first fired (WLF_HEAP quantile(0.5): 1.249 against 1.010 and
1.000; QUIET `--strict`, R7). Reading the third block is post hoc. The cause is unknown (Open 3). Rule: check the
baseline's instances on a repeated block too (#23). Evidence: ROADMAP "Item 7 research" (sorted@4096 second-block
transition, Open 3); memory note `rare-path-after-fire-timing` (local).

**#29 Natural structured windows cost 1.0.3 about 1.5 * log2(n) * n at the middle quantiles; random windows never
passed 6.07n.** Random windows never passed 6.07n of work in 1,237,000 selects (n = 9 to 65536, six distributions;
work W = sum of partitioned range lengths; DETERMINISTIC). Windows with one rise and one fall (hump, valley, half
sine) or two ramps (sawtooth) have first / middle / last (low, high, low), so the median of three is a low value: W /
n at n = 1024 / 4096 / 16384 / 65536 / 262144 is hump p50 13.44 / 17.50 / 20.87 / 26.60 / 28.55; saw2 p50 13.82 /
17.77 / 21.76 / 25.75 / 29.75; uniform p50 2.79 / 2.39 / 1.98 / 2.56 / 3.25. Not adversarial and not fragile (256
phases of sine / triangle / sawtooth: worst 21.84n at n = 16384). This decided the design (#6, #7). Evidence: aae9599;
ROADMAP section 1 "Item 7 research" (Natural windows).

---

## D. Test-gate and measurement lessons

**#30 Gate the work by counting reads, not by timing (1.0.2).** The fixed `elapsed < 50` ms case (#20) was replaced by
a read-count gate: a plain Array behind a Proxy counting `get` on index keys, constant window n = 4096, reads below
20n, with a revert check against the frozen build that must go red (it aborts at 20n on 1.0.1 for constant and
levels16). R1: the 1:1 vitest port replaced the 50 ms case with that gate. The shipped counts (1.0.4: every row reads
2 elements fewer than 1.0.3, whose return value was one counted read per select) stay DETERMINISTIC in `npm test`.
Rule: law 3. Evidence: 70d829a; CHANGELOG [1.0.2], [1.0.4] Changed; ROADMAP section 1 unit plan item 3, section 2.

**#31 A bytes/op lane for a box that exists only below V8's top tier passes on the old build (1.0.2).** The -0 index
from `Math.round((n - 1) * -0)` read below 1 B/op on the old builds too (a literal -0 is constant-folded and earlier
lanes warm the call site); it only showed in warm-up windows 2 to 8 (+16 to +32 B/op), so the lane had no teeth. Fix:
pin the mechanism deterministically (quantile-p P8, e.g. `Object.is(_calcQuantile(n, -0), 0)`), run the lane against
the frozen build before trusting it, and in docs call the old cost "a non-Smi double index", not "boxed", unless a
gate measures it. Rule: law 1. Evidence: ab78d92; CHANGELOG [1.0.2] Fixed; memory note `tier-dependent-box-gate`
(local).

**#32 A B/op window that allocates near or past the new space reads low (item 7 review r1, 2026-12-07).** `steady()`
in `test/hygiene.test.mjs` and `test/guard.test.mjs` is valid only while one window's total allocation stays well
under the new space (1,048,152 B after gc() on node v26.8.2). The G3 control at 104 B/op x 10000 ops = 1.044 MB sat
within 1% of the limit; a 208 B/op control wrapped the space once and READ 103 B/op, because `steady()` drops a
scavenged window only when its delta is negative. The fix was one allocation per two calls (52 B/op, half the space),
valid from 1x to about 1.9x the op count. The floor: a window costs a fixed 2-3 kB, so 2000-op windows cannot read
under 1.0 B/op (use at least 10000 ops and subtract the empty-loop baseline). Rule: compute bytes per window = B/op x
OPS, keep it at or under about half the new space, print the control's number. Tier: DETERMINISTIC. Evidence: a24cca4;
HISTORY item7-code; memory note `bop-window-new-space-wrap` (local).

**#33 Every gate carries a must-fail control and fails on the old build.** Instances: `test/guard.test.mjs` G1-G3 fail
on the 1.0.3 build (10 passed, 3 failed on the frozen 1.0.3: HISTORY item7-u1-finish) and G4 is a parity golden cut
from the 1.0.3 build (`test/golden/parity-86b5d39.json`; 63 of 63 grid rows, scratchpad bytes included); the README's
zero-GC headline is paired with the 64 B/op boxing control that proves the gate bites; torture has leak switches (both
leak switches trip retention lane R3, whose 512 cycles of `compute()` on the +0.5 twin run the cold fallback each
cycle); the bench carries a SLOW must-fail control and an A/A twin and checks its oracle first; the killer fixtures
(two pinned Float32 n = 4096 windows) are sha256-checked at load and a missing file fails, it never skips. Rule: law 1
("Before `/release`, revert-check the new gates"). Tier: DETERMINISTIC. Evidence: a24cca4; 1ffe076; CHANGELOG [1.0.2]
Added, [1.0.4] Added; HISTORY item7-u1-finish.

**#34 Benchmark data from a float-multiply LCG is periodic (data-quality correction, 2026-12-04).** Every bench script
of rounds 2 to 5 drew "random" data from `seed = (seed * 1103515245 + 12345) >>> 0` with no `Math.imul`; the product
exceeds 2^53, so low bits are lost. The round-5 review measured cycle lengths of 419 and 6063 for the seeds it checked
(12345, the seed of rounds 3-4, gives 6063) and the low 3 bits never set. At n <= 4096 a "uniform" window is one stretch
of that cycle; at n = 65536 the data repeats, so every n = 65536 "uniform" / "levels16" / "frametime" timing in rounds 4
and 5 ran on periodic input. Read counts at 65536 match a true uniform (xorshift probe: P2 6.14 against 6.28 reads per
element); the timings on a true uniform are UNVERIFIED (#58). Rule: an integer PRNG (`Math.imul` LCG or xorshift) with a
recorded seed (the item 7 research used xorshift32, seed 0x9E3779B9); also, "0 / 2,000 false triggers" over seeds giving
about 420-430 distinct arrays, mostly rotations of one period-419 sequence, is not evidence. Tier: REPORTED. Evidence:
ROADMAP section 1 "Data-quality correction"; `.handoff/archive/1.0.2/research/neon-review/` (local, untracked).

**#35 Round 5's claims that did not hold, and an oracle without teeth.** The independent review (REVIEW-OPUS-R5.md)
found: "branch prediction" as the cause of the over-2x speedup had no counter data (fewer reads alone explain 1.6x at n
= 4096); the guard cost "0.0%-1.5%" was +4.7% on sorted at n = 4096; the proposed gate `reads/N < 30` sits below the
fallback's own cost (BFPRT 30.7-35.0, own-adversary 29.3-35.0) and would fail legitimate fallback paths; the oracle
compared with `!==`, so -0 / +0 has no teeth (P2 and FR_GUARD return the other-signed zero on about 350 of 700 k values;
cosmetic, not a regression). Every script sha in every manifest matched the file (CONFIRMED); INTAKE.md's
pre-registration sha 7ed8f64b was logged before the first run. Rule: law 1, law 11; a gate threshold is set above the
guarded path's own legitimate cost. Tier: REPORTED (the drop's numbers; reviewer CONFIRMED the cells sampled). Evidence:
ROADMAP section 1 "Round 5"; `.handoff/archive/1.0.2/research/neon-review/REVIEW-OPUS-R5.md` (local, untracked).

**#36 The release A/B check: how a STATISTICAL claim is gated once per release (item 7; Q7-7, Q7-10, Q7-12).**
`bench/release-check.mjs` (not shipped, no npm script, outside `npm test`) compares the shipped file against the
committed 1.0.3 build (`bench/old-1.0.3.mjs`, a byte copy of StatsMath.js at 86b5d39, sha256 4a142c62) on compute()
and quantile(0.5) at n = 1024 / 4096 / 65536, seven normal sets, three module instances per column, K = 11 interleaved
rounds, the same rows again after every rare path of the guard has executed (its fallback on a pinned killer), reading
the second block after the last first-execution (the block right after it is reported, not gated). A full run is 156
rows: 84 gated + 72 reported (Q7-12; before it 90 gated). A gated row fails when the shipped build is more than 5%
slower on all three instances, unless its own three 1.0.3 instances spread more than 5%: then it is printed as noisy
and not judged. A full run with fewer than 42 of 84 gated rows judged (half; was 45 of 90) is void, exit 2 decided
before exit 1; the last line states the judged and demoted counts. The release run goes through `run --strict`: exit
75 BUSY, 76 NOISY or the check's own 2 mean no verdict, never re-run for a 0; exit 1 is a verdict for the maintainer.
Floor (M1): found because a clean `--dry` with every row demoted exited 0 (reviewer mutant p17); the groupb gate's
clean `--dry` exited 1 on two judged tri2 rows (64 judged, 26 demoted, PRELIMINARY). Ruled: Q7-7 (a), Q7-8 (a) "1.0.4
patch (Recommended)" (the release vehicle, not the check), Q7-10 (a) "Re-time first (Recommended)", Q7-12 (a)
(maintainer, 2026-12-07 / 08); maintainer M1-floor choices "Add a floor" then "Half: 45 of 90" (plan addenda A6).
STATISTICAL tier; host: none hosted (#56). Evidence: 1ffe076; a998b7f; 84ca698; f0cf5e7; ecbed55; aa4f81e; CHANGELOG
[1.0.4] Added; ROADMAP section 1 item 7 (As implemented in bench/release-check.mjs); HISTORY groupb, m1-floor, w3;
`.handoff/archive/1.0.4/PLAN-1.0.4-item7.md` (local, untracked).

**#37 The three waivers: a kill rule tripped, was waived each time, and each is a post hoc reading rule.** INTAKE's
pre-registered rule ("a row > 5% slower on all 3 instances") tripped three times for the adopted guard. (1) Q7-1 (a) +
Q7-7 (a): sorted@4096 in the block right after the fallback first fired (1.249, at least 1.220 on all three
instances); standing rule: the transition block is reported, not gated. (2) Q7-11 (a) "Adopt, second waiver
(Recommended)": tri2@1024 on the compute lane in the first block (R9: 1.092, at least 1.069; QUIET `--strict`, run
once, K = 11); standing rule: block one reported, blocks two and three gated. (3) Q7-12 (a) "Adopt, third waiver
(Recommended)" (2026-12-08): saw2@1024 and tri2@1024 on the compute lane, on the build as implemented, in later passes
too (the quiet `--strict` re-time of the structured part, run once, plan addenda A9 / A10: 3 of 6 recipe-gated rows
judged, two flagged, "Q7-1 reopens"); standing rule: both rows timed and REPORTED in every pass; the structured part
gates nothing. The waiver is not for a transitional row; the option text concedes "nobody has looked for the cause"
and no trace was taken (#53). Not chosen: "(b) Hold for the cause", "(c) Hold the rule as written". Rule: law 9; a
waiver names its post hoc status. Ruled as each id says. Evidence: aa4f81e; ecbed55; 9bd2b54; ROADMAP section 1 "Item
7 research" (The three waivers; rulings table); HISTORY a7-retime, w3.

**#38 R1, the ONE release-gating run: PASS, and what it could not see (2026-12-08).** R1 ran once under `--strict`
(plan addendum A15) on a QUIET host (load1 2.16 at the start, 1.84 at the end, baseline 1.34; no other busy node),
Apple M4 Pro x 12, node v26.8.2, K = 11; StatsMath.js 1642f467 against `bench/old-1.0.3.mjs` 4a142c62. Last line:
"VERDICT: PASS (exit 0): no judged gated row flagged; 65 of 84 recipe-gated rows judged, 19 demoted as noisy". The
floor was met; of the 19 demoted rows 15 are at n = 65536; the highest per-instance low among the judged rows was
1.021 (q50, pass 1, n = 65536, sorted; the flag needs more than 1.05). Flagged for information, failing nothing: one
demoted row (q50, pass 1, n = 65536, levels16: pooled 1.141, per instance [1.053 .. 1.210], its 1.0.3 instances [0.901
.. 1.281]) and two reported rows (tri2 at n = 1024 on the compute lane, passes 2 and 4: 1.085 [1.083 .. 1.122] and
1.070 [1.069 .. 1.074]). Could not see: q50 at n = 65536 on uniform, levels16 and frametime was demoted in both gated
passes (six rows); compute() at n = 65536 was judged only on sorted and reverse in pass 1 and on sorted, reverse and
nearlyConst in pass 3. The README / CHANGELOG state this as a measurement (STATISTICAL; one run on one host: not a
law); R1 is SPENT (not run again for 1.0.4). Evidence: ccaecbd; 9bd2b54; a7cf944; CHANGELOG [1.0.4] Documented;
ROADMAP section 1 "R1 result"; HISTORY r1; `.handoff/archive/1.0.4/evidence/release-check-20261208T072218Z.log`
(local, untracked; 250 lines, sha256 b9ac1700).

**#39 A pooled ratio hid two flagged rows from three reviews (item 7 handshake, 2026-12-07).** In the R1 structured
batch (QUIET, K = 7, not `--strict`) compute() WLF_HEAP saw2@1024 read 1.129 (1.088 .. 1.199) and tri2@1024 1.140
(1.096 .. 1.161), both more than 5% slower on all three instances; RESULTS.md showed only the pooled ratio, so three
reviews missed the rows until the PROPOSAL v7 review found two undisclosed flagged rows. Rule: a results table lists
every group and cell with its per-instance low and the control's spread, and a verdict names the worst row (law 7, law
10). Tier: STATISTICAL. Evidence: ROADMAP section 1 "Item 7 research" (The two R1 structured rows); HISTORY
item7-handshake; `.handoff/archive/1.0.4/research/item7/PROGRESS.md` ("Handshake"; local, untracked).

**#40 Repairing the instrument before the run: the control's spread decides what can be judged (R8 to R9b).** R8
judged 0 of 35 compute() rows because 1.0.4's own instances spread; Q10-3 (a) added a second flag (a row is flagged
when the candidate's FASTEST instance is more than 5% slower than the control's SLOWEST instance, whatever the
control's spread), five control instances instead of three, per-instance ns in the log (research rungs only; the 1.0.4
release check is unchanged). R9c ran an A/A step on 1.0.4 bytes only: seven variants, each once, tight rows of 35 (q50
/ compute) 18 / 12, 20 / 0, 17 / 6, 26 / 5, 12 / 4, 15 / 9, 29 / 24; only the variant "R9a's instrument + a discarded
first-loaded instance + K = 21" (FBK) passed the pre-registered bar and was fixed as the instrument before any
candidate was timed for evidence (the variants are not load-matched; the pre-registered smoke at K = 3 was never
read). R9b repeated it with four variants (tight q50 / compute 29 / 18, 0 / 19, 25 / 18, 29 / 5; V1 fixed). Post hoc
in R9b: the control's SHIP-bytes lane BURN read more than 1.05x the control's slowest instance on 15 of 35 rows on
quantile(0.5), the flagged noisy row included (margin 1.366). Rule: fix the instrument by an A/A step on the
baseline's own bytes before any candidate is timed (law 7). Tier: STATISTICAL; one host. Evidence: 35f62e5; 5aa735a;
24614ae; ROADMAP section 1 item 10; HISTORY item10-R9c, item10-R9b.

**#41 Pre-registration and post hoc labelling.** The research logs sha its intake before the first run (round 5
INTAKE.md 7ed8f64b logged 05:27Z before the first run 06:25Z; item 10's INTAKE sha 3b926514 logged 18:56:28Z before
the first node start (HISTORY item10-R8); INTAKE-r9b.md 2375e56e logged before any candidate was loaded), a reading
rule is fixed before the run and read once, and a reading after seeing the data is labelled "post hoc" (the R9
third-block reading; R9a's "the cost tracks the 211 .. 214 bytecode size class"; the three waivers, #37). Rule: law 9.
Evidence: ROADMAP section 1 "Round 5", "Item 7 research", item 10; HISTORY item10-R8, item10-R9b.

**#61 A refusal gate whose refused inputs are all integers cannot pin a message's raw-input clause (cap unit review r1,
2026-12-10).** Reviewer mutant R4 (the cap message built with `(got ${n})`, the floored value, in place of `(got
${capacity})`, the raw input) SURVIVED r1 with 7/7 passing: every refused input in CAP3-CAP5 was an integer, so n ===
capacity and the "(got <input>)" clause was never pinned (CLASS LITERAL, gate teeth). The r1 fix added the row
2^31 + 1.5; on the r2 head the rebuilt R4 FAILS CAP3 "2^31 + 1.5: wrong message" (expected (got 2147483649.5), got
(got 2147483649)), and the frozen 32cffa7 (StatsMath.js 1642f467) fails exactly CAP3-5. Read at ea83404:
`test/capacity.test.mjs` (sha256/8 11db2544) :24-26 header, :130-137 CAP3, the 2147483649.5 row at :134-136;
`StatsMath.js` (4c7f828a) :151 is the cap throw with `(got ${capacity})`. Rule: a refused row whose input differs from
its normalised form (a non-integer here) is what pins a message clause that echoes the raw input; in general every
message clause the spec names needs a row where the plausible wrong values differ. Law 1 (every new gate must fail on
the build it is meant to reject); see #60 (the cap) and #33 (must-fail controls). Tier: DETERMINISTIC. Evidence:
39c3418 (the fix commit); `.handoff/archive/1.0.5/cap/REVIEW-cap-r1.md` :5-12, :34-36 and `REVIEW-cap-r2.md`
:8-9; raw TAP `.handoff/archive/1.0.5/cap/evidence/review-r1/R4.tap` (all local, untracked).

**#62 A bclen.sh `--print-bytecode` number is a final offset or a jump target, not the bytecode length; label which
one a number is (cap unit review r1, 2026-12-10).** r1 compared head StatsMath.js fe8388df with frozen 32cffa7 /
1642f467 (node v26.8.2) by the value `evidence/review-r1/bclen.sh` keeps per function, the text after the LAST `@ `
on the function's last bytecode line (greedy `sub(/.*@ +/,"",o)`): compute 284, quantile 249, _calcQuantile 208,
_quickSelect 145, _partition 137, destroy 6, constructor 83 -> 119, all but the constructor equal (REVIEW-cap-r1.md
:2-3, :31-32 call them "final offsets"; `bc-head.txt`, `bc-frozen.txt` both print `_partition 137)`). The package's
other numbers are lengths: `--print-bytecode` "Bytecode length:" (`.handoff/archive/1.0.4/research/item7/
batch-r1-inline.sh` :10; `logs/r1-inline.log` :1 v26.8.2, :111-116 candidate WLF_HEAP: compute 285, quantile 250,
_calcQuantile 209, _quickSelect 146, _partition 217) and `--trace-turbo-inlining` "bytecode size 217" (#22, ROADMAP
:95 at ea83404); a24cca4 body "_quickSelect 63 -> 146". CONFIRMED on one saved listing (`.handoff/archive/1.0.4/
evidence/g1-b1/head/`, node v26.8.2, a build before a24cca4): `_quickSelect` "Bytecode length: 63", last line `@ 62 :
b7 Return`; `_partition` "Bytecode length: 217", last line `@ 213 : 95 4c 00 37 JumpLoop [76], [0], FBV[55] (... @
137)` -- `_partition` ends in its `for (;;)` (StatsMath.js :336-341 at ea83404), and bclen.sh's awk replayed on that
listing prints `_quickSelect 62` and `_partition 137)`: the ")" marks a jump TARGET, not an instruction offset.
INFERRED (no listing saved for the r1 builds): their 145 / 284 / 249 / 208 are final offsets of a one-byte Return,
one below the WLF_HEAP lengths, and their 137 is the same JumpLoop target; `_partition`'s final offset and length
were not measured in r1. Rule: a bytecode number carries its kind (length, final offset or jump target), the flag and
script that printed it and its build; a script that scrapes `--print-bytecode` reads the "Bytecode length:" header;
compare only like with like (law 6, bytes in a hot body; law 13, numbers labelled by the build they measured). Tier:
DETERMINISTIC (bytecode counts, node v26.8.2; r1 host QUIET, load1 1.14, REVIEW-cap-r1.md :41). Evidence: a24cca4;
#22, #24, #57; `.handoff/archive/1.0.5/cap/evidence/review-r1/`, `.handoff/archive/1.0.4/research/item7/` and
`.handoff/archive/1.0.4/evidence/g1-b1/head/` (local, untracked).

---

**#66 aqs run 1: a harness that runs the control's module on another element kind times a different program.** The
harness built its worst-case window with CTL's own module, on object arrays, before timing CTL on Float32 windows; CTL
then read 2.2 to 7.0 times its byte-identical twin at n <= 4096 (0 of 104 cells judged, run VOID; 0.97 to 1.02 at n =
65536, where that window is not built). CONFIRMED in run 2's smoke (2026-12-15): repeating the defect on purpose
(POISON) was a KILL in 84 of 84 judged cells. Rule: windows come from files written by another process, a timed process
imports one build only, and the harness carries its own must-fail control; it bears on laws 3 and 7. Tier: STATISTICAL
(one host, node v26.8.2, host QUIET at start). Evidence: ROADMAP section 1, item 11; `.handoff/aqs/RESULTS.md`,
`.handoff/aqs/run2/` (local, untracked); memory note timing-harness-traps-aqs (local).

---

**#67 aqs: one window timed over and over flatters a select on random data (REPORTED).** Shipped build, uniform,
compute(): 282 / 1989 / 3972 / 30598 ns at n = 64 / 512 / 1024 / 4096 with 16 windows in rotation (run 1) against 917 /
5928 / 11440 / 42909 with 2^20 samples in rotation (run 2); the two runs also differ in batch length. A one-window probe
read 3.3 / 2.7 times faster than changing windows at n = 1024 / 4096. INFERRED cause (no counter data): the branch
predictor learns a window it sees again and again. Rule: size the rotation of random windows in SAMPLES, not windows,
and read any random-data speed cell timed on a repeated window as a repeated-window number; it bears on law 13 and on
D1's re-bench (ROADMAP section 3). Tier: REPORTED (one `--strict` run each, host QUIET at start, node v26.8.2).
Evidence: research/adaptive-select.md ("The repeated-window bias"); `.handoff/aqs/run2/RESULTS-run2.md` F-4 (local,
untracked).

---

## E. Process lessons

**#42 An agent's measured number with a mechanism but no log is a claim (item 7 code burst, 2026-12-07).** A helper's
unlogged "~2 B/op, scalar-replaced by TurboFan" went into a test comment, the reviewer brief (as fact) and plan
addendum A5. Review r1 accepted it on the brief's word; review r2 measured 104 B/op, called the comment untrue, and
that second reject stopped the whole code unit (parked) although the library code was clean (HISTORY item7-code).
Where the "~2 B/op" came from: not reproduced, cause not recorded (review r2, UNVERIFIED); the memory note's account
of the stop is its writer's interpretation, not maintainer feedback. Rule: list such items under "claims to verify"
with "no log" stated in the reviewer brief; require a log path beside every number written into a file. Evidence:
a24cca4; HISTORY item7-code, item7-u1-finish; `.handoff/archive/1.0.4/item7-code/REVIEW-r2-6aa3619c.md` (local,
untracked); memory note `agent-number-needs-log` (local).

**#43 A second reject stops the unit: the diff is parked, then the tree is returned to the base.** The item 7 code
unit (B0-B3, 13 guard tests) was REJECTED twice by review (r1 LITERAL, test-only: the G3 control within 1% of the
new-space limit, #32; r2 LITERAL, comment-only: the unlogged sentence of #42), so it was parked as item7-code-u1 (8
files) and the tree returned to HEAD aae9599; the maintainer then allowed one extra comment-only round; review r3
APPROVED on ef283d19 (14 gate mutants caught; every figure of the comment traced to a log), qa verified G1-G5 and
found F1 (#49). Rule: the library code was clean; the rejects were test and comment truth. Evidence: a24cca4; HISTORY
item7-code, item7-u1-finish.

**#44 When a `--strict` run is refused, offer ONE background wait loop first.** A 75 / 76 refusal means nothing ran.
The maintainer accepted the loop: 2026-12-07 for R7 ("Run it when quiet"; a wait script polled once a minute for 33
minutes) and 2026-12-08 in burst a7-retime ("use a script like that, otherwise - i can ping when the lock is
completely free - you choose"); the loop found a quiet minute within about 8 minutes (01:52:07Z to 02:00:08Z) where a
PENDING stop would have cost a whole extra burst; R1 ran from a wait script too (started 07:19:18Z, the fourth poll at
07:22:18Z read free + QUIET; item 10's R9a strict run after a 12 minute wait loop). Poll `quiet-lock.mjs status` about
once a minute inside the script, run it in the background, record pid and log paths, end the turn; the instrument's
own exit 2 ends the loop and is never re-run. The memory note's reading: the loop covers pre-registered one-shot runs,
it is not a licence to retry a run that produced a result. Rule: law 14. Evidence: HISTORY a7-retime, r1, item10-R9a2;
`.handoff/archive/1.0.4/research/item7/PROGRESS.md ("R7"; local, untracked)`; memory note `strict-run-wait-loop-ok`
(local).

**#45 Doc-truth rejects were literal tier and scope wording, not numbers (item 7 docs, B4, groupb docs, post-release,
item 10 docs).** Item 7 ROADMAP doc review r1 REJECTED on 3 LITERAL tier-label blockers (about 215 cells checked, 214
matched); B4 docs r1 REJECTED on 4 LITERAL (warm-up is per process, not per fresh instance; a "not expected to
reproduce" bench sentence was not time-invariant; the zero-sign bullet had no tier; a miscounted cost sentence);
groupb docs r1 on 2 (CHANGELOG omitted the noisy-row exemption; README understated the SLOW control); item 10 docs r1
on 4 (open work hidden; stale "stays open behind R9"; a post hoc row name unlabelled; an INTAKE path). The
post-release unit found the ROADMAP citing "PROPOSAL.md sha256 527b9f30" while the file is 17e72b2c (it changed after
that section was written); the text now gives both. The post-release ROADMAP unit's single blocker: "nothing here
enters README / llms.txt / CHANGELOG" became false in letter once R1's ratios stood in that section. Rule: grep the
whole package for old phrasing after a doc edit; a claim names its tier. Evidence: aae9599; c4be592; 934160f; a7cf944;
24614ae; HISTORY item7-docs-plan, item7-b4-docs, groupb, post (2026-12-08), item10-R9b-u1.

**#46 The external research drop needed an independent review, and the review overturned its recommendation.** Round 5
(neon / Antigravity) recommended FR_GUARD; an independent Opus review reported NOT SUPPORTED as recommended (#5, #35)
while confirming every script sha and the cells it sampled. Rule: a recommendation from an outside drop is read
against its own pre-registered criteria. Evidence: ROADMAP section 1 "Round 5";
`.handoff/archive/1.0.2/research/neon-review/REVIEW-OPUS-R5.md` (local, untracked).

**#47 Freeze the controls: committed byte copies with a pinned sha.** The "before" build of 1.0.2 was frozen as
`.handoff/archive/1.0.2/frozen/StatsMath-e043467.js` (local, untracked; `git show 23cddb4:StatsMath.js`, sha256
f587a2cc); the 1.0.4 bench control is the committed `bench/old-1.0.3.mjs` (byte copy of 86b5d39's StatsMath.js, sha256
4a142c62); the release check and bench self-check read it, not the live file, because the guarded select bounds the
killer input and can no longer show it is a killer (the bench's two m3killer read-count rows read the 1.0.3 copy; the
uniform row still reads the shipped file; the shipped select's count on m3killer is a REPORTED line). Builds are named
by commit + sha. Evidence: 1ffe076; 934160f; CHANGELOG [1.0.4] Changed; ROADMAP section 1 unit plan item 1.

**#48 Rulings are quoted by id, option and date; the option text is the ruling text.** The ROADMAP records each Q-id
with the maintainer's words (a table for Q7-1 .. Q7-12; item 10's Q10-1 .. Q10-3 and Q10-5 .. Q10-7 (Q10-4 was
withdrawn, never asked; #26) with the frame, the PROPOSAL sha and "option text = ruling text"). A ruling is cited as
the ROADMAP gives it; a ruled question is never re-asked without a new mechanism. Evidence: aae9599; 35f62e5; 15a34f5;
5aa735a; 24614ae; ROADMAP sections 1 and 3.

---

## F. Open / known limits

**#49 Item 7 qa F1: `_partition`'s `mid = (left + right) >>> 1` wraps for a window of at least 2^31 + 2 samples (CLOSED
by #60; D2).** qa's figure, not re-measured; already in 1.0.3; found by the qa probe (11 tests, 10 pass, 1 red by
design); not the F1 of Q1 (#51). D2 (2026-12-08, plan addendum A16): "Defer past 1.0.4 (Recommended)"; closed for 1.0.4,
open as a later item. CLOSED by #60: Q-MW1 (a), 2026-12-10, caps the constructor capacity at 2^31 (shipped in
1.0.5, 39c3418). Evidence: ROADMAP section 1 (D2, "Next"); HISTORY item7-u1-finish.

**#50 D1's deferred quiet re-bench (OPEN).** The README / llms.txt speed cells are the 1.0.2 build's numbers
(REPORTED, one quiet run 2026-12-06, node v26.8.2); not re-measured on the 1.0.3 or the guarded build (#12).
Retargeted 2026-12-10 (maintainer, in chat): "Retarget, stay deferred (Recommended)" -- the 1.0.3 target is superseded
by 1.0.4; the open item is a quiet `--strict` re-bench of the README speed cells on the current shipped build, still
deferred; cells stay labelled 1.0.2 (law 13); no timed run. Why: 1.0.4's release check times compute() / quantile(0.5)
as ratios against 1.0.3 and does not re-measure the README speed cells. Evidence: ROADMAP section 3 D1, section 1 item
8.

**#51 Q1's F1 / F2 doc sentences (written 2026-12-10, shipped in 1.0.5).** A count >= 2^32 throws RangeError in
every case (F1); an object count that cannot be converted to a number or a string throws the conversion's own error
(F2). Both fail closed. The sentences are written in CHANGELOG [1.0.5], README, llms.txt and StatsMath.d.ts, tier
"probed in the 1.0.3 qa, not gated" (node v26.8.2, 2026-12-06); they shipped in 1.0.5 (32cffa7). Evidence: ROADMAP
section 3 Q1.

**#52 Item 7 research: causes unknown (OPEN, all five).** Why 1.0.3 speeds up on sorted@4096 across repeated blocks
(and on hump / valley at 1024 after block one, #28); why tri2@1024 costs 9% in a first block with the same reads; why
valley reads 0.83 later; why the recompiled boost shape is slower (no disassembly, tier decoder VOID, #23); why
saw2@1024 and tri2@1024 on the compute lane read slower than 1.0.3 in later passes on the build as implemented (Q7-12,
no trace taken). Further limits on that record: every R6 time is PRELIMINARY; strict compute() evidence for WLF_HEAP
in the standard order stops at n = 4096 (R9 ran n = 1024 only); two logs are VOID and not re-run (r1-fin-q50,
r2-killer-q50); R6 P4 was not run; the v6 review text was never saved; RESULTS.md has no r9 section. The ruling-quote
lines Q7-2 .. Q7-11 and v9's Q7-10 wording fixes were not reviewed (Open 1); RESULTS.md's r1s table has no
per-instance flag column (Open 8). Evidence: ROADMAP "Item 7 research" Open 1-8.

**#53 The tri2 cost on compute() at n = 1024 (OPEN; cause unknown).** Same reads as 1.0.3, no trace taken; flagged in
R1's reported rows (passes 2 and 4: 1.085 and 1.070) and not re-run; the release gate reports it and gates nothing
(#37, #38). Evidence: 9bd2b54; ROADMAP "R1 result", Open 3.

**#54 Hump, valley and sawtooth windows keep 1.0.3's cost (known limit; item 10 declined).** About 1.5 * log2(n) * n
at the middle quantiles (#29); the item 7 guard does not change it; no boost form at or under 201 bytecodes was clean
on both lanes (#9). Q10-7 (a). README (Quantile selection) and CHANGELOG [1.0.5] say so (written 2026-12-10, shipped
in 1.0.5, 32cffa7): element reads, not time; REPORTED read counts of R8 (hump 28.164, valley 24.295, half-sine 25.978,
saw2 27.256, tri2 15.520, uniform 3.723 per window element; n = 65536, one select at p50, one run, not gated in
`npm test`); a pivot fix was measured and not adopted. Evidence: 24614ae; 32cffa7; ROADMAP section 1 item 10;
`.handoff/archive/item10/NEXT-before-docs-a.md` "Maintainer decisions" WAITING (3) (local, untracked).

**#55 The compute() cost mechanism is not established (OPEN).** R9a: cause NOT FOUND; R9c / R9b: a threshold on node
v26.8.2 only (#24); no trace, no mechanism; why 1.0.4's own instances split is named (#25), not proven. Evidence:
15a34f5; 5aa735a; 24614ae.

**#56 No hosted CI workflow: the STATISTICAL host is one local `--strict` run (Q7-7 (a)).** The ROADMAP's STATISTICAL
host line reads "none hosted; local `--strict` run (Q7-7 (a))". The suite default for a STATISTICAL gate is hosted CI;
this package has no workflow. Every timing claim is a one-host measurement. Evidence: ROADMAP section 1 item 7
("STATISTICAL host").

**#57 Node versions other than v26.8.2 are unverified.** Every probe, trace, bytecode size (146 / 201 / 213) and
timing here ran on node v26.8.2 only; round 5's allocation-diff and zero-GC mechanism were not run on node 22 / 24
(#21); the bytecode threshold is "a property of this V8 version" (#24). No pointer-compressed engine (Chrome /
Electron, 31-bit Smis) was run; package.json engines is >=18.0.0. Evidence: ROADMAP section 1 "Round 5" (NOT proven),
item 10 (R9c limits); `.handoff/archive/item10/NEXT-before-docs-a.md` FILLERS "Unverified" (local, untracked).

**#58 Rounds 4 and 5 uniform / levels16 / frametime timings at n = 65536 are UNVERIFIED, and q50 at n = 65536 on those
three sets is unusable.** They ran on periodic input (#34). In the release check the q50 lane at n = 65536 on uniform,
levels16 and frametime was demoted in both gated passes (1.0.3 spreads to 1.44, Open 4; #38). Evidence: ROADMAP
"Data-quality correction", "Item 7 research" Open 4.

**#59 Documented or REPORTED, not gated.** The zero-sign difference where the fallback runs (REPORTED, seen on
zero-mixed variants of the two pinned killer windows; G4 is sign-exact on its 63 grid rows, where the fallback never
runs); the warm-up allocation (nominal, #27); custom `quantile` keys box 16 B per call after two or more distinct
custom keys (#15); `avg` NaN on a +Infinity / -Infinity mix and the `'__proto__'` key (#10). Evidence: CHANGELOG
[1.0.2] Changed, [1.0.3] Documented, [1.0.4] Changed / Documented.
