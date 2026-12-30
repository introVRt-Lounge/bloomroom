/**
 * Longer versions of one track, from MusicBrainz recording search results.
 *
 * Lidarr works per release and only knows track lengths for albums it already
 * holds, so "which versions of this song exist, and how long are they" comes
 * from MusicBrainz. A MusicBrainz release-group id is Lidarr's foreignAlbumId
 * and a release id is its foreignReleaseId, so a pick feeds straight back in.
 */

import type { AlbumRequestRecord } from "./albumRequestStore";
import type { LidarrClient } from "./lidarrClient";

const VARIOUS_ARTISTS_ID = "89ad4ac3-39f7-470e-963a-56509c546377";

/** A version must beat the held copy by this much to count as longer. */
export const LONGER_BY_SECONDS = 30;

export interface TrackVersion {
    /** recordingId:releaseGroupId - stable across lookups. */
    id: string;
    title: string;
    note: string | null;
    seconds: number;
    releaseTitle: string;
    releaseArtist: string;
    year: number | null;
    kind: string;
    releaseGroupId: string;
    releaseIds: string[];
}

export function baseTitle(title: string): string {
    return title
        .replace(/\s*[([{][^)\]}]*[)\]}]/g, " ")
        .replace(/\s+-\s+.*\b(mix|remix|edit|version)\b.*$/i, " ")
        .replace(/\s+(feat\.?|ft\.|featuring)\s.*$/i, " ")
        .replace(/\s+/g, " ")
        .trim();
}

export function primaryArtist(artist: string): string {
    return artist.split(/\s+(?:feat\.?|ft\.|featuring)\s|\s*[;/]\s*|\s*,\s+/i)[0].trim();
}

export function normalise(text: string): string {
    return text
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/&/g, "and")
        .replace(/[^\p{L}\p{N}]+/gu, "");
}

export function sameSong(
    a: { title: string; artist: string },
    b: { title: string; artist: string },
): boolean {
    if (normalise(baseTitle(a.title)) !== normalise(baseTitle(b.title))) return false;
    const x = normalise(primaryArtist(a.artist));
    const y = normalise(primaryArtist(b.artist));
    return x.includes(y) || y.includes(x);
}

