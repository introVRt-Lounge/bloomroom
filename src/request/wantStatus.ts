/** Where an open request really stands, asked of Lidarr / Radarr. Errors propagate. */
import type { RequestedTrack } from "./albumRequestStore";
import type { LidarrClient } from "./lidarrClient";
import type { RadarrClient } from "./radarrClient";

export type Want = { state: "gone" } | { state: "ready" } | { state: "waiting"; eta: string };

export const UNKNOWN_ETA = "status unavailable right now";

export type WantLidarr = Pick<LidarrClient, "getById" | "getByForeignAlbumId" | "queueSnapshot" | "readyTwin">;
export type WantRadarr = Pick<RadarrClient, "getByTmdbId" | "queueSnapshot">;

export async function albumWant(
    row: { lidarrId: number | null; foreignAlbumId: string; track?: RequestedTrack },
    lidarr: WantLidarr,
    held?: (track: RequestedTrack) => Promise<boolean>,
): Promise<Want> {
    const album =
        (row.lidarrId ? await lidarr.getById(row.lidarrId) : null) ??
        (await lidarr.getByForeignAlbumId(row.foreignAlbumId));
    if (album?.ready) return { state: "ready" };
    if (row.track ? await held?.(row.track) : album && (await lidarr.readyTwin(album))) {
        return { state: "ready" };
    }
    if (!album) return { state: "gone" };

    const queued = (await lidarr.queueSnapshot()).find((q) => q.albumId === album.id);
    if (queued) return { state: "waiting", eta: queued.eta };
    if (album.monitored === false) return { state: "gone" };
    if (album.trackFiles) return { state: "waiting", eta: `${album.trackFiles} of ${album.tracks} tracks in` };
    return {
        state: "waiting",
        eta: album.artistMonitored === false ? "not found, not being re-checked" : "wanted, not found yet",
    };
}

export async function movieWant(row: { tmdbId: number }, radarr: WantRadarr): Promise<Want> {
    const movie = await radarr.getByTmdbId(row.tmdbId);
    if (!movie) return { state: "gone" };
    if (movie.hasFile) return { state: "ready" };

    const queued = (await radarr.queueSnapshot()).find((q) => q.movieId === movie.id);
    if (queued) return { state: "waiting", eta: queued.eta };
    if (movie.monitored === false) return { state: "gone" };
    return { state: "waiting", eta: movie.released === false ? "not released yet" : "wanted, not found yet" };
}
