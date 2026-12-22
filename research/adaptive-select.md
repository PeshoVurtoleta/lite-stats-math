# Adaptive quickselect for p01 / p99 (research note, 2026-12-13)

Status: DECLINED 2026-12-22 (Q-AQ8 (a); LEDGER #65). Nothing is implemented; StatsMath.js is unchanged (1.0.6, sha256
4c7f828a). Maintainer, in chat, 2026-12-13: "In the future it's worth implementing". ROADMAP section 1, item 11 has the
whole record; "Runs 2 and 3" below has the short form. The sections after it describe the first pass (2026-12-13).

Source of the idea: Andrei Alexandrescu, "Fast Deterministic Selection" (SEA 2017, arXiv:1606.00484). All code here is
our own, written from the published method. Host for every number: Apple M4 Pro, node v26.8.2.

## In short

- The median of many small-group minima (or maxima) is a pivot that lands next to p01 (or p99). One such step, followed
  by the shipped guarded select on the small rest, reads about 20% fewer elements on uniform and frametime data at
  n = 4096 and allocates nothing.
- On uniform data that keeps changing, compute() ran 2.4 to 2.5 times faster with it (one probe run, n = 1024 and 4096).
- The first pre-registered timing run was VOID because of a defect in its own harness. Runs 2 and 3 (below) gave
  verdicts: the final form, TAIL4, is declined.
- The current benchmark times one window over and over. In the probe below that made the shipped select look 3.3 / 2.7
  times faster on uniform data at n = 1024 / 4096 than it is on changing data, and 1.2 times at n = 64 (run 2 later
  found 4.0 times at n = 64: .handoff/aqs/run2/RESULTS-run2.md F-4, local, untracked).

## Runs 2 and 3 (2026-12-15 / 22), and why it is declined

Each run: one pre-registered `--strict` run, K = 15 rounds, node v26.8.2, rules fixed before the data (STATISTICAL).
- Run 2 (VALID, 82 of 96 cells judged): TAIL3 (the step from 512 samples up, ranks within 1/6 of an end, every second
  element sampled) ADVANCE; TAIL2 and AQ DECLINE. compute() at n = 512 to 4096: uniform 0.39 to 0.41 of 1.0.6's time.
- Final form (untimed): the bound 1/6 read up to 30% more elements than the shipped select at its edge, so the bound
  became 1/16 (TAIL4), chosen by a rule written before the counts; 168 of 168 new cells read fewer elements. Correct
  and 0 B/op on node 18 to 27 (macOS; 22 to 27 on Linux arm64).
- Run 3 (VALID, 212 of 216 cells judged; lanes compute(), quantile(0.5), quantile(0.95)): TAIL4 DECLINE with the step
  from 512, 256 and 128 samples alike. All three are slower on quantile(0.95) over a noisy ramp: 1.19 to 1.21 at
  n = 1024 and 1.30 to 1.32 at 4096, slower in 15 of 15 rounds at 4096. The cause was not looked at. compute() on the
  same windows is faster (0.82 to 0.93).
- Reported only: on node v24.22.3, compute() at n = 64 (where the step never runs) read 3.5% to 13% slower in 23 of 36
  cells. INFERRED: the loss traced (untimed) on node 24 in the final form, `_partition` out of the caller's inlined
  loop; its cause is OPEN (`_calcQuantile` grows from 209 to 228 bytecodes, but a build cut to 123 lost it too).
- What it would have given: compute() 2.4 to 3.5 times faster on random data from n = 128 up, quantile(0.95) 1.4 to
  1.8 times. Run 2 timed p01, p99 and p50 only; the loss sat at p95.

## Why this is a new mechanism (ledger #4, #5)

