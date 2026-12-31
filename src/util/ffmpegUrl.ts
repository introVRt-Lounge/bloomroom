import { lookup } from "dns/promises";
import { isIP } from "net";

/**
 * johnvansickle ffmpeg-static cannot resolve Docker Compose DNS names
 * ("Failed to resolve hostname jellyfin: System error"), so every URL handed to
 * it goes through here. Plain http only: an address would break TLS.
 */
export async function rewriteUrlHostToIp(inputUrl: string): Promise<string> {
    // A file path, or https: handed through as it came.
    if (!/^http:\/\//i.test(inputUrl)) return inputUrl;
    const u = new URL(inputUrl);
    if (!u.hostname || isIP(u.hostname.replace(/^\[|\]$/g, ""))) {
        return inputUrl;
    }
    const { address, family } = await lookup(u.hostname);
    u.hostname = family === 6 ? `[${address}]` : address;
    return u.toString();
}
