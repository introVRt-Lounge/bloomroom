/**
 * What the shared mix needs from the library, the planner and the baker (#422).
 * The server takes these as an interface so that the port's rules can be tested
 * without any of them, and so nothing here reaches a browser by accident: no
 * media server address or file path is part of what a person is sent.
 */
import { existsSync } from "fs";
import { getAudioJob } from "../audio/audioJobs";
import { allowedBakeRoots } from "../audio/bakeDir";
import { bakedAudioFilePath, isSafeBakedPath } from "../audio/bakedStream";
import { auditionedJoin, plannedSet, type CartTracks } from "../audio/cartPlan";
import { djAnalyzerConfigured } from "../audio/djAnalyze";
import { redact } from "../audio/joinFailure";
import { fileMissing } from "../audio/trackFile";
import { cartBakeKey } from "../audio/listenCart";
import { findTapeByKey } from "../audio/listenLedger";
import type { MixTimeline } from "../audio/mixTimeline";
import { NOT_NOW, startBake } from "../audio/startBake";
import { indexedLibraryIds, searchTracksPage, songTracks, type SongTrack } from "../audio/trackIndex";
import { trackFacts } from "../audio/trackFacts";
import { PREVIEW_BITRATE, previewStartSeconds, secondsToTicks } from "../audio/trackPreview";
import { defaultCrossfadeSeconds } from "../audio/crossfade";
import type JellyfinClient from "../jellyfin/client";
import ProxyManager from "../jellyfin/proxy/proxyManager";
import type { MixTrack } from "./mixRoom";

export const SEARCH_ROWS = 30;
export const PREVIEW_SECONDS = 30;

export type PlannedJoin = {
    fromId: string;
    toId: string;
    label: string;
    weak: boolean;
};

export type MixPlanView = { totalMs: number; joins: PlannedJoin[] };

export type RecordedTape = {
    id: string;
    filePath: string;
    totalMs: number | null;
    tracks: Array<{ itemId: string; name: string | null; artist: string | null; startMs: number }>;
};

export type Recording =
    | { state: "working"; percent: number; label: string }
    | { state: "failed" }
    | { state: "ready"; tape: RecordedTape };

