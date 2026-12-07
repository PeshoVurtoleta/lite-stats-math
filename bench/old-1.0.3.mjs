/**
 * @zakkster/lite-stats-math
 *
 * Zero-GC statistical aggregation for telemetry windows.
 * All results write into a caller-provided `out` object -- no per-frame
 * allocation, no return-value churn.
 *
 * Contract:
 *  - Input samples MAY contain NaN; NaN values are silently filtered out
 *    (compacted in-place on the scratchpad) so a single bad reading does
 *    not poison the window. +-Infinity passes through and will appear
 *    in min/max as expected.
 *  - On an empty (or all-NaN) window, all output fields are zeroed.
 *    Exception: quantile() with p NaN or not a number writes NaN
 *    instead (even on an empty window).
 *  - Quantiles use the nearest-rank method with rounding:
 *        idx = round((n - 1) * p)
 *    For n >= 100 this is stable; for tiny n quantile values collapse
 *    toward min/max as expected. Use a larger window for sharper tails.
 *  - The scratchpad is sized by the constructor argument. It MUST be
 *    >= ringBuffer.count for any buffer you pass to `compute()` or
 *    `quantile()`. In practice, size it to `ringBuffer.capacity`.
 *    Both throw RangeError if copyTo returns a count that is not an
 *    integer in [0, scratchpad length]; thrown after the copy: out
 *    untouched, scratchpad contents unspecified. A BigInt / Symbol
 *    count throws TypeError instead, as does any call that reads the
 *    ring after destroy().
 *
 * @example
 *   const rb    = new RingBuffer(1024);
 *   const stats = new StatsMath(rb.capacity);
 *   const out   = { avg: 0, min: 0, max: 0, p01: 0, p99: 0 }; // hoist & reuse
 *   for (;;) {
 *     rb.push(sample());
 *     stats.compute(rb, out);
 *     // out.avg, out.min, ... are all up to date -- zero allocation.
 *   }
 */

/**
 * Cold path: builds the error for a copyTo count outside [0, scratchpad length].
 * Called only when the guard in compute() / quantile() fires, so the template
 * string is never built on a valid count. Not exported.
 */
function ringCountError(count, len) { return new RangeError(`LiteStatsMath: ring count must be an integer in [0, ${len}] (got ${count})`); }

export class StatsMath {
    /**
     * @param {number} capacity scratchpad size; must be >= the largest count
     *        any RingBuffer passed to compute() or quantile() will hold.
     * @throws {RangeError} if capacity is not a finite positive number.
     */
    constructor(capacity) {
        if (!Number.isFinite(capacity) || capacity < 1) {
            throw new RangeError(
                `LiteStatsMath: capacity must be a finite positive number (got ${capacity})`
            );
        }
        /** @type {Float32Array} reused workspace; never resized after construction. */
        this.scratchpad = new Float32Array(Math.floor(capacity));
    }

    /**
     * Single-pass avg/min/max + p01/p99 quantiles. Mutates `out`.
     *
     * `out` must have shape: { avg, min, max, p01, p99 }.
     * Pre-allocate it once and reuse.
     *
     * @param {RingBuffer} ringBuffer
     * @param {{avg:number, min:number, max:number, p01:number, p99:number}} out
     * @returns {object} the same `out` reference, for convenience.
     * @throws {RangeError} if copyTo returns a count that is not an integer in
     *         [0, scratchpad length]; thrown after the copy: out untouched,
     *         scratchpad contents unspecified. A BigInt / Symbol count, or a
     *         call after destroy(), throws TypeError instead.
     */
    compute(ringBuffer, out) {
        const rawCount = ringBuffer.copyTo(this.scratchpad, 0);
        if (rawCount !== rawCount >>> 0 || rawCount > this.scratchpad.length) throw ringCountError(rawCount, this.scratchpad.length);

        // Compact NaNs in-place while computing avg/min/max in one pass.
        let count = 0;
        let sum = 0;
        let min = Infinity;
        let max = -Infinity;

        for (let i = 0; i < rawCount; i++) {
            const v = this.scratchpad[i];
            if (v !== v) continue; // NaN
            this.scratchpad[count++] = v;
            sum += v;
            if (v < min) min = v;
            if (v > max) max = v;
        }

        if (count === 0) {
            out.avg = 0; out.min = 0; out.max = 0; out.p01 = 0; out.p99 = 0;
            return out;
        }

        out.avg = sum / count;
        out.min = min;
        out.max = max;

        // Quantiles run on the already-compacted scratchpad -- no re-copy.
        // Named stores (no keyed double store: that boxes a HeapNumber).
        // p01 is read before the second select rearranges the scratchpad.
        let i = this._calcQuantile(count, 0.01);
        out.p01 = this.scratchpad[i];
        i = this._calcQuantile(count, 0.99);
        out.p99 = this.scratchpad[i];

        return out;
    }