function lucene(text: string): string {
    return text.replace(/["\\]/g, "\\$&");
}

export function recordingQuery(artist: string, title: string, currentSeconds: number): string {
    const min = Math.round((currentSeconds + LONGER_BY_SECONDS) * 1000);
    return (
        `recording:"${lucene(baseTitle(title))}" AND artist:"${lucene(primaryArtist(artist))}"` +
        ` AND dur:[${min} TO *]`
    );
}

interface MbCredit {
    name?: string;
    artist?: { id?: string };
}

interface MbRelease {
    id?: string;
    date?: string;
    "track-count"?: number;
    "artist-credit"?: MbCredit[];
    "release-group"?: {
        id?: string;
        title?: string;
        "primary-type"?: string;
        "secondary-types"?: string[];
    };
}

export interface MbRecording {
    id?: string;
    title?: string;
    disambiguation?: string;
    length?: number;
    "artist-credit"?: MbCredit[];
    releases?: MbRelease[];
}

const creditName = (credit: MbCredit[] | undefined) =>
    (credit || []).map((c) => c.name || "").filter(Boolean).join(", ");

/** Singles and EPs are the smallest download; compilations the least likely to be found. */
function releaseRank(kind: string): number {
    if (/compilation|soundtrack|live/i.test(kind)) return 2;
    return /^(single|ep)/i.test(kind) ? 0 : 1;
}

export function versionsFromRecordings(
    recordings: MbRecording[],
    current: { title: string; artist: string; seconds: number },
): TrackVersion[] {
    const wanted = normalise(baseTitle(current.title));
    const found: TrackVersion[] = [];
    for (const rec of recordings) {
        const seconds = Math.round((rec.length || 0) / 1000);
        if (!rec.id || !rec.title || seconds < current.seconds + LONGER_BY_SECONDS) continue;
        if (normalise(baseTitle(rec.title)) !== wanted) continue;
        // Some mix excerpts sit on ordinary compilations and only the recording note says so.
        if (/dj.?mix|\bmixed\b/i.test(rec.disambiguation || "")) continue;

        const groups = new Map<string, TrackVersion & { tracks: number }>();
        for (const release of rec.releases || []) {
            const group = release["release-group"];
            if (!release.id || !group?.id) continue;
            const secondary = group["secondary-types"] || [];
            // A DJ mix holds a blended excerpt, never the whole track.
            if (secondary.some((t) => /dj-mix|mixtape/i.test(t))) continue;
            const credit = release["artist-credit"] || rec["artist-credit"];
            // Requesting one would pull the whole "Various Artists" catalogue into Lidarr.
            if ((credit || []).some((c) => c.artist?.id === VARIOUS_ARTISTS_ID)) continue;

            const known = groups.get(group.id);
            const tracks = release["track-count"] || 0;
            if (known) {
                if (tracks < known.tracks) {
                    known.releaseIds.unshift(release.id);
                    known.tracks = tracks;
                } else {
                    known.releaseIds.push(release.id);
                }
                continue;
            }
            const year = parseInt((release.date || "").slice(0, 4), 10);
            groups.set(group.id, {
                id: `${rec.id}:${group.id}`,
                title: rec.title,
                note: rec.disambiguation || null,
                seconds,
                releaseTitle: group.title || "Unknown release",
                releaseArtist: creditName(credit) || current.artist,
                year: Number.isFinite(year) ? year : null,
                kind: [group["primary-type"], ...secondary].filter(Boolean).join(", ") || "Release",
                releaseGroupId: group.id,
                releaseIds: [release.id],
                tracks,
            });
        }
        for (const { tracks: _tracks, ...version } of groups.values()) found.push(version);
    }

    // One row per audible version: same name and length on several releases is one choice.
    found.sort((a, b) => releaseRank(a.kind) - releaseRank(b.kind) || (a.year || 9999) - (b.year || 9999));
    const rows: TrackVersion[] = [];
    for (const v of found) {
        const label = normalise(`${v.title} ${v.note || ""}`);
        if (!rows.some((r) => normalise(`${r.title} ${r.note || ""}`) === label && Math.abs(r.seconds - v.seconds) <= 3)) {
            rows.push(v);
        }
    }
    return rows.sort((a, b) => b.seconds - a.seconds);
}

export function lengthMatches(actualSeconds: number, expectedSeconds: number): boolean {
    return Math.abs(actualSeconds - expectedSeconds) <= Math.max(5, expectedSeconds * 0.02);
}

export type FetchState = "searching" | "downloading" | "arrived" | "imported" | "not_found";

export async function fetchState(
    row: AlbumRequestRecord,
    lidarr: Pick<LidarrClient, "queueSnapshot" | "searchRunning" | "getById">,
    held: (wanted: { title: string; artist: string; seconds: number }) => Promise<Array<{ seconds: number }>>,
): Promise<{ state: FetchState; message: string }> {
    const track = row.track!;
    if ((await held(track)).some((c) => lengthMatches(c.seconds, track.seconds))) {
        return { state: "arrived", message: "In the library at the expected length." };
    }
    const queued = (await lidarr.queueSnapshot()).find((q) => q.albumId === row.lidarrId);
    if (queued) return { state: "downloading", message: `Downloading: ${queued.eta}` };

    const album = row.lidarrId ? await lidarr.getById(row.lidarrId) : null;
    if (album?.ready) {
        return {
            state: "imported",
            message:
                "Downloaded, but the library has no copy at the expected length yet. " +
                "It may still be scanning, or the release was a different cut.",
        };
    }
    if (track.searchCommandId && (await lidarr.searchRunning(track.searchCommandId))) {
        return { state: "searching", message: "Searching for a source." };
    }
    return {
        state: "not_found",
        message: "No source available right now. It stays wanted and may turn up later.",
    };
}
