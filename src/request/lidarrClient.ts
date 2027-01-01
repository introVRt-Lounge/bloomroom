import { arrFetch as fetch } from "./arrFetch";
import { mapLidarrLookupHits, type LidarrLookupHit } from "./lidarrLookup";
import { albumHasAllTracks, queueEtaLabel } from "./lidarrQueue";
import { normalise } from "./trackVersions";

export interface LidarrConfig {
    baseUrl: string;
    apiKey: string;
    qualityProfileId: number;
    metadataProfileId: number;
    rootFolder: string;
}

export interface LidarrAlbumStatus {
    id: number;
    foreignAlbumId: string;
    title: string;
    artist: string | null;
    year: number | null;
    ready: boolean;
    monitored?: boolean;
    artistMonitored?: boolean;
    artistId?: number;
    albumType?: string;
    trackFiles?: number;
    tracks?: number;
}

export interface LidarrQueueSnapshot {
    albumId: number | null;
    foreignAlbumId: string | null;
    eta: string;
}

export function readLidarrConfig(env: NodeJS.ProcessEnv = process.env): LidarrConfig | null {
    const baseUrl = (env.LIDARR_URL || "").trim().replace(/\/+$/, "");
    const apiKey = (env.LIDARR_API_KEY || "").trim();
    if (!baseUrl || !apiKey) return null;

    const qualityProfileId = parseInt(env.LIDARR_QUALITY_PROFILE_ID || "3", 10);
    const metadataProfileId = parseInt(env.LIDARR_METADATA_PROFILE_ID || "1", 10);
    const rootFolder = (env.LIDARR_ROOT_FOLDER || "/data/music").trim();
    if (!Number.isFinite(qualityProfileId) || qualityProfileId < 1) return null;
    if (!Number.isFinite(metadataProfileId) || metadataProfileId < 1) return null;
    if (!rootFolder) return null;

    return { baseUrl, apiKey, qualityProfileId, metadataProfileId, rootFolder };
}

function yearFromRelease(value: unknown): number | null {
    if (typeof value !== "string" || value.length < 4) return null;
    const year = parseInt(value.slice(0, 4), 10);
    return Number.isFinite(year) && year > 1800 ? year : null;
}

export class LidarrClient {
    constructor(
        private readonly config: LidarrConfig,
        private readonly editionAttempts = 30,
    ) {}

    private headers(): Record<string, string> {
        return {
            "X-Api-Key": this.config.apiKey,
            Accept: "application/json",
            "Content-Type": "application/json",
            "User-Agent": "bloomroom-album-request/1.0",
        };
    }

    private api(path: string): string {
        const p = path.startsWith("/") ? path : `/${path}`;
        return `${this.config.baseUrl}/api/v1${p}`;
    }

    async lookup(term: string, limit = 5): Promise<LidarrLookupHit[]> {
        const q = term.trim();
        if (!q) return [];
        const url = `${this.api("/album/lookup")}?term=${encodeURIComponent(q)}`;
        const res = await fetch(url, { headers: this.headers() });
        if (!res.ok) {
            throw new Error(`album lookup failed (${res.status})`);
        }
        const data = await res.json();
        return mapLidarrLookupHits(data, limit).map((hit) => ({
            ...hit,
            coverUrl: this.publicCoverUrl(hit.coverUrl),
        }));
    }

    async getByForeignAlbumId(foreignAlbumId: string): Promise<LidarrAlbumStatus | null> {
        const url = `${this.api("/album")}?foreignAlbumId=${encodeURIComponent(foreignAlbumId)}`;
        const res = await fetch(url, { headers: this.headers() });
        if (!res.ok) {
            throw new Error(`album query failed (${res.status})`);
        }
        const data = (await res.json()) as unknown;
        const rows = Array.isArray(data) ? data : data && typeof data === "object" ? [data] : [];
        if (rows.length === 0) return null;
        return this.statusFromRow(rows[0] as Record<string, unknown>, foreignAlbumId);
    }

    async getById(id: number): Promise<LidarrAlbumStatus | null> {
        const res = await fetch(this.api(`/album/${id}`), { headers: this.headers() });
        if (res.status === 404) return null;
        if (!res.ok) {
            throw new Error(`album id query failed (${res.status})`);
        }
        const row = (await res.json()) as Record<string, unknown>;
        return this.statusFromRow(row, typeof row.foreignAlbumId === "string" ? row.foreignAlbumId : "");
    }

    /** The same album held under another release group: same artist, title, year and type. */
    async readyTwin(album: LidarrAlbumStatus): Promise<boolean> {
        if (!album.artistId || !album.year) return false;
        const res = await fetch(this.api(`/album?artistId=${album.artistId}`), { headers: this.headers() });
        if (!res.ok) throw new Error(`album query failed (${res.status})`);
        const rows = (await res.json()) as Array<Record<string, unknown>>;
        return rows
            .map((row) => this.statusFromRow(row, ""))
            .some(
                (other) =>
                    other.ready &&
                    other.id !== album.id &&
                    other.year === album.year &&
                    other.albumType === album.albumType &&
                    normalise(other.title) === normalise(album.title),
            );
    }