export interface MixLibrary {
    search(q: string): Array<MixTrack>;
    /** Null unless the id is a track in the music index. */
    track(itemId: string): MixTrack | null;
    plan(trackIds: string[]): Promise<MixPlanView>;
    /** True when the media server no longer has the track's file. */
    missing(itemId: string): Promise<boolean>;
    /** The WAV of join `index` of these tracks' plan. */
    join(trackIds: string[], index: number): Promise<string | null>;
    /** An MP3 of the track from a little way in; the caller cuts it to length. */
    preview(itemId: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array> | null>;
    /** Start recording, or find it already done; returns how to ask after it. */
    record(trackIds: string[], mayEncode: boolean): { error: string } | { resting: true } | { poll: () => Recording };
}

/** The room's order is the tape's order; a DJ mix where the analyser allows one. */
function mixOptions(trackIds: string[]) {
    const dj = djAnalyzerConfigured();
    return { trackIds, crossfade: true, beatmatch: dj, continuous: dj, reorder: false };
}

const runtimeMs = (ticks: number | null) => Math.round((ticks ?? 0) / 10_000);

export function mixLibrary(client: JellyfinClient): MixLibrary {
    const tracksByIds: CartTracks = (ids) => client.getAudioTracksByIds(ids);

    // `facts` is passed in: trackFacts() rescans the grid store, so once a request.
    const asTrack = (
        row: SongTrack | ReturnType<typeof searchTracksPage>["tracks"][number],
        facts: ReturnType<typeof trackFacts>,
    ): MixTrack => ({
        itemId: row.itemId,
        song: row.song,
        name: row.name,
        artist: row.artist,
        bpm: facts.get(row.itemId)?.bpm ?? null,
        runtimeMs: runtimeMs(row.runtimeTicks),
    });

    const recorded = (bakeKey: string, proxyId: string, timeline?: MixTimeline): RecordedTape | null => {
        const proxy = ProxyManager.getProxy(proxyId);
        const filePath = proxy ? bakedAudioFilePath(proxy) : null;
        if (!filePath || !isSafeBakedPath(filePath, allowedBakeRoots()) || !existsSync(filePath)) return null;
        const rows = (timeline ?? findTapeByKey(bakeKey)?.timeline)?.tracks ?? [];
        return {
            id: proxyId,
            filePath,
            totalMs: (timeline ?? findTapeByKey(bakeKey)?.timeline)?.totalMs ?? null,
            tracks: rows.map(({ itemId, name, artist, startMs }) => ({ itemId, name, artist, startMs })),
        };
    };

    return {
        search(q) {
            const found = indexedLibraryIds().flatMap(
                (libraryId) => searchTracksPage({ libraryId, q, limit: SEARCH_ROWS, sort: "relevance" }).tracks,
            );
            const facts = trackFacts();
            return found.slice(0, SEARCH_ROWS).map((row) => asTrack(row, facts));
        },
        track(itemId) {
            const row = songTracks([itemId]).get(itemId);
            return row ? asTrack(row, trackFacts()) : null;
        },
        missing: (itemId) => fileMissing(client.buildStaticAudioUrl(itemId)),
        async plan(trackIds) {
            const set = await plannedSet(mixOptions(trackIds), tracksByIds);
            if (!set) return { totalMs: 0, joins: [] };
            const names = { blend: "Blend", "short-blend": "Short blend", loop: "Looped bar", echo: "Echo out", cut: "Clean cut" };
            return {
                totalMs: set.preview.totalMs,
                joins: set.preview.joins.map((join) => {
                    // Judged by ear (#404), as the review screen says.
                    const poor = join.technique === "loop" || join.technique === "echo";
                    const clash = join.verdict === "clash";
                    const how = join.technique ? names[join.technique] : join.verdict === "cut" ? "Clean cut" : "Crossfade";
                    return {
                        fromId: join.fromId,
                        toId: join.toId,
                        label: clash ? `Weak join: ${how.toLowerCase()}` : poor ? `Not recommended: ${how.toLowerCase()}` : how,
                        weak: clash || poor,
                    };
                }),
            };
        },
        async join(trackIds, index) {
            try {
                const heard = await auditionedJoin(
                    { ...mixOptions(trackIds), join: index },
                    tracksByIds,
                    (itemId) => client.buildStaticAudioUrl(itemId),
                );
                return heard?.file ?? null;
            } catch (error) {
                // ffmpeg quotes its input, and that URL carries the media server's key.
                throw new Error(redact(error instanceof Error ? error.message : String(error)));
            }
        },
        async preview(itemId, signal) {
            const row = songTracks([itemId]).get(itemId);
            if (!row) return null;
            const from = previewStartSeconds(row.runtimeTicks);
            const upstream = await fetch(
                client.buildAudioPreviewUrl(itemId, secondsToTicks(from), PREVIEW_BITRATE),
                { signal },
            );
            return upstream.ok ? (upstream.body as ReadableStream<Uint8Array> | null) : null;
        },
        record(trackIds, mayEncode) {
            const options = mixOptions(trackIds);
            const started = startBake(cartBakeKey(trackIds), ProxyManager.PROXY_TIMEOUT, "Activity mix", {
                crossfadeSeconds: defaultCrossfadeSeconds(),
                beatmatch: options.beatmatch,
                continuous: options.continuous,
                keepOrder: true,
            }, mayEncode);
            if (started.kind === "refused") {
                return started.error === NOT_NOW ? { resting: true } : { error: started.error };
            }
            const jobId = started.kind === "started" ? started.job.jobId : null;
            return {
                poll() {
                    if (started.kind === "reused") {
                        const tape = recorded(started.bakeKey, started.proxyId);
                        return tape ? { state: "ready", tape } : { state: "failed" };
                    }
                    const job = getAudioJob(jobId!);
                    if (!job || job.status === "failed") return { state: "failed" };
                    if (job.status !== "ready") {
                        return {
                            state: "working",
                            percent: job.progress?.percent ?? 0,
                            // The job's own labels are not written for the Activity.
                            label: job.progress?.phase === "join" ? "Joining the tracks" : "Getting the tracks ready",
                        };
                    }
                    const tape = job.result ? recorded(started.bakeKey, job.result.proxyId, job.timeline) : null;
                    return tape ? { state: "ready", tape } : { state: "failed" };
                },
            };
        },
    };
}
