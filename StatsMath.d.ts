import { RingBuffer } from '@zakkster/lite-ring-buffer';

/**
 * Output object shape for {@link StatsMath.compute}.
 *
 * The four standard fields are always written. Additional string keys are
 * permitted for {@link StatsMath.quantile} which writes under a custom key.
 *
 * Pre-allocate once and pass the same object on every call to avoid
 * per-frame allocation.
 */
export interface StatsOut {
    /** Arithmetic mean of the (NaN-filtered) window. */
    avg?: number;
    /** Minimum of the (NaN-filtered) window. */
    min?: number;
    /** Maximum of the (NaN-filtered) window. */
    max?: number;
    /** 1st-percentile (nearest-rank, rounded). */
    p01?: number;
    /** 99th-percentile (nearest-rank, rounded). */
    p99?: number;
    /** Custom quantile keys written by {@link StatsMath.quantile}. */
    [key: string]: number | undefined;
}

/**
 * Zero-GC statistical aggregation over a {@link RingBuffer}.
 * Single-pass mean / min / max with a NaN-filtering compaction step,
 * plus quantiles via insertion sort (n <= 8) or quickselect (median-of-three
 * pivot, Hoare partition that stops on equal elements: linear on sorted,
 * reverse-sorted and duplicate-heavy windows). Worst case bounded: the
 * partition loop has a work budget of n * 2 * bitlen(n) scanned elements
 * (bitlen(n) = 32 - Math.clz32(n)); when it runs out a heap select finishes,
 * so a median-of-three killer input costs O(n log n), not O(n^2).
 */
export class StatsMath {
    /**
     * @param capacity scratchpad size; must be >= the largest count any
     *        RingBuffer passed to {@link compute} or {@link quantile} will hold. Size to
     *        `ringBuffer.capacity`.
     *        Floored to an integer, which must lie in [1, 2^31] (2147483648).
     * @throws RangeError if capacity is not a finite positive number; a
     *         Symbol capacity, or an object whose conversion to a string
     *         throws (`Object.create(null)`, a throwing `toString`), throws
     *         that error instead (TypeError for the first two), also before
     *         the allocation. RangeError too if capacity floors to more than
     *         2^31 (2147483648). Both RangeErrors are thrown before the
     *         scratchpad is allocated.
     */
    constructor(capacity: number);

    /**
     * Single-pass avg / min / max + p01 / p99. Mutates `out` and returns it.
     * On an empty or all-NaN window every field is set to 0.
     * A window mixing +Infinity and -Infinity gives avg NaN.
     *
     * @throws RangeError if copyTo returns a count that is not an integer in
     *         [0, scratchpad length]; thrown after the copy: out untouched,
     *         scratchpad contents unspecified. A BigInt / Symbol count, or a
     *         call after destroy(), throws TypeError instead.
     *         A count >= 2^32 throws RangeError whatever the scratchpad length; an
     *         object count throws RangeError too (new Number(3), [3]), except
     *         Object(3n) (TypeError, like a BigInt) and an object whose conversion
     *         to a number or to a string throws (Object.create(null), a throwing
     *         valueOf / toString): that error is thrown instead (probed in the
     *         1.0.3 qa, not gated).
     */
    compute(ringBuffer: RingBuffer, out: StatsOut): StatsOut;

    /**
     * Compute a single quantile p in [0, 1] (clamped; -0 reads like 0) and write
     * it to `out[key]`. A NaN or non-number p (checked at runtime) writes NaN
     * to `out[key]`, even on an empty window. Useful when you only need one tail.
     *
     * Allocation: 0 B/op with the default key (read `out.quantile`). A custom
     * key is 0 B/op only while it is the only custom key used in the process;
     * once 2 or more distinct custom keys have been used, each custom-key call
     * allocates one 16 B HeapNumber. The key must be an ordinary own-property
     * name; '__proto__' is not stored on an `out` that inherits from Object.prototype.
     *
     * @throws RangeError if copyTo returns a count that is not an integer in
     *         [0, scratchpad length]; thrown after the copy: out untouched,
     *         scratchpad contents unspecified. A BigInt / Symbol count, or a
     *         call after destroy() that reaches the ring (a valid p), throws
     *         TypeError instead.
     *         A count >= 2^32 throws RangeError whatever the scratchpad length; an
     *         object count throws RangeError too (new Number(3), [3]), except
     *         Object(3n) (TypeError, like a BigInt) and an object whose conversion
     *         to a number or to a string throws (Object.create(null), a throwing
     *         valueOf / toString): that error is thrown instead (probed in the
     *         1.0.3 qa, not gated).
     */
    quantile(ringBuffer: RingBuffer, p: number, out: StatsOut, key?: string): StatsOut;

    /**
     * Drop the scratchpad reference. Subsequent calls are undefined behavior,
     * but a call that reads the ring throws TypeError.
     */
    destroy(): void;
}