    /**
     * Compute a single arbitrary quantile p in [0, 1], writing to out[key].
     * Useful when you only need one tail and want to skip the full compute().
     *
     * @param {RingBuffer} ringBuffer
     * @param {number} p a number in [0, 1]; clamped if outside; NaN or a non-number
     *        writes NaN to the output (also on an empty window).
     * @param {object} out target object (mutated in-place).
     * @param {string} [key='quantile'] output property name.
     * @returns {object} the same `out` reference.
     * @throws {RangeError} if copyTo returns a count that is not an integer in
     *         [0, scratchpad length]; thrown after the copy: out untouched,
     *         scratchpad contents unspecified. A BigInt / Symbol count, or a
     *         call after destroy() that reaches the ring (a valid p), throws
     *         TypeError instead.
     */
    quantile(ringBuffer, p, out, key = 'quantile') {
        // Invalid p (NaN or not a number) fails closed: NaN to the output, before the window is read.
        if (typeof p !== 'number' || p !== p) { if (key === 'quantile') out.quantile = NaN; else out[key] = NaN; return out; }
        const rawCount = ringBuffer.copyTo(this.scratchpad, 0);
        if (rawCount !== rawCount >>> 0 || rawCount > this.scratchpad.length) throw ringCountError(rawCount, this.scratchpad.length);

        let count = 0;
        for (let i = 0; i < rawCount; i++) {
            const v = this.scratchpad[i];
            if (v !== v) continue;
            this.scratchpad[count++] = v;
        }

        if (count === 0) { out[key] = 0; return out; }
        const i = this._calcQuantile(count, p);
        // Default key: a named store, which does not box. A custom key takes
        // the generic keyed store, which can box one HeapNumber per call.
        if (key === 'quantile') out.quantile = this.scratchpad[i];
        else out[key] = this.scratchpad[i];
        return out;
    }

    /**
     * Places the nearest-rank order statistic for p at scratchpad[idx] and
     * returns idx (an integer: no boxed double crosses this call).
     * p is always a number, never NaN: quantile() rejects the rest, compute()
     * passes constants. The clamp sends -0 to index 0 (a +0 Smi, no box).
     */
    _calcQuantile(count, p) {
        const clamped = p <= 0 ? 0 : (p > 1 ? 1 : p);
        const idx = Math.round((count - 1) * clamped);

        if (count <= 8) {
            // Insertion sort -- the simple choice for tiny n,
            // and conveniently leaves the scratchpad sorted for any
            // subsequent quantile call within the same compute().
            for (let i = 1; i < count; i++) {
                const v = this.scratchpad[i];
                let j = i - 1;
                while (j >= 0 && this.scratchpad[j] > v) {
                    this.scratchpad[j + 1] = this.scratchpad[j];
                    j--;
                }
                this.scratchpad[j + 1] = v;
            }
            return idx;
        }

        this._quickSelect(this.scratchpad, 0, count - 1, idx);
        return idx;
    }

    /**
     * Hoare quickselect: places the k-th smallest value at arr[k] and returns it.
     * Preconditions (callers guarantee them; no checks on this hot path):
     *  - arr[left..right] holds no NaN (compute() / quantile() compact first);
     *  - left <= k <= right.
     */
    _quickSelect(arr, left, right, k) {
        while (left < right) {
            const j = this._partition(arr, left, right);
            if (k <= j) right = j;
            else left = j + 1;
        }
        return arr[k];
    }

    /**
     * Median-of-three + Hoare partition of arr[left..right]; needs left < right.
     * The median-of-three leaves arr[left] <= pivot <= arr[right], so both scans
     * stop inside the range with no bounds checks. Returns j with left <= j < right,
     * every arr[left..j] <= pivot <= every arr[j+1..right]; both sides strictly
     * shrink, and a constant window splits in the middle (O(n) select).
     * Sorted and reverse-sorted input are protected; it is NOT safe against an
     * adversary (a median-of-three killer input still costs O(n^2)).
     */
    _partition(arr, left, right) {
        const mid = (left + right) >>> 1;
        if (arr[mid]   < arr[left])  { const t = arr[left];  arr[left]  = arr[mid];   arr[mid]   = t; }
        if (arr[right] < arr[left])  { const t = arr[left];  arr[left]  = arr[right]; arr[right] = t; }
        if (arr[right] < arr[mid])   { const t = arr[mid];   arr[mid]   = arr[right]; arr[right] = t; }

        const pivot = arr[mid];
        let i = left;
        let j = right;
        for (;;) {
            do { i++; } while (arr[i] < pivot);
            do { j--; } while (arr[j] > pivot);
            if (i >= j) return j;
            const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
        }
    }

    /** Drop the scratchpad reference. Subsequent calls are undefined behavior. */
    destroy() {
        this.scratchpad = null;
    }
}