    async coverUrlFor(foreignAlbumId: string): Promise<string | null> {
        const row = await this.lookupRaw(foreignAlbumId);
        if (!row) return null;
        const mapped = mapLidarrLookupHits([row], 1)[0];
        return this.publicCoverUrl(mapped?.coverUrl || null);
    }

    async lookupRaw(foreignAlbumId: string): Promise<Record<string, unknown> | null> {
        const terms = [`lidarr:${foreignAlbumId}`, foreignAlbumId];
        for (const term of terms) {
            const url = `${this.api("/album/lookup")}?term=${encodeURIComponent(term)}`;
            const res = await fetch(url, { headers: this.headers() });
            if (!res.ok) continue;
            const data = (await res.json()) as unknown;
            if (!Array.isArray(data)) continue;
            const row = data.find(
                (item) =>
                    item &&
                    typeof item === "object" &&
                    (item as { foreignAlbumId?: string }).foreignAlbumId === foreignAlbumId,
            );
            if (row && typeof row === "object") return row as Record<string, unknown>;
        }
        return null;
    }

    async requestAlbum(foreignAlbumId: string): Promise<{
        status: "added" | "already_present" | "already_available";
        album: LidarrAlbumStatus;
    }> {
        const existing = await this.getByForeignAlbumId(foreignAlbumId);
        if (existing?.ready) {
            return { status: "already_available", album: existing };
        }
        if (existing && existing.id > 0) {
            await this.monitorAlbum(existing.id);
            await this.commandSearch([existing.id]);
            return { status: "already_present", album: existing };
        }

        const album = await this.addAlbum(foreignAlbumId);
        await this.monitorAlbum(album.id);
        await this.commandSearch([album.id]);
        return { status: "added", album };
    }

    /** Add a release group without searching; returns the new album. */
    private async addAlbum(foreignAlbumId: string): Promise<LidarrAlbumStatus> {
        const lookup = await this.lookupRaw(foreignAlbumId);
        if (!lookup) {
            throw new Error("album not found");
        }

        const artistRaw =
            lookup.artist && typeof lookup.artist === "object"
                ? { ...(lookup.artist as Record<string, unknown>) }
                : {};
        artistRaw.qualityProfileId = this.config.qualityProfileId;
        artistRaw.metadataProfileId = this.config.metadataProfileId;
        artistRaw.rootFolderPath = this.config.rootFolder;
        artistRaw.monitored = false;
        artistRaw.addOptions = { monitor: "none", searchForMissingAlbums: false };

        const body: Record<string, unknown> = {
            ...lookup,
            monitored: true,
            anyReleaseOk: true,
            artist: artistRaw,
            addOptions: { searchForNewAlbum: false },
        };

        const addRes = await fetch(this.api("/album"), {
            method: "POST",
            headers: this.headers(),
            body: JSON.stringify(body),
        });
        if (!addRes.ok) {
            throw new Error(`album add failed (${addRes.status})`);
        }
        const added = (await addRes.json()) as Record<string, unknown>;
        const album = this.statusFromRow(added, foreignAlbumId);
        if (!album || album.id < 1) {
            throw new Error("album add returned no id");
        }
        return album;
    }

    /**
     * Fetch one release group, pinned to an edition that carries the wanted
     * recording. An album that already has files is left alone: an import could
     * replace them.
     */
    async requestEdition(
        foreignAlbumId: string,
        releaseIds: string[],
    ): Promise<
        | { status: "searching"; album: LidarrAlbumStatus; commandId: number }
        | { status: "already_queued" | "has_files" | "no_edition"; album: LidarrAlbumStatus }
    > {
        const existing = await this.getByForeignAlbumId(foreignAlbumId);
        const album = existing && existing.id > 0 ? existing : await this.addAlbum(foreignAlbumId);
        if ((await this.queueSnapshot()).some((q) => q.albumId === album.id)) {
            return { status: "already_queued", album };
        }

        const row = await this.albumWithEditions(album.id);
        if ((row.statistics?.trackFileCount || 0) > 0) return { status: "has_files", album };

        const releases = row.releases || [];
        const pick = releaseIds.find((id) => releases.some((r) => r.foreignReleaseId === id));
        if (!pick) return { status: "no_edition", album };

        const put = await fetch(this.api(`/album/${album.id}`), {
            method: "PUT",
            headers: this.headers(),
            body: JSON.stringify({
                ...row,
                // Lidarr's refresh deletes releases the metadata profile excludes (singles,
                // remixes) unless they are marked as added by hand; an update drops the mark.
                addOptions: { addType: "manual", searchForNewAlbum: false },
                monitored: true,
                anyReleaseOk: false,
                releases: releases.map((r) => ({ ...r, monitored: r.foreignReleaseId === pick })),
            }),
        });
        if (!put.ok) throw new Error(`album edition change failed (${put.status})`);
        await this.monitorAlbum(album.id);
        return { status: "searching", album, commandId: await this.commandSearch([album.id]) };
    }

