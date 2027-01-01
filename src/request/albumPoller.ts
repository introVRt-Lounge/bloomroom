import { AlbumRequestStore, type RequestedTrack } from "./albumRequestStore";
import { LidarrClient } from "./lidarrClient";
import { albumWant, type WantLidarr } from "./wantStatus";
import {
    availablePastGrace,
    DEFAULT_ALBUM_READY_GRACE_MS,
} from "./albumReadyNotify";

export type AlbumPollLidarr = WantLidarr;

type Held = (track: RequestedTrack) => Promise<boolean>;

/**
 * One poll pass: mark queued albums available when Lidarr has all tracks.
 * Leave `available` for client toast + ack; only auto-clear after grace.
 */
export async function advanceAlbumRequestPoll(opts: {
    store: AlbumRequestStore;
    lidarr: AlbumPollLidarr;
    /** True when the library holds the requested song at its expected length. */
    held?: Held;
    nowMs?: number;
    graceMs?: number;
}): Promise<void> {
    const nowMs = opts.nowMs ?? Date.now();
    const graceMs = opts.graceMs ?? DEFAULT_ALBUM_READY_GRACE_MS;

    for (const row of opts.store.listPending()) {
        let current = row;
        if (current.status === "queued") {
            try {
                const want = await albumWant(current, opts.lidarr, opts.held);
                if (want.state === "gone") opts.store.markDropped(current.id);
                if (want.state === "ready") {
                    const updated = opts.store.markAvailable(current.id);
                    if (updated) current = updated;
                }
            } catch {
                // No answer is not a verdict: leave the request as it is.
                console.error("album request status check failed");
            }
        }
        if (
            current.status === "available" &&
            availablePastGrace(current.availableAt, nowMs, graceMs)
        ) {
            // Listen album requests stay quiet in Discord; movie/TV still announce.
            opts.store.markNotified(current.id);
        }
    }
}

export function startAlbumRequestPoller(opts: {
    store: AlbumRequestStore;
    lidarr: LidarrClient;
    held?: Held;
    pollMs: number;
    graceMs?: number;
}): { stop: () => void } {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const graceMs = opts.graceMs ?? DEFAULT_ALBUM_READY_GRACE_MS;

    const tick = async () => {
        if (stopped) return;
        try {
            await advanceAlbumRequestPoll({
                store: opts.store,
                lidarr: opts.lidarr,
                held: opts.held,
                nowMs: Date.now(),
                graceMs,
            });
        } catch (err) {
            console.error("album request poller error");
        } finally {
            if (!stopped) {
                timer = setTimeout(() => void tick(), opts.pollMs);
            }
        }
    };

    timer = setTimeout(() => void tick(), Math.min(5_000, opts.pollMs));

    return {
        stop: () => {
            stopped = true;
            if (timer) clearTimeout(timer);
        },
    };
}
