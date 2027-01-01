import fs from "fs";
import path from "path";

export type MovieRequestStatus = "queued" | "available" | "notified" | "dropped";

export interface MovieRequestRecord {
    id: string;
    tmdbId: number;
    title: string;
    year: number | null;
    discordUserId: string;
    radarrId: number | null;
    status: MovieRequestStatus;
    createdAt: string;
    availableAt: string | null;
    /** When Discord ready ping was sent; toast can still fire while status is available. */
    discordReadyPostedAt: string | null;
    notifiedAt: string | null;
    /** Channel messages that mention the requester. */
    messageIds?: string[];
}

export interface MovieRequestPublicRow {
    id: string;
    title: string;
    year: number | null;
    status: MovieRequestStatus;
}

interface StoreFile {
    version: 1;
    requests: MovieRequestRecord[];
}

function emptyStore(): StoreFile {
    return { version: 1, requests: [] };
}

export class MovieRequestStore {
    constructor(private readonly filePath: string) {}

    private read(): StoreFile {
        try {
            if (!fs.existsSync(this.filePath)) return emptyStore();
            const raw = fs.readFileSync(this.filePath, "utf8");
            const parsed = JSON.parse(raw) as StoreFile;
            if (!parsed || !Array.isArray(parsed.requests)) return emptyStore();
            return { version: 1, requests: parsed.requests };
        } catch {
            return emptyStore();
        }
    }

    private write(store: StoreFile): void {
        const dir = path.dirname(this.filePath);
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${this.filePath}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
        fs.renameSync(tmp, this.filePath);
    }

    listPending(): MovieRequestRecord[] {
        return this.read().requests.filter((r) => r.status === "queued" || r.status === "available");
    }

    listOpenPublic(): MovieRequestPublicRow[] {
        return this.listPending().map((r) => ({
            id: r.id,
            title: r.title,
            year: r.year,
            status: r.status,
        }));
    }

    findOpen(tmdbId: number, discordUserId: string): MovieRequestRecord | undefined {
        return this.read().requests.find(
            (r) =>
                r.tmdbId === tmdbId &&
                r.discordUserId === discordUserId &&
                (r.status === "queued" || r.status === "available"),
        );
    }

    all(): MovieRequestRecord[] {
        return this.read().requests;
    }

    remove(id: string): void {
        const store = this.read();
        store.requests = store.requests.filter((r) => r.id !== id);
        this.write(store);
    }

    getById(id: string): MovieRequestRecord | undefined {
        return this.read().requests.find((r) => r.id === id);
    }

    add(input: {
        tmdbId: number;
        title: string;
        year: number | null;
        discordUserId: string;
        radarrId: number | null;
        status?: MovieRequestStatus;
    }): MovieRequestRecord {
        const store = this.read();
        const now = new Date().toISOString();
        const record: MovieRequestRecord = {
            id: `mr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
            tmdbId: input.tmdbId,
            title: input.title,
            year: input.year,
            discordUserId: input.discordUserId,
            radarrId: input.radarrId,
            status: input.status || "queued",
            createdAt: now,
            availableAt: input.status === "available" || input.status === "notified" ? now : null,
            discordReadyPostedAt: null,
            notifiedAt: input.status === "notified" ? now : null,
        };
        store.requests.push(record);
        // Cap growth
        if (store.requests.length > 500) {
            store.requests = store.requests.slice(-500);
        }
        this.write(store);
        return record;
    }

    addMessage(id: string, messageId: string | null | void): void {
        if (!messageId) return;
        const store = this.read();
        const row = store.requests.find((r) => r.id === id);
        if (!row) return;
        row.messageIds = [...(row.messageIds ?? []), messageId];
        this.write(store);
    }

    /** No longer wanted downstream: off the list, and the same thing can be asked for again. */
    markDropped(id: string): void {
        const store = this.read();
        const row = store.requests.find((r) => r.id === id);
        if (!row) return;
        row.status = "dropped";
        this.write(store);
    }

    markAvailable(id: string): MovieRequestRecord | null {
        const store = this.read();
        const row = store.requests.find((r) => r.id === id);
        if (!row) return null;
        if (row.status === "notified") return row;
        row.status = "available";
        row.availableAt = row.availableAt || new Date().toISOString();
        if (row.discordReadyPostedAt === undefined) row.discordReadyPostedAt = null;
        this.write(store);
        return row;
    }

    markDiscordReadyPosted(id: string): MovieRequestRecord | null {
        const store = this.read();
        const row = store.requests.find((r) => r.id === id);
        if (!row) return null;
        row.discordReadyPostedAt = row.discordReadyPostedAt || new Date().toISOString();
        this.write(store);
        return row;
    }

    markNotified(id: string): MovieRequestRecord | null {
        const store = this.read();
        const row = store.requests.find((r) => r.id === id);
        if (!row) return null;
        row.status = "notified";
        row.availableAt = row.availableAt || new Date().toISOString();
        if (row.discordReadyPostedAt === undefined) row.discordReadyPostedAt = null;
        row.notifiedAt = new Date().toISOString();
        this.write(store);
        return row;
    }
}

export function defaultRequestStorePath(env: NodeJS.ProcessEnv = process.env): string {
    return (env.MOVIE_REQUEST_STORE_PATH || "").trim() ||
        path.join(path.dirname(env.PROXY_STORE_PATH || "./data/proxies.json"), "movie-requests.json");
}
