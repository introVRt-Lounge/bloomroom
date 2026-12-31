/**
 * Which tracks are versions of one song (#280).
 *
 * A song is a MusicBrainz Work by one primary artist: copies, edits and remixes
 * are recordings that perform the same work, and a cover by someone else is a
 * different song. Tracks whose work is not known yet are matched on artist and
 * title with the version label removed. An operator correction beats both.
 *
 * Pure: callers supply what is known, this returns a key per track.
 */

import { normalise, primaryArtist } from "../request/trackVersions";

export type GroupableTrack = {
    itemId: string;
    name: string | null;
    artist: string | null;
    artistMbid?: string | null;
    recordingId?: string | null;
};

/** What MusicBrainz says about a recording. */
export type RecordingWork = {
    /** The one work it performs; null for none, or for a medley of several. */
    workId: string | null;
    /** The recording it is a remix or edit of. */
    originalId: string | null;
};

/** `joinItemId` null: this track stands alone. */
export type Correction = { itemId: string; joinItemId: string | null };

const VERSION_LABEL =
    /\b(mix|remix|rmx|edit|version|dub|rework|bootleg|remaster(ed)?|live|instrumental|acoustic|radio|extended|club|vocal|feat|ft|featuring)\b/i;

/** The title without "(Airscape remix)" and the like; "(Part 2)" stays. */
export function songTitle(name: string): string {
    return name
        .replace(/\s*[([{][^)\]}]*[)\]}]/g, (label) => (VERSION_LABEL.test(label) ? "" : label))
        .replace(/\s+-\s+[^-]*\b(mix|remix|edit|version)\b[^-]*$/i, "")
        .replace(/\s+(feat\.?|ft\.|featuring)\s.*$/i, "")
        .trim();
}

export function songKeys(
    tracks: GroupableTrack[],
    works: Map<string, RecordingWork>,
    corrections: Correction[] = [],
): Map<string, string> {
    const workOf = (recordingId: string | null | undefined): string | null => {
        const known = recordingId ? works.get(recordingId) : undefined;
        if (!known) return null;
        return known.workId ?? (known.originalId ? (works.get(known.originalId)?.workId ?? null) : null);
    };
    const titleKey = (track: GroupableTrack): string | null => {
        const title = normalise(songTitle(track.name || ""));
        const artist = normalise(primaryArtist(track.artist || ""));
        return title && artist ? `t:${artist}:${title}` : null;
    };

    const keys = new Map<string, string>();
    /** Work songs known under each artist and title, for copies with no work of their own. */
    const byTitle = new Map<string, Set<string>>();
    const unmatched: GroupableTrack[] = [];
    for (const track of tracks) {
        const work = workOf(track.recordingId);
        if (!work) {
            unmatched.push(track);
            continue;
        }
        const artist = track.artistMbid || normalise(primaryArtist(track.artist || ""));
        const key = `w:${work}:${artist}`;
        keys.set(track.itemId, key);
        const title = titleKey(track);
        if (title) byTitle.set(title, (byTitle.get(title) ?? new Set()).add(key));
    }
    for (const track of unmatched) {
        const title = titleKey(track);
        const matched = title ? byTitle.get(title) : undefined;
        keys.set(
            track.itemId,
            matched?.size === 1 ? [...matched][0] : (title ?? `i:${track.itemId}`),
        );
    }

    // Splits first, so that joining a split-off track reaches its new song.
    for (const { itemId, joinItemId } of corrections) {
        if (joinItemId === null && keys.has(itemId)) keys.set(itemId, `i:${itemId}`);
    }
    for (const { itemId, joinItemId } of corrections) {
        const target = joinItemId ? keys.get(joinItemId) : undefined;
        if (target && keys.has(itemId)) keys.set(itemId, target);
    }
    return keys;
}
