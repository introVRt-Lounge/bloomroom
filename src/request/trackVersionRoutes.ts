import express from "express";
import { client } from "../jellyfin";
import { identityFromRequest } from "./accessIdentity";
import type { AlbumRequestStore } from "./albumRequestStore";
import type { LidarrClient } from "./lidarrClient";
import { versionsOfSong } from "../audio/songs";
import { searchRecordings } from "./musicBrainz";
import {
    baseTitle,
    fetchState,
    lengthMatches,
    recordingQuery,
    sameSong,
    songQuery,
    songsFromRecordings,
    versionsFromRecordings,
    type TrackVersion,
} from "./trackVersions";

const TICKS_PER_SECOND = 10_000_000;

type Wanted = { title: string; artist: string; seconds: number };

function wantedFrom(source: Record<string, unknown>): Wanted | null {
    const title = String(source.title || "").trim();
    const artist = String(source.artist || "").trim();
    const seconds = Number(source.seconds);
    if (!title || !artist || title.length > 200 || artist.length > 200) return null;
    if (!baseTitle(title) || !(seconds > 0) || seconds > 4 * 3600) return null;
    return { title, artist, seconds };
}

async function versionsFor(wanted: Wanted): Promise<TrackVersion[]> {
    const rows = await searchRecordings(recordingQuery(wanted.artist, wanted.title, wanted.seconds));
    return versionsFromRecordings(rows, wanted);
}

export async function libraryHolds(wanted: Wanted): Promise<boolean> {
    return (await heldCopies(undefined, wanted)).some((c) => lengthMatches(c.seconds, wanted.seconds));
}

/** Every copy of the song in the library, asked live so new imports show up. */
async function heldCopies(libraryId: string | undefined, wanted: Wanted, itemId = "") {
    // The whole song group when the index knows the track (#280); titles otherwise.
    const group = itemId ? versionsOfSong(itemId) : [];
    if (group.length) {
        return group.map((r) => ({
            itemId: r.itemId,
            name: r.name,
            artist: r.artist,
            seconds: Math.round((r.runtimeTicks || 0) / TICKS_PER_SECOND),
        }));
    }
    const rows = await client.searchMusicTracks(libraryId, baseTitle(wanted.title), 100);
    return rows
        .filter((r) =>
            sameSong({ title: r.name || "", artist: r.artist || "" }, wanted),
        )
        .map((r) => ({
            itemId: r.itemId,
            name: r.name,
            artist: r.artist,
            seconds: Math.round((r.runtimeTicks || 0) / TICKS_PER_SECOND),
        }))
        .sort((a, b) => b.seconds - a.seconds);
}

export function mountTrackVersionRoutes(
    app: express.Express,
    opts: { enabled: boolean; lidarr: LidarrClient | null; store: AlbumRequestStore | null },
): void {
    const signedIn = async (req: express.Request, res: express.Response) => {
        if (!opts.enabled || !opts.lidarr || !opts.store) {
            res.status(503).json({ error: "Version fetching is not configured." });
            return null;
        }
        const identity = await identityFromRequest(req);
        if (!identity) res.status(401).json({ error: "Sign in to fetch versions." });
        return identity;
    };
    const libraryOf = (value: unknown) => String(value || "").trim() || undefined;

    app.get("/api/track-versions", async (req, res) => {
        if (!(await signedIn(req, res))) return;
        const wanted = wantedFrom(req.query);
        if (!wanted) {
            res.status(400).json({ error: "Title, artist and length are required." });
            return;
        }
        try {
            const [held, versions] = await Promise.all([
                heldCopies(libraryOf(req.query.libraryId), wanted, String(req.query.itemId || "")),
                versionsFor(wanted),
            ]);
            res.json({
                held,
                versions: versions.map(({ releaseIds, releaseGroupId, ...v }) => ({
                    ...v,
                    held: held.some((c) => lengthMatches(c.seconds, v.seconds)),
                })),
            });
        } catch {
            console.error("track version lookup failed");
            res.status(502).json({ error: "The release catalogue is busy. Try again shortly." });
        }
    });

    /** A song the library has no copy of, by whatever was typed (#319). */
    const songsFor = async (typed: unknown) => {
        const q = String(typed || "").trim();
        if (q.length > 200 || !songQuery(q)) return null;
        return songsFromRecordings(await searchRecordings(songQuery(q)), q);
    };

    app.get("/api/song-requests", async (req, res) => {
        if (!(await signedIn(req, res))) return;
        try {
            const songs = await songsFor(req.query.q);
            if (!songs) {
                res.status(400).json({ error: "Type a song to look for." });
                return;
            }
            res.json({ held: [], versions: songs.map(({ releaseIds, releaseGroupId, ...v }) => ({ ...v, held: false })) });
        } catch {
            console.error("song lookup failed");
            res.status(502).json({ error: "The release catalogue is busy. Try again shortly." });
        }
    });

    app.post("/api/track-versions", async (req, res) => {
        const identity = await signedIn(req, res);
        if (!identity) return;
        // Either a longer copy of a held track, or a song found from typed words.
        const typed = String(req.body?.q || "");
        const wanted = typed ? null : wantedFrom(req.body || {});
        const versionId = String(req.body?.versionId || "");
        if ((!typed && !wanted) || !versionId) {
            res.status(400).json({ error: "Invalid selection." });
            return;
        }
        try {
            // Looked up again so the length and release come from the catalogue, not the browser.
            const listed = wanted
                ? (await versionsFor(wanted)).map((v) => ({ ...v, artist: wanted.artist }))
                : ((await songsFor(typed)) ?? []);
            const version = listed.find((v) => v.id === versionId);
            if (!version) {
                res.status(404).json({ error: "That version is no longer listed." });
                return;
            }
            const result = await opts.lidarr!.requestEdition(version.releaseGroupId, version.releaseIds);
            if (result.status === "has_files") {
                res.status(409).json({
                    error:
                        "Files from that release are already held, so it was not fetched again " +
                        "to avoid replacing them.",
                });
                return;
            }
            if (result.status === "no_edition") {
                res.status(404).json({ error: "No edition with that version can be fetched." });
                return;
            }
            const record =
                opts.store!.findOpen(version.releaseGroupId, identity.discordUserId) ||
                opts.store!.add({
                    foreignAlbumId: version.releaseGroupId,
                    title: result.album.title,
                    artist: result.album.artist,
                    year: result.album.year,
                    discordUserId: identity.discordUserId,
                    lidarrId: result.album.id,
                    track: {
                        title: version.title,
                        artist: version.artist,
                        seconds: version.seconds,
                        searchCommandId: result.status === "searching" ? result.commandId : null,
                    },
                });
            res.json({
                ok: true,
                requestId: record.id,
                message:
                    result.status === "already_queued"
                        ? "That release is already on its way."
                        : "Searching for it now.",
            });
        } catch {
            console.error("track version fetch failed");
            res.status(502).json({ error: "Could not queue that version. Try again later." });
        }
    });

    app.get("/api/track-versions/fetches", async (req, res) => {
        const identity = await signedIn(req, res);
        if (!identity) return;
        const libraryId = libraryOf(req.query.libraryId);
        try {
            const fetches = [];
            for (const row of opts.store!.listTrackFetches(identity.discordUserId, 5)) {
                fetches.push({
                    id: row.id,
                    title: row.track!.title,
                    seconds: row.track!.seconds,
                    ...(await fetchState(row, opts.lidarr!, (w) => heldCopies(libraryId, w))),
                });
            }
            res.json({ fetches });
        } catch {
            console.error("track version status failed");
            res.status(502).json({ error: "Could not read fetch status." });
        }
    });
}
