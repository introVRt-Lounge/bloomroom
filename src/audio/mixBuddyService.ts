/**
 * Feeds the mix buddy from the track index and the analysis store (#270).
 */

import { gridSummaries, hasGrid, readGrid, sourceStamp } from "./djGridStore";
import { readSections } from "./djSections";
import { camelotCode } from "./camelot";
import { bridgeSong, critiqueMix, fixMix, type BuddyTrack, type Candidate, type Critique, type Swap } from "./mixBuddy";
import { trackFacts } from "./trackFacts";
import { favouriteBySong, openTrackIndex } from "./trackIndex";

/** A genre pool smaller than this is too thin to draw fresh tracks from. */
const MIN_POOL = 50;

type IndexRow = {
    itemId: string;
    libraryId: string;
    name: string | null;
    artist: string | null;
    albumId: string | null;
    runtimeTicks: number | null;
    favorite: number;
    songKey: string | null;
};

/** What the media server says of a track the index has not caught up with. */
export type LibraryLookup = (
    ids: string[],
) => Promise<Array<{ itemId: string; name: string | null; artist: string | null; albumId?: string | null; runtimeTicks?: number | null }>>;

export type BuddyRow = {
    itemId: string;
    name: string | null;
    artist: string | null;
    albumId: string | null;
    song: string | null;
    runtimeTicks: number | null;
    bpm: number | null;
    camelot: string | null;
    favorite: boolean;
    pinned: boolean;
    /** Likely time on air; null when the bake would drop it or it is unread. */
    playMs: number | null;
};

export type BuddyResult = {
    /** Every track the response mentions, including swapped-out ones. */
    rows: BuddyRow[];
    critique: Critique;
    /** Only after a fix: the cart as it should now stand. */
    order?: string[];
    swaps?: Swap[];
    pinnedProblems?: Array<{ itemId: string; reason: string }>;
    /** An asked-for swap was held back: the track is kept, and `force` was not sent. */
    kept?: "pinned" | "favourite";
    /** The song found to sit between two tracks; null when none does. */
    bridge?: Pick<BuddyRow, "itemId" | "name" | "artist" | "albumId" | "song" | "runtimeTicks"> | null;
};

function indexRows(ids: string[]): Map<string, IndexRow> {
    const rows = openTrackIndex()
        .prepare("SELECT * FROM tracks WHERE itemId IN (SELECT value FROM json_each(?))")
        .all(JSON.stringify(ids)) as IndexRow[];
    return new Map(rows.map((row) => [row.itemId, row]));
}

/** Index rows, filled in from the media server for anything not indexed yet. */
export async function cartRows(ids: string[], lookup: LibraryLookup): Promise<Map<string, IndexRow>> {
    const rows = indexRows(ids);
    const unindexed = ids.filter((id) => !rows.has(id));
    for (const t of unindexed.length ? await lookup(unindexed) : []) {
        rows.set(t.itemId, {
            itemId: t.itemId,
            libraryId: "",
            name: t.name,
            artist: t.artist,
            albumId: t.albumId ?? null,
            runtimeTicks: t.runtimeTicks ?? null,
            favorite: 0,
            songKey: null,
        });
    }
    return rows;
}

function load(itemId: string, row: IndexRow | undefined, pinned: boolean): BuddyTrack {
    const stamp = sourceStamp({ runtimeTicks: row?.runtimeTicks });
    const grid = row ? readGrid(itemId, stamp) : null;
    return {
        itemId,
        name: row?.name ?? null,
        artist: row?.artist ?? null,
        song: row?.songKey ?? null,
        report: grid ? { ...grid, sections: readSections(itemId, stamp) } : null,
        missing: !row,
        // Favourites are kept as if pinned: flagged, never swapped away.
        pinned: pinned || Number(row?.favorite) === 1,
    };
}

/** Analysed tracks sharing a genre with the cart, or the whole library if few do. */
function candidatePool(cartIds: string[], libraryIds: string[]): Candidate[] {
    const handle = openTrackIndex();
    const sql = (extra: string) =>
        `SELECT t.itemId, t.name, t.artist, t.songKey AS song FROM tracks t
         WHERE t.libraryId IN (SELECT value FROM json_each(?)) ${extra}`;
    const byGenre = handle
        .prepare(
            sql(`AND t.itemId IN (SELECT itemId FROM track_genres WHERE genre IN
                   (SELECT genre FROM track_genres WHERE itemId IN (SELECT value FROM json_each(?))))`),
        )
        .all(JSON.stringify(libraryIds), JSON.stringify(cartIds));
    const grids = new Map(gridSummaries().map((g) => [g.itemId, g]));
    const chosen = favouriteBySong();
    const analysed = (rows: unknown[]) =>
        (rows as Array<{ itemId: string; name: string | null; artist: string | null; song: string | null }>).flatMap((row) => {
            // A song with a favourite is only ever offered as that version.
            const favourite = row.song ? chosen.get(row.song) : undefined;
            if (favourite && favourite !== row.itemId) return [];
            const g = grids.get(row.itemId);
            return g?.medianBpm ? [{ ...row, medianBpm: g.medianBpm, key: g.musicalKey ?? "" }] : [];
        });
    const pool = analysed(byGenre);
    if (pool.length >= MIN_POOL) return pool;
    return analysed(handle.prepare(sql("")).all(JSON.stringify(libraryIds)));
}

