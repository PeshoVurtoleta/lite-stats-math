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
 * plus quantiles via insertion sort (n ≤ 8) or median-of-three quickselect.
 */
export class StatsMath {
    /**
     * @param capacity scratchpad size; must be ≥ the largest count any
     *        RingBuffer passed to {@link compute} will hold. Size to
     *        `ringBuffer.capacity`.
     * @throws RangeError if capacity is not a finite positive number.
     */
    constructor(capacity: number);

    /**
     * Single-pass avg / min / max + p01 / p99. Mutates `out` and returns it.
     * On an empty or all-NaN window every field is set to 0.
     */
    compute(ringBuffer: RingBuffer, out: StatsOut): StatsOut;

    /**
     * Compute a single quantile p ∈ [0, 1] (clamped) and write it to
     * `out[key]`. Useful when you only need one tail.
     */
    quantile(ringBuffer: RingBuffer, p: number, out: StatsOut, key?: string): StatsOut;

    /** Drop the scratchpad reference. Subsequent calls are undefined behavior. */
    destroy(): void;
}
