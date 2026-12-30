/**
 * Analyse a whole music library ahead of time, so mixing is a lookup.
 *
 * On-demand analysis is the slow half of a DJ bake: about 9 seconds of wall
 * clock per minute of audio, which on a twenty track set is the best part of
 * twenty minutes before anything renders. Run this once over a library and
 * those bakes start rendering immediately.
 *
 * Resumable by construction rather than by bookkeeping: every track that
 * finishes is written to the grid store, and the next pass only looks at what
 * the store does not already have. Interrupting it therefore costs at most the
 * track in flight. Progress is recorded for display, not for correctness.
 */

import path from "path";
import { client } from "../jellyfin";
import { openTrackIndex } from "./trackIndex";
import {
    analyzeConcurrency,
    healthyAnalyzers,
    parseDjReport,
    type DjTrackReport,
} from "./djAnalyze";
import { hasGrid, sourceStamp, writeGrid, writePrewarmState, coversTrack } from "./djGridStore";

export type PrewarmTrack = { itemId: string; name: string | null; runtimeTicks: number | null };

export type PrewarmResult = {
    libraryId: string;
    total: number;
    alreadyStored: number;
    analysed: number;
    failed: number;
    stopped: boolean;
};

/**
 * Every track the local index knows about for this library, oldest id first so
 * a resumed pass walks them in the same order.
 */
export function libraryTracksForPrewarm(
    libraryId: string,
    genres?: string[],
): PrewarmTrack[] {
    // Analysis costs ~100 s of CPU per track, so a whole library is days. Most
    // of it is never beatmatched either - nobody mixes out of a Sinatra record.
    // Scoping to the genres that actually get mixed turns days into hours, and
    // is only honest now that the genre tags are release-level.
    const wanted = (genres ?? []).map((g) => g.trim().toLowerCase()).filter(Boolean);
    const sql = wanted.length
        ? `SELECT t.itemId, t.name, t.runtimeTicks FROM tracks t
           WHERE t.libraryId = ?
             AND EXISTS (SELECT 1 FROM track_genres g
                         WHERE g.itemId = t.itemId
                           AND LOWER(g.genre) IN (${wanted.map(() => "?").join(",")}))
           ORDER BY t.itemId`
        : `SELECT itemId, name, runtimeTicks FROM tracks
           WHERE libraryId = ? ORDER BY itemId`;
    const rows = openTrackIndex()
        .prepare(sql)
        .all(libraryId, ...wanted) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
        itemId: String(row.itemId),
        name: row.name == null ? null : String(row.name),
        runtimeTicks: row.runtimeTicks == null ? null : Number(row.runtimeTicks),
    }));
}

/**
 * Tracks with no usable grid yet. This asks only whether a row exists - reading
 * the grids back would mean parsing ~24 KB of JSON per track purely to answer a
 * boolean, which on a ten thousand track library is hundreds of megabytes
 * before the first analysis starts.
 */
export function pendingPrewarmTracks(tracks: PrewarmTrack[]): PrewarmTrack[] {
    return tracks.filter((track) => !hasGrid(track.itemId, sourceStamp(track)));
}

/**
 * The track is gone, not the ring.
 *
 * Jellyfin keeps listing items whose files have been moved or renamed until it
 * rescans, so a bulk pass walks straight into runs of 404s. Those must not
 * count toward the dead-ring limit: the library reorganises constantly and a
 * contiguous block of stale ids was repeatedly killing a pass whose analysers
 * were all healthy.
 */
export class MissingTrackError extends Error {}

/** The file is damaged, not the ring: only part of it could be analysed. */
export class ShortAnalysisError extends Error {}

/** A stalled host must not wedge the pass; both calls are bounded. */
const DOWNLOAD_TIMEOUT_MS = 120000;
const ANALYZE_TIMEOUT_MS = 600000;
/** Consecutive track failures that mean the ring is gone, not the track bad. */
const FAILURE_LIMIT = 10;