#4 declined the ninther: a better median cannot help when the target rank is extreme. This method does not look for the
median at p01 / p99, it looks for a pivot close to the target rank. Floyd-Rivest (#5) wins the same way, but this needs
no Math.log / exp / sqrt and no double crosses a call.

## Builds compared

| Name | Selection |
|---|---|
| CTL | the shipped 1.0.6 build |
| AQ | the paper's pivot rules (minima / maxima of contiguous groups at extreme ranks, median of ninthers in the middle) with our own partition passes |
| AQS | AQ with groups spread over the whole window |
| TAIL | one spread minima / maxima step, then the shipped guarded select; every other rank runs the shipped select |
| TAIL2 | TAIL with the paper's contiguous groups, plus a block swap when the last element is below the first |

TAIL2 is the form to take further. AQS and TAIL re-read the sample slot for every element, so on
uniform and frametime data they read more than the shipped select from n = 512 up (at n = 64 they read less): drop both.

## The TAIL2 step

In `_calcQuantile`, in place of the `_quickSelect` call:

```js
        if (6 * idx <= count || 6 * (count - 1 - idx) <= count) this._tail(this.scratchpad, count - 1, idx);
        else this._quickSelect(this.scratchpad, 0, count - 1, idx);
```

The step itself (`_highPivot` is the mirror of `_lowPivot`, `_maxTo` of `_minTo`):

```js
    _tail(arr, right, k) {
        const hi = right - k;
        if (k <= hi) {
            if (k === 0) { this._minTo(arr, 0, right); return; }
            const b = this._lowPivot(arr, 0, right, k);
            if (b > k) this._quickSelect(arr, 0, b - 1, k);
        } else {
            if (hi === 0) { this._maxTo(arr, 0, right); return; }
            const b = this._highPivot(arr, 0, right, k);
            if (b < k) this._quickSelect(arr, b + 1, right, k);
        }
    }

    _lowPivot(arr, left, right, k) {
        const h2 = 2 * (k - left);
        const e = left + h2;
        if (arr[right] < arr[left]) {
            for (let i = 0; i < h2; i++) { const u = arr[left + i]; arr[left + i] = arr[right - i]; arr[right - i] = u; }
        }
        const g = ((right - e + 1) / h2) | 0;
        for (let t = left, j = e; t < e; t++) {
            let m = j, v = arr[j];
            for (const z = j + g; ++j < z;) { const x = arr[j]; if (x < v) { v = x; m = j; } }
            const y = arr[t];
            if (v < y) { arr[t] = v; arr[m] = y; }
        }
        this._quickSelect(arr, left, e - 1, k);
        const p = arr[k];
        let b = k;
        for (let j = e; j <= right; j++) {
            const x = arr[j];
            if (x < p) { arr[b++] = x; arr[j] = arr[b]; arr[b] = p; }
        }
        return b;
    }

    _minTo(arr, left, right) {
        let m = left, v = arr[left];
        for (let j = left + 1; j <= right; j++) { const x = arr[j]; if (x < v) { v = x; m = j; } }
        arr[m] = arr[left]; arr[left] = v;
    }
```

Worst case: the step scans the window a constant number of times, and both selects inside it are the shipped guarded
one, so the O(n log n) bound stays.

## Results that hold (DETERMINISTIC)

- Correctness: 81,358 selections per build checked against a sorted copy, 0 failures; a build with one wrong loop
  bound failed 1187 checks. -0 and +0 count as equal here: the sign of a zero quantile was not checked.
- Allocation: at most 0.002 B/op for compute() and quantile(0.5), on normal and on own-adversary windows; the control
  that allocates one object reads 32 B/op.
- Element reads per window element, p01 + p99 together:

| Window, n = 4096 | CTL | AQ | TAIL2 |
|---|---|---|---|
| uniform | 5.19 | 4.25 | 4.22 |
| frametime | 5.30 | 4.18 | 4.21 |
| constant | 8.03 | 4.06 | 4.10 |
| sorted | 4.03 | 4.02 | 4.02 |
| reverse | 5.04 | 6.66 | 4.06 |
| hump | 10.27 | 6.52 | 5.34 |
| valley | 9.24 | 6.31 | 5.21 |
| adversary input built against each build, worse polarity | 68.9 | 4.5 | 5.3 |

  The last row is not an upper bound: AQ reads more on reverse, and TAIL2 reads 6.02 on saw2 (two ramps) and 6.03 on
  the killer window built against the shipped select.

- p50: TAIL2 runs the shipped select, so hump windows keep their cost (#54). AQ reads 3.11 per element on hump at
  n = 4096 against 19.10.

## The repeated-window bias (REPORTED: one quiet `--strict` run, median of 3 processes)

ns per compute() on uniform data, by the number of distinct windows used in rotation:

| n | build | 1 window | 16 windows | 64 windows | 256 windows |
|---|---|---|---|---|---|
| 1024 | CTL | 3251 | 3875 | 7271 | 10814 |
| 1024 | TAIL2 | 3216 | 3418 | 3470 | 4300 |
| 4096 | CTL | 16847 | 29899 | 42703 | 46222 |
| 4096 | TAIL2 | 12941 | 13607 | 16746 | 19127 |

INFERRED cause: the branch predictor learns a window it sees again and again; no counter data was taken. Cache growth
cannot explain most of it, because TAIL2 copies the same windows and grows far less.

What it touches:
- bench/bench.mjs times ONE window per dataset, so the README speed cells for random data describe a repeated window. A
  live window changes between reads; a sliding window, where most samples stay, was not measured.
- The harnesses of rounds 2 to 5 and bench/release-check.mjs (item 7) also time one window per dataset, so their ratios
  on random data may carry the same bias; its size there was not measured. Item 10's harnesses were NOT checked.
- Rule for the next bench: at least 256 distinct windows per random dataset at n <= 4096. 256 is a floor, not shown to
  be enough: from 64 to 256 windows the shipped select still went from 7271 to 10814 ns at n = 1024, and at n = 64 (231
  to 285 ns from 1 to 256 windows) 256 windows hold only 16384 samples.

## The void timing run, and what it hints at

One `--strict` run, K = 15, host quiet at start, 0 of the 104 cells at n <= 4096 judged. The harness used the CTL
module itself to build the worst-case window, so CTL's own code had already run on object arrays and read 2.2 to 7.0
times its byte-identical twin; at n = 65536, where that window is not built, it read 0.97 to 1.02 times. The twin
caught it. Ratios to that clean twin, read POST HOC and not a verdict (below 1 = faster than shipped; random
sets used only 16 windows, so at n = 1024 and 4096 they probably understate the gain, INFERRED from the probe above):

| compute(), TAIL2 | n = 64 | 512 | 1024 | 4096 |
|---|---|---|---|---|
| uniform | 0.92 | 0.83 | 0.81 | 0.43 |
| frametime | 0.92 | 0.83 | 0.65 | 0.34 |
| reverse | 1.07 | 0.95 | 0.94 | 1.03 |
| hump | 1.36 | 0.95 | 0.89 | 0.72 |
| sawtooth with the group-sized period | 1.17 | 1.12 | 1.14 | 0.80 |

The sawtooth loss is back at n = 65536: 1.33, slower in 15 of 15 rounds (uniform reads 0.41 there). noisyRamp at
n = 4096 read 1.08, slower in 8 of 15 rounds.

Also slower at n = 64: valley 1.15, sorted 1.09, noisyRamp 1.08, and quantile(0.5) on every set (1.04 to 1.20) although
it runs the shipped select there; the cause was not looked at. AQ: quantile(0.5) on hump and valley 0.26 to 0.27 at
n = 4096, but 1.14 to 1.18 on uniform at n <= 1024, and compute() on reverse 1.46 to 1.54.

## Not known

- (Written 2026-12-13. Since then runs 2 and 3 gave judged timings, the bytecode sizes and the inlining were traced, and
  the quantile(0.5) loss at n = 64 was traced to inlining (INFERRED); see `.handoff/aqs/run2/RESULTS-run2.md` F-2 / F-3,
  local, untracked.) Any browser; any timing on a node version other than v26.8.2, except the reported node 24 part.
- Why quantile(0.95) on a noisy ramp is slower with the step (run 3).
- How it compares with Floyd-Rivest on changing data: #5's ratios come from repeated windows.

## Evidence (local, untracked)

`.handoff/aqs/`: INTAKE.md (rules fixed before any run, sha256 498c0bf2), INTAKE-ADDENDUM-1.md, RESULTS.md, build.py
(makes every build from StatsMath.js), data.mjs (the harness defect is here), check.mjs, alloc.mjs,
gate.mjs, cell.mjs, posthoc.py, repeat.mjs, logs/check.log, logs/gate.log, logs/raw.json, logs/posthoc-run1.txt,
logs/repeat.log.
