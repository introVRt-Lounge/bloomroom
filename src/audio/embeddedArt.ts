/**
 * Art carried inside an audio file (#370). Jellyfin does not give every such
 * file an image, so a track can have art that no image request returns.
 */

import { execFile } from "child_process";
import { rewriteUrlHostToIp } from "../util/ffmpegUrl";
import { ffmpegBinary } from "./albumBake";

const TIMEOUT_MS = 20_000;
/** Art, and the lack of it, is remembered so a list does not re-read its files. */
const CACHE_LIMIT = 300;
const cache = new Map<string, Promise<Buffer | null>>();
/** "No picture" is only believed this long: covers get added to files later. */
export const NO_ART_TTL_MS = 10 * 60_000;

/** The file's picture as a JPEG no larger than `max` a side, or null. */
export async function extractEmbeddedArt(input: string, max: number): Promise<Buffer | null> {
    const source = await rewriteUrlHostToIp(input);
    const scale = `scale=w='min(${max},iw)':h='min(${max},ih)':force_original_aspect_ratio=decrease`;
    const args = ["-v", "error", "-i", source, "-an", "-map", "0:v:0", "-frames:v", "1",
        "-vf", scale, "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1"];
    return new Promise((done) => {
        execFile(ffmpegBinary(), args, { encoding: "buffer", timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
            (error, stdout) => done(!error && stdout.length ? stdout : null));
    });
}

export function cachedEmbeddedArt(key: string, read: () => Promise<Buffer | null>): Promise<Buffer | null> {
    const hit = cache.get(key);
    if (hit) return hit;
    const found = read().catch(() => {
        cache.delete(key);
        return null;
    });
    cache.set(key, found);
    void found.then((picture) => {
        if (!picture) setTimeout(() => cache.get(key) === found && cache.delete(key), NO_ART_TTL_MS).unref();
    });
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
    return found;
}
