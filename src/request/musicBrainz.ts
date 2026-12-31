import fetch from "node-fetch";
import type { MbRecording } from "./trackVersions";

// Generic on purpose: nothing about this station or its operator leaves it.
const USER_AGENT = "track-version-lookup/1.0";
const CACHE_MS = 60 * 60_000;
const ATTEMPTS = 4;

const cache = new Map<string, { at: number; rows: MbRecording[] }>();
let lastRequestAt = 0;
let queue: Promise<unknown> = Promise.resolve();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** MusicBrainz allows one request a second and answers 503 when busy. */
async function get(url: string): Promise<{ count?: number; recordings?: MbRecording[] }> {
    for (let attempt = 1; ; attempt++) {
        await sleep(Math.max(0, lastRequestAt + 1100 - Date.now()));
        lastRequestAt = Date.now();
        const res = await fetch(url, {
            headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        });
        if (res.ok) return (await res.json()) as { count?: number; recordings?: MbRecording[] };
        if (res.status !== 503 || attempt >= ATTEMPTS) {
            throw new Error(`release catalogue failed (${res.status})`);
        }
        await sleep(attempt * 1500);
    }
}

/**
 * One lookup through the same queue as searches, so the whole station stays
 * within the limit. Null when MusicBrainz has no such thing.
 */
export async function getMusicBrainz(url: string): Promise<unknown> {
    const run = queue.then(() =>
        get(url).catch((err: Error) => {
            if (/\((400|404)\)$/.test(err.message)) return null;
            throw err;
        }),
    );
    queue = run.catch(() => undefined);
    return run;
}

export async function searchRecordings(query: string): Promise<MbRecording[]> {
    const hit = cache.get(query);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.rows;

    const run = queue.then(async () => {
        const rows: MbRecording[] = [];
        for (let offset = 0; offset < 200; offset += 100) {
            const page = await get(
                `https://musicbrainz.org/ws/2/recording?fmt=json&limit=100&offset=${offset}` +
                    `&query=${encodeURIComponent(query)}`,
            );
            rows.push(...(page.recordings || []));
            if (offset + 100 >= (page.count || 0)) break;
        }
        return rows;
    });
    queue = run.catch(() => undefined);
    const rows = await run;
    cache.set(query, { at: Date.now(), rows });
    if (cache.size > 200) cache.delete(cache.keys().next().value as string);
    return rows;
}
