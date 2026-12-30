/**
 * Where an audition starts.
 *
 * Starting at 0:00 is useless for this job: intros, count-ins and ambient
 * build-ups tell you nothing about whether a track belongs in a set. The
 * Wadsworth constant - skip the first 30% - lands on the part of the track that
 * actually characterises it, which is what you are judging when you pick.
 *
 * Shared with the client, which needs the start to show a position.
 */

export const WADSWORTH = 0.3;
export const SKIP_SECONDS = 30;

/** Jellyfin RunTimeTicks are 100-nanosecond units. */
const TICKS_PER_SECOND = 10_000_000;

/**
 * `at` is the requested position; anything that is not a usable number means
 * the Wadsworth point. An unknown length starts at the top.
 */
export function previewStartSeconds(runtimeTicks: number | null | undefined, at?: unknown): number {
    const total = typeof runtimeTicks === "number" && runtimeTicks > 0
        ? runtimeTicks / TICKS_PER_SECOND
        : 0;
    const asked = typeof at === "string" && at.trim() ? Number(at) : typeof at === "number" ? at : NaN;
    const wanted = Number.isFinite(asked) ? Math.max(0, asked) : total * WADSWORTH;
    const latest = total ? Math.max(0, total - 1) : wanted;
    return Math.round(Math.min(wanted, latest) * 100) / 100;
}

/** Low enough to start instantly over the network. This is an audition, not a render. */
export const PREVIEW_BITRATE = 96_000;

export function secondsToTicks(seconds: number): number {
    return Math.round(seconds * TICKS_PER_SECOND);
}