    /** A new album has no editions until Lidarr finishes reading its metadata. */
    private async albumWithEditions(albumId: number) {
        for (let attempt = 0; ; attempt++) {
            const res = await fetch(this.api(`/album/${albumId}`), { headers: this.headers() });
            if (!res.ok) throw new Error(`album id query failed (${res.status})`);
            const row = (await res.json()) as {
                statistics?: { trackFileCount?: number };
                releases?: Array<{ foreignReleaseId?: string; monitored?: boolean }>;
                [key: string]: unknown;
            };
            if (row.releases?.length) return row;
            if (attempt >= this.editionAttempts) throw new Error("album editions not loaded yet");
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
    }

    /** True while Lidarr is still running the search command. */
    async searchRunning(commandId: number): Promise<boolean> {
        const res = await fetch(this.api(`/command/${commandId}`), { headers: this.headers() });
        if (res.status === 404) return false;
        if (!res.ok) throw new Error(`search status failed (${res.status})`);
        const row = (await res.json()) as { status?: string };
        return row.status === "queued" || row.status === "started";
    }

    async queueSnapshot(): Promise<LidarrQueueSnapshot[]> {
        const url = `${this.api("/queue")}?page=1&pageSize=100&includeAlbum=true`;
        const res = await fetch(url, { headers: this.headers() });
        if (!res.ok) {
            throw new Error(`album queue failed (${res.status})`);
        }
        const data = (await res.json()) as { records?: unknown };
        const records = Array.isArray(data?.records) ? data.records : Array.isArray(data) ? data : [];
        return records
            .filter((row) => row && typeof row === "object")
            .map((row) => {
                const rec = row as Record<string, unknown>;
                const album =
                    rec.album && typeof rec.album === "object"
                        ? (rec.album as Record<string, unknown>)
                        : null;
                const albumId =
                    typeof rec.albumId === "number"
                        ? rec.albumId
                        : album && typeof album.id === "number"
                          ? album.id
                          : null;
                const foreignAlbumId =
                    album && typeof album.foreignAlbumId === "string" ? album.foreignAlbumId : null;
                return {
                    albumId,
                    foreignAlbumId,
                    eta: queueEtaLabel(rec),
                };
            });
    }

    private publicCoverUrl(url: string | null): string | null {
        if (!url) return null;
        try {
            const parsed = new URL(url);
            const base = new URL(this.config.baseUrl);
            if (parsed.hostname === base.hostname) return null;
            if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
            return url;
        } catch {
            return null;
        }
    }

    private statusFromRow(row: Record<string, unknown>, fallbackForeignId: string): LidarrAlbumStatus {
        const artistObj =
            row.artist && typeof row.artist === "object" ? (row.artist as Record<string, unknown>) : null;
        const statistics = row.statistics as { trackFileCount?: number; trackCount?: number } | undefined;
        return {
            id: Number(row.id) || 0,
            foreignAlbumId:
                typeof row.foreignAlbumId === "string" && row.foreignAlbumId
                    ? row.foreignAlbumId
                    : fallbackForeignId,
            title: typeof row.title === "string" ? row.title : "Unknown",
            artist:
                (artistObj && typeof artistObj.artistName === "string" && artistObj.artistName) || null,
            year: yearFromRelease(row.releaseDate),
            ready: albumHasAllTracks(row.statistics),
            monitored: row.monitored !== false,
            artistMonitored: artistObj?.monitored !== false,
            artistId: Number(row.artistId) || 0,
            albumType: typeof row.albumType === "string" ? row.albumType : "",
            trackFiles: Number(statistics?.trackFileCount) || 0,
            tracks: Number(statistics?.trackCount) || 0,
        };
    }

    private async monitorAlbum(albumId: number): Promise<void> {
        const res = await fetch(this.api("/album/monitor"), {
            method: "PUT",
            headers: this.headers(),
            body: JSON.stringify({ albumIds: [albumId], monitored: true }),
        });
        if (!res.ok) {
            throw new Error(`album monitor failed (${res.status})`);
        }
    }

    private async commandSearch(albumIds: number[]): Promise<number> {
        const res = await fetch(this.api("/command"), {
            method: "POST",
            headers: this.headers(),
            body: JSON.stringify({ name: "AlbumSearch", albumIds }),
        });
        if (!res.ok) {
            throw new Error(`album search failed (${res.status})`);
        }
        return Number(((await res.json()) as { id?: number }).id) || 0;
    }
}