async function analyseOne(base: string, track: PrewarmTrack): Promise<DjTrackReport | null> {
    const { itemId } = track;
    const token = (process.env.DJ_ANALYZE_TOKEN || "").trim();
    const response = await fetch(client.buildStaticAudioUrl(itemId), {
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) throw new MissingTrackError(`download failed (${response.status})`);
    // The analyser reads whatever ffmpeg reads, so the original bytes go
    // straight up - no normalising pass, which is most of what made the
    // analyser's own cache useless. Nothing needs them on disk.
    const bytes = Buffer.from(await response.arrayBuffer());
    const form = new FormData();
    form.append("audio", new Blob([bytes]), `${itemId}${path.extname(new URL(client.buildStaticAudioUrl(itemId)).pathname) || ".audio"}`);
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const analysed = await fetch(`${base}/analyze`, {
        method: "POST",
        headers,
        body: form,
        signal: AbortSignal.timeout(ANALYZE_TIMEOUT_MS),
    });
    if (!analysed.ok) {
        const detail = await analysed.text().catch(() => "");
        throw new Error(`analyser failed (${analysed.status})${detail ? `: ${detail.slice(0, 160)}` : ""}`);
    }
    const report = parseDjReport(await analysed.json());
    if (report && !coversTrack(report.durationSec, sourceStamp(track))) {
        throw new ShortAnalysisError(
            `only ${Math.round(report.durationSec)} s of ${Math.round((track.runtimeTicks ?? 0) / 1e7)} s could be analysed`,
        );
    }
    return report;
}

/**
 * Analyse everything in a library that has no grid yet.
 *
 * Work is pulled off a shared queue and spread across the healthy ring, so a
 * slow host takes fewer tracks rather than holding up the pass. `shouldStop`
 * is checked between tracks, which is what makes this safe to cancel.
 */
export async function prewarmLibraryGrids(
    libraryId: string,
    opts: {
        onProgress?: (done: number, total: number, label: string) => void;
        shouldStop?: () => boolean;
        limit?: number;
        /** Only analyse tracks carrying one of these genres. Empty = whole library. */
        genres?: string[];
    } = {},
): Promise<PrewarmResult> {
    const hosts = await healthyAnalyzers();
    if (!hosts.length) throw new Error("DJ analyser is not configured");

    const all = libraryTracksForPrewarm(libraryId, opts.genres);
    const outstanding = pendingPrewarmTracks(all);
    const alreadyStored = all.length - outstanding.length;
    const pending =
        opts.limit && opts.limit > 0 ? outstanding.slice(0, opts.limit) : outstanding;

    const result: PrewarmResult = {
        libraryId,
        total: all.length,
        alreadyStored,
        analysed: 0,
        failed: 0,
        stopped: false,
    };
    writePrewarmState(libraryId, {
        status: "running",
        done: result.alreadyStored,
        total: all.length,
        failed: 0,
    });
    if (!pending.length) {
        writePrewarmState(libraryId, { status: "done" });
        return result;
    }

    let next = 0;
    // A pass can run for days. If the ring dies halfway, carrying on would
    // just pull every remaining track off the media server at full
    // concurrency and fail it, so sustained failure stops the pass instead.
    let consecutiveFailures = 0;
    const worker = async (slot: number): Promise<void> => {
        while (true) {
            if (opts.shouldStop?.() || consecutiveFailures >= FAILURE_LIMIT) {
                result.stopped = true;
                return;
            }
            const index = next;
            next += 1;
            if (index >= pending.length) return;
            const track = pending[index];
            let stored = false;
            let missing = false;
            for (let attempt = 0; attempt < hosts.length && !stored && !missing; attempt += 1) {
                const base = hosts[(slot + index + attempt) % hosts.length];
                try {
                    const report = await analyseOne(base, track);
                    if (report) {
                        writeGrid(track.itemId, sourceStamp(track), report);
                        stored = true;
                    }
                } catch (err) {
                    // No point trying the next host for a track the media
                    // server will not serve to any of them.
                    // A damaged file likewise: every host decodes it the same.
                    if (err instanceof MissingTrackError || err instanceof ShortAnalysisError) missing = true;
                    console.warn(
                        `Pre-warm failed on ${base} for ${track.name || track.itemId}:`,
                        err instanceof Error ? err.message : err,
                    );
                }
            }
            if (stored) {
                result.analysed += 1;
                consecutiveFailures = 0;
            } else {
                result.failed += 1;
                // Only a failure the ring is responsible for counts toward
                // giving up. A missing track says nothing about the analysers.
                if (!missing) consecutiveFailures += 1;
            }
            const done = result.alreadyStored + result.analysed;
            writePrewarmState(libraryId, { done, failed: result.failed });
            opts.onProgress?.(done, all.length, track.name || track.itemId);
        }
    };
    const workers = Math.min(analyzeConcurrency(hosts.length), pending.length);
    await Promise.all(Array.from({ length: workers }, (_, slot) => worker(slot)));

    if (consecutiveFailures >= FAILURE_LIMIT) {
        console.warn(
            `DJ pre-warm for ${libraryId} gave up after ${consecutiveFailures} failures in a row`,
        );
    }
    writePrewarmState(libraryId, { status: result.stopped ? "stopped" : "done" });
    return result;
}