export async function runMixBuddy(
    request: {
        trackIds: string[];
        pinnedIds: string[];
        seenIds: string[];
        fix: boolean;
        /** With `fix`: swap only this track, for a different song (#359). */
        replace?: string;
        force?: boolean;
        /** Find a song to play between this track and the next (#368). */
        bridgeAfter?: string;
    },
    lookup: LibraryLookup,
): Promise<BuddyResult> {
    const pinned = new Set(request.pinnedIds);
    const rows = await cartRows(request.trackIds, lookup);
    const cart = request.trackIds.map((id) => load(id, rows.get(id), pinned.has(id)));

    if (request.replace && !request.force) {
        const favourite = Number(rows.get(request.replace)?.favorite) === 1;
        if (pinned.has(request.replace) || favourite) {
            return { rows: [], critique: critiqueMix(cart, { keepOrder: true }), kept: favourite ? "favourite" : "pinned" };
        }
    }

    if (request.bridgeAfter) {
        const libraryIds = [...new Set([...rows.values()].map((row) => row.libraryId).filter(Boolean))];
        const found = bridgeSong(
            cart,
            request.bridgeAfter,
            candidatePool(request.trackIds, libraryIds),
            (c) => {
                const loaded = load(c.itemId, indexRows([c.itemId]).get(c.itemId), false);
                return loaded.report ? loaded : null;
            },
            { seen: request.seenIds },
        );
        const row = found ? indexRows([found.itemId]).get(found.itemId) : undefined;
        return {
            rows: [],
            critique: critiqueMix(cart, { keepOrder: true }),
            bridge: found && row
                ? {
                      itemId: found.itemId,
                      name: row.name,
                      artist: row.artist,
                      albumId: row.albumId,
                      song: row.songKey,
                      runtimeTicks: row.runtimeTicks,
                  }
                : null,
        };
    }

    let critique: Critique;
    let fixed: ReturnType<typeof fixMix> | null = null;
    if (request.fix) {
        const libraryIds = [...new Set([...rows.values()].map((row) => row.libraryId).filter(Boolean))];
        fixed = fixMix(
            cart,
            candidatePool(request.trackIds, libraryIds),
            (c) => {
                const found = load(c.itemId, indexRows([c.itemId]).get(c.itemId), false);
                return found.report ? found : null;
            },
            { seen: request.seenIds, replace: request.replace },
        );
        critique = fixed.critique;
    } else {
        critique = critiqueMix(cart);
    }

    const mentioned = [...new Set([...request.trackIds, ...(fixed?.tracks.map((t) => t.itemId) ?? [])])];
    const all = new Map([...rows, ...indexRows(mentioned)]);
    const facts = trackFacts();
    const reports = new Map([...cart, ...(fixed?.tracks ?? [])].map((t) => [t.itemId, t.report]));
    return {
        rows: mentioned.map((itemId) => {
            const row = all.get(itemId);
            // Only figures the verdict used: a stale analysis shows as unread.
            const read = row ? hasGrid(itemId, sourceStamp({ runtimeTicks: row.runtimeTicks })) : false;
            const fact = read ? facts.get(itemId) : undefined;
            return {
                itemId,
                name: row?.name ?? null,
                artist: row?.artist ?? null,
                song: row?.songKey ?? null,
                albumId: row?.albumId ?? null,
                runtimeTicks: row?.runtimeTicks ?? null,
                // The tempo the verdict used stands in when no tag tempo can be fitted.
                bpm: fact?.bpm ?? reports.get(itemId)?.medianBpm ?? null,
                camelot: fact?.camelot ?? camelotCode(fact?.key),
                favorite: Number(row?.favorite) === 1,
                pinned: pinned.has(itemId),
                playMs: critique.playMs[itemId] ?? null,
            };
        }),
        critique,
        ...(fixed
            ? {
                  order: fixed.tracks.map((t) => t.itemId),
                  swaps: fixed.swaps,
                  pinnedProblems: fixed.pinnedProblems,
              }
            : {}),
    };
}
