/**
 * Versions of a song: listing them, choosing the favourite, correcting a wrong
 * group, and keeping a set to one version of each (#280).
 */

import type express from "express";
import { withFacts } from "./mixFilters";
import {
    favourites,
    removeCorrection,
    removeFavourites,
    saveCorrection,
    saveFavourite,
} from "./songStore";
import {
    dropSearchCache,
    favouriteBySong,
    regroupSongs,
    songTracks,
    songVersions,
} from "./trackIndex";

/** Every version of a track's song, the favourite marked. */
export function versionsOfSong(itemId: string) {
    const versions = songVersions(itemId);
    const chosen = favouriteBySong(versions[0]?.libraryId);
    return versions.map((v) => ({ ...v, songFavourite: chosen.get(v.song) === v.itemId }));
}

/** Drop any favourite of this song, whichever version it was. */
function favouritesOfSong(itemId: string): string[] {
    const versions = songVersions(itemId);
    const items = new Set(versions.map((v) => v.itemId));
    const recordings = new Set(versions.map((v) => v.recordingId).filter(Boolean));
    return favourites()
        .filter((f) => items.has(f.itemId) || (f.recordingId && recordings.has(f.recordingId)))
        .map((f) => f.itemId);
}

export function setFavourite(itemId: string): boolean {
    const track = songTracks([itemId]).get(itemId);
    if (!track) return false;
    saveFavourite({ itemId, recordingId: track.recordingId }, favouritesOfSong(itemId));
    dropSearchCache();
    return true;
}

export function clearFavourite(itemId: string): void {
    removeFavourites(favouritesOfSong(itemId));
    dropSearchCache();
}

/** This track is not a version of the others: give it a song of its own. */
export function splitFromSong(itemId: string): void {
    saveCorrection(itemId, null);
    regroupSongs();
}

/** This track's whole song is the same song as `joinItemId`'s. */
export function joinSongs(itemId: string, joinItemId: string): boolean {
    const found = songTracks([itemId, joinItemId]);
    if (!found.has(itemId) || !found.has(joinItemId)) return false;
    const moving = songVersions(itemId).map((v) => v.itemId);
    if (moving.includes(joinItemId)) return true;
    removeCorrection(joinItemId);
    for (const id of moving) saveCorrection(id, joinItemId);
    regroupSongs();
    return true;
}

export function undoCorrection(itemId: string): void {
    removeCorrection(itemId);
    regroupSongs();
}

/** Keep the first of any two versions of one song. Unknown ids stay. */
export function oneVersionEach(itemIds: string[]): string[] {
    const known = songTracks(itemIds);
    const seen = new Set<string>();
    return itemIds.filter((id) => {
        const song = known.get(id)?.song ?? id;
        if (seen.has(song)) return false;
        seen.add(song);
        return true;
    });
}

type PickedTrack = {
    itemId: string;
    name: string | null;
    artist: string | null;
    albumId?: string | null;
    runtimeTicks?: number | null;
};

/**
 * For tracks the station picked (radio, pasted tracklists): swap each for its
 * song's favourite, and let each song in once.
 */
export function favouriteVersions<T extends PickedTrack>(tracks: T[]): Array<T & { song?: string }> {
    const known = songTracks(tracks.map((t) => t.itemId));
    const chosen = favouriteBySong();
    const favouriteRows = songTracks([...chosen.values()]);
    const seen = new Set<string>();
    const picked: Array<T & { song?: string }> = [];
    for (const track of tracks) {
        const song = known.get(track.itemId)?.song;
        if (seen.has(song ?? track.itemId)) continue;
        seen.add(song ?? track.itemId);
        const best = song ? favouriteRows.get(chosen.get(song) ?? "") : undefined;
        picked.push(
            best && best.itemId !== track.itemId
                ? {
                      ...track,
                      song,
                      itemId: best.itemId,
                      name: best.name,
                      artist: best.artist,
                      albumId: best.albumId,
                      runtimeTicks: best.runtimeTicks,
                  }
                : { ...track, song },
        );
    }
    return picked;
}

/** Which song each id belongs to; ids the index does not know are left out. */
export function songsOf(itemIds: string[]): Record<string, string> {
    return Object.fromEntries([...songTracks(itemIds)].map(([id, track]) => [id, track.song]));
}

export function mountSongRoutes(app: express.Express, guard: express.RequestHandler): void {
    const id = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 64) : "");

    app.get("/music/songs", guard, (req, res) => {
        const ids = String(req.query.ids || "").split(",").slice(0, 100);
        res.json({ songs: songsOf(ids) });
    });
    app.get("/music/song/:itemId", guard, (req, res) => {
        res.json({ versions: withFacts(versionsOfSong(id(req.params.itemId)), req.query.key) });
    });
    app.put("/music/song/:itemId/favourite", guard, (req, res) => {
        if (setFavourite(id(req.params.itemId))) res.json({ ok: true });
        else res.status(404).json({ error: "That track is not in the index." });
    });
    app.delete("/music/song/:itemId/favourite", guard, (req, res) => {
        clearFavourite(id(req.params.itemId));
        res.json({ ok: true });
    });
    app.post("/music/song/:itemId/split", guard, (req, res) => {
        splitFromSong(id(req.params.itemId));
        res.json({ ok: true });
    });
    app.post("/music/song/:itemId/join", guard, (req, res) => {
        if (joinSongs(id(req.params.itemId), id(req.body?.joinItemId))) res.json({ ok: true });
        else res.status(404).json({ error: "That track is not in the index." });
    });
    app.delete("/music/song/:itemId/correction", guard, (req, res) => {
        undoCorrection(id(req.params.itemId));
        res.json({ ok: true });
    });
}
