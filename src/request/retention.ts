/**
 * How long records about a person are kept, and deletion on request. The server
 * is the only writer of these files, so the `forget` command leaves a note in a
 * folder and the server does the work.
 */
import fs from "fs";
import path from "path";
import { forgetJobContributor } from "../audio/audioJobs";
import { forgetTapeContributor } from "../audio/listenLedger";
import WatchTogetherManager from "../watchTogether/sessionManager";
import { AlbumRequestStore, defaultAlbumRequestStorePath } from "./albumRequestStore";
import { deleteWebhookMessage, readDiscordNotifyConfig } from "./discordNotify";
import { MovieRequestStore, defaultRequestStorePath } from "./requestStore";

const DAY_MS = 24 * 60 * 60 * 1000;
export const FULFILLED_REQUEST_DAYS = 30;
export const OPEN_REQUEST_DAYS = 180;
export const ENDED_WATCH_DAYS = 7;
const PASS_MS = 60_000;

export const DISCORD_ID = /^\d{17,20}$/;

export function forgetDir(env: NodeJS.ProcessEnv = process.env): string {
    return path.join(path.dirname(env.PROXY_STORE_PATH || "./data/proxies.json"), "forget");
}

type RequestRow = {
    id: string;
    discordUserId: string;
    status: string;
    createdAt: string;
    availableAt: string | null;
    notifiedAt: string | null;
    messageIds?: string[];
};

type RequestRows = { all(): RequestRow[]; remove(id: string): void };

export function requestExpired(row: RequestRow, nowMs: number): boolean {
    const fulfilled = row.status === "queued" ? null : row.availableAt || row.notifiedAt;
    const since = Date.parse(fulfilled || row.createdAt);
    const days = fulfilled ? FULFILLED_REQUEST_DAYS : OPEN_REQUEST_DAYS;
    return Number.isFinite(since) && nowMs - since > days * DAY_MS;
}

export type RetentionDeps = {
    stores: RequestRows[];
    /** Null when no webhook is configured: messages then have to be removed by hand. */
    deleteMessage: ((messageId: string) => Promise<void>) | null;
    /** Take a person's name and picture off tapes. */
    forgetTapes?: (discordUserId: string) => Promise<void>;
    forgetDir: string;
    nowMs?: number;
};

export async function runRetention(deps: RetentionDeps): Promise<void> {
    const nowMs = deps.nowMs ?? Date.now();
    const asked = fs.existsSync(deps.forgetDir)
        ? fs.readdirSync(deps.forgetDir).filter((name) => DISCORD_ID.test(name))
        : [];
    const forget = new Set(asked);
    const unfinished = new Set<string>();

    let requests = 0;
    for (const store of deps.stores) {
        for (const row of store.all()) {
            if (!forget.has(row.discordUserId) && !requestExpired(row, nowMs)) continue;
            try {
                for (const id of row.messageIds ?? []) await deps.deleteMessage?.(id);
            } catch (err) {
                // Keep the record: it is the only note of which message to remove.
                console.error("Retention:", err instanceof Error ? err.message : err);
                unfinished.add(row.discordUserId);
                continue;
            }
            store.remove(row.id);
            requests += 1;
        }
    }

    const watch = WatchTogetherManager.purge(
        (session) =>
            forget.has(session.createdByDiscordId ?? "") ||
            nowMs - WatchTogetherManager.endedAtMs(session) > ENDED_WATCH_DAYS * DAY_MS,
        nowMs,
    );

    for (const id of asked) {
        try {
            await deps.forgetTapes?.(id);
        } catch (err) {
            console.error("Retention:", err instanceof Error ? err.message : err);
            unfinished.add(id);
        }
    }

    for (const id of asked) {
        if (!unfinished.has(id)) fs.rmSync(path.join(deps.forgetDir, id), { force: true });
    }
    if (requests || watch) {
        console.log(`Retention removed ${requests} request record(s) and ${watch} Watch Together record(s)`);
    }
}

export function startRetention(): { stop: () => void } {
    const webhook = readDiscordNotifyConfig()?.webhookUrl;
    const deps: RetentionDeps = {
        stores: [
            new MovieRequestStore(defaultRequestStorePath()),
            new AlbumRequestStore(defaultAlbumRequestStorePath()),
        ],
        deleteMessage: webhook ? (id) => deleteWebhookMessage(webhook, id) : null,
        forgetTapes: async (id) => {
            // Jobs first: a finishing job writes its names into the tape history.
            await forgetJobContributor(id);
            await forgetTapeContributor(id);
        },
        forgetDir: forgetDir(),
    };
    let running = false;
    const pass = async () => {
        if (running) return;
        running = true;
        try {
            await runRetention(deps);
        } catch (err) {
            console.error("Retention pass failed:", err instanceof Error ? err.message : err);
        } finally {
            running = false;
        }
    };
    const timer = setInterval(() => void pass(), PASS_MS);
    timer.unref?.();
    setTimeout(() => void pass(), 10_000).unref?.();
    return { stop: () => clearInterval(timer) };
}
