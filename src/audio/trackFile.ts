/**
 * Whether the file behind a track has gone (#434). Jellyfin goes on listing
 * such a track until its next scan, so the listing cannot say; asking for one
 * byte of the file can, and answers 404.
 */

export const FILE_MISSING = "its file is missing";

/** False when the server cannot be asked: that is a passing fault, not a missing file. */
export async function fileMissing(url: string, timeoutMs = 5000): Promise<boolean> {
    try {
        const res = await fetch(url, { headers: { Range: "bytes=0-0" }, signal: AbortSignal.timeout(timeoutMs) });
        await res.body?.cancel();
        return res.status === 404;
    } catch {
        return false;
    }
}
