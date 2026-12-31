/**
 * Who may try to sign in, and how often.
 *
 * Discord's proxy can sign each request it forwards (proxy authentication, in
 * multiplayer-experience). A signed request is limited per Discord user in a
 * lane of its own, so a stranger cannot crowd members out. Unsigned requests,
 * which is everything until that setting is on, share a smaller lane.
 */
import { createPublicKey, verify, type KeyObject } from "crypto";
import { isIPv6 } from "net";

const WINDOW_MS = 60_000;
const FAILURES_PER_CALLER = 20;
const AT_ONCE = 8;
/** Unsigned attempts from everyone together, so our address is not one Discord blocks. */
const UNSIGNED_PER_WINDOW = 60;
/** What Cloudflare sends for any Worker's request: shared, so useless as a caller's name. */
const SHARED_WORKER_ADDRESS = "2a06:98c0:3600::103";

/** The signed-in Discord user, when the proxy's signature checks out. */
export type ProxyVerifier = (header: (name: string) => string | undefined) => string | null;

export function proxyVerifier(publicKeyHex: string, appId: string, now: () => number = Date.now): ProxyVerifier {
    let key: KeyObject | null = null;
    if (/^[0-9a-f]{64}$/i.test(publicKeyHex)) {
        const der = Buffer.from(`302a300506032b6570032100${publicKeyHex}`, "hex");
        key = createPublicKey({ key: der, format: "der", type: "spki" });
    }
    return (header) => {
        const signature = header("x-signature-ed25519");
        const timestamp = header("x-signature-timestamp");
        const encoded = header("x-discord-proxy-payload");
        if (!key || !signature || !timestamp || !encoded) return null;
        try {
            const payload = Buffer.from(encoded, "base64");
            if (!verify(null, payload, key, Buffer.from(signature, "base64"))) return null;
            const data = JSON.parse(payload.toString("utf8"));
            if (String(data.created_at) !== timestamp) return null;
            if (data.expires_at < now() / 1000 || data.application_id !== appId) return null;
            return typeof data.user_id === "string" ? data.user_id : null;
        } catch {
            return null;
        }
    };
}

/** One IPv6 host usually holds a whole /64, so that is the unit counted. */
export function callerKey(address: string): string | null {
    if (address === SHARED_WORKER_ADDRESS) return null;
    if (!isIPv6(address) || address.includes(".")) return address;
    const [head, tail = ""] = address.split("::");
    const front = head ? head.split(":") : [];
    const back = tail ? tail.split(":") : [];
    const groups = [...front, ...Array(Math.max(0, 8 - front.length - back.length)).fill("0"), ...back];
    return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

export function createSignInLimits(now: () => number) {
    const failures = new Map<string, { startedAt: number; count: number }>();
    const running = { signed: 0, unsigned: 0 };
    let unsigned = { startedAt: 0, count: 0 };

    /** Null when there is no room; otherwise report the outcome, then release. */
    return (user: string | null, address: string) => {
        const at = now();
        for (const [key, entry] of failures) {
            if (at - entry.startedAt > WINDOW_MS) failures.delete(key);
        }
        const lane = user ? "signed" : "unsigned";
        const key = user ? `user:${user}` : callerKey(address);
        if (running[lane] >= AT_ONCE) return null;
        if (key && (failures.get(key)?.count ?? 0) >= FAILURES_PER_CALLER) return null;
        if (!user) {
            if (at - unsigned.startedAt > WINDOW_MS) unsigned = { startedAt: at, count: 0 };
            if (unsigned.count >= UNSIGNED_PER_WINDOW) return null;
            unsigned.count += 1;
        }
        running[lane] += 1;
        return {
            failed() {
                if (!key) return;
                const entry = failures.get(key) ?? { startedAt: at, count: 0 };
                entry.count += 1;
                failures.set(key, entry);
            },
            release() {
                running[lane] -= 1;
            },
        };
    };
}
