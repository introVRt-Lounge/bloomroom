/**
 * Extract Discord snowflake from Cloudflare Access.
 * Prefer JWT custom OIDC claim `id`. If Access trimmed custom claims for cookie size,
 * load the full identity document from /cdn-cgi/access/get-identity.
 * Signature is not re-verified here — Access already gated the request.
 */

import { createHash } from "crypto";
import fetch from "node-fetch";
import { discordPicture, type Person } from "../audio/tapeContributors";
import { requestHostname, SITE_PROFILES } from "../webserver/siteProfile";

export interface AccessIdentity {
    discordUserId: string;
    email?: string;
    preferredUsername?: string;
    /** Discord display name, and profile picture address, when the IdP passes them on. */
    displayName?: string;
    picture?: string;
}

export interface AccessRequestLike {
    header(name: string): string | undefined;
}

type IdentityFetcher = (token: string, req?: AccessRequestLike) => Promise<Record<string, unknown> | null>;

const SNOWFLAKE = /^\d{17,20}$/;
const DEFAULT_IDENTITY_URLS = [
    "https://vrchat.introvrtlounge.com/cdn-cgi/access/get-identity",
    // Zero Trust team domain (renamed from introvrtlounge → hg-access).
    "https://hg-access.cloudflareaccess.com/cdn-cgi/access/get-identity",
];

let identityFetcher: IdentityFetcher | null = null;
const identityCache = new Map<string, { expiresAt: number; identity: AccessIdentity | null }>();

function b64urlJson(segment: string): Record<string, unknown> | null {
    try {
        const padded = segment.replace(/-/g, "+").replace(/_/g, "/");
        const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
        const json = Buffer.from(padded + pad, "base64").toString("utf8");
        const parsed = JSON.parse(json);
        return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

function asSnowflake(value: unknown): string | null {
    if (typeof value === "number" && Number.isFinite(value)) {
        const s = String(Math.trunc(value));
        return SNOWFLAKE.test(s) ? s : null;
    }
    if (typeof value === "string") {
        const s = value.trim();
        return SNOWFLAKE.test(s) ? s : null;
    }
    return null;
}

function claimBag(value: unknown): Record<string, unknown> | null {
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function pickDiscordId(payload: Record<string, unknown>): string | null {
    const bags = [claimBag(payload.oidc_fields), claimBag(payload.custom), payload];
    for (const bag of bags) {
        if (!bag) continue;
        const found =
            asSnowflake(bag.id) ||
            asSnowflake(bag.discord_id) ||
            asSnowflake(bag.discordId);
        if (found) return found;
    }

    // Some IdP setups put Discord id in sub when using Discord OIDC.
    return asSnowflake(payload.sub);
}

function identityFromPayload(payload: Record<string, unknown>): AccessIdentity | null {
    const discordUserId = pickDiscordId(payload);
    if (!discordUserId) return null;

    const custom = claimBag(payload.custom);
    const oidc = claimBag(payload.oidc_fields);
    const email = typeof payload.email === "string" ? payload.email : undefined;
    const preferredUsername =
        typeof payload.preferred_username === "string"
            ? payload.preferred_username
            : typeof custom?.preferred_username === "string"
              ? String(custom.preferred_username)
              : typeof oidc?.preferred_username === "string"
                ? String(oidc.preferred_username)
                : typeof oidc?.username === "string"
                  ? String(oidc.username)
                  : undefined;

    const text = (...values: unknown[]) =>
        values.find((value): value is string => typeof value === "string" && value.trim() !== "");
    // Discord's `global_name`, else the standard `name` claim our sign-in step sends.
    const displayName = text(
        oidc?.global_name, custom?.global_name, payload.global_name, oidc?.name, custom?.name, payload.name,
    );
    const picture = text(oidc?.picture, custom?.picture, payload.picture);

    return {
        discordUserId,
        email,
        preferredUsername,
        ...(displayName ? { displayName } : {}),
        ...(picture ? { picture } : {}),
    };
}

export function decodeAccessJwtPayload(token: string): Record<string, unknown> | null {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    return b64urlJson(parts[1]);
}

function tokenExpired(payload: Record<string, unknown>): boolean {
    const exp = payload.exp;
    return typeof exp === "number" && exp * 1000 < Date.now();
}

export function identityFromAccessJwt(token: string | undefined | null): AccessIdentity | null {
    if (!token || !token.trim()) return null;
    const payload = decodeAccessJwtPayload(token.trim());
    if (!payload) return null;
    if (tokenExpired(payload)) return null;
    return identityFromPayload(payload);
}

export function identityFromAccessIdentity(doc: unknown): AccessIdentity | null {
    const payload = claimBag(doc);
    if (!payload) return null;
    const discordUserId =
        pickDiscordId({
            oidc_fields: payload.oidc_fields,
            custom: payload.custom,
        }) || null;
    if (!discordUserId) return null;
    const fromBags = identityFromPayload({
        email: payload.email,
        oidc_fields: payload.oidc_fields,
        custom: payload.custom,
        name: payload.name,
        picture: payload.picture,
        id: discordUserId,
    });
    return fromBags;
}

function cookieValue(cookieHeader: string | undefined, name: string): string | undefined {
    if (!cookieHeader) return undefined;
    for (const part of cookieHeader.split(";")) {
        const idx = part.indexOf("=");
        if (idx < 0) continue;
        const key = part.slice(0, idx).trim();
        if (key !== name) continue;
        const raw = part.slice(idx + 1).trim();
        if (!raw) return undefined;
        try {
            return decodeURIComponent(raw);
        } catch {
            return raw;
        }
    }
    return undefined;
}

export function accessTokenFromRequest(req: AccessRequestLike): string | undefined {
    const header =
        req.header("cf-access-jwt-assertion") ||
        req.header("Cf-Access-Jwt-Assertion") ||
        undefined;
    if (header && header.trim()) return header.trim();
    const cookie = cookieValue(req.header("cookie") || req.header("Cookie"), "CF_Authorization");
    return cookie && cookie.trim() ? cookie.trim() : undefined;
}

export function identityFromRequestHeaders(headers: {
    get(name: string): string | undefined;
}): AccessIdentity | null {
    const jwt =
        headers.get("cf-access-jwt-assertion") ||
        headers.get("Cf-Access-Jwt-Assertion") ||
        undefined;
    return identityFromAccessJwt(jwt);
}

/** Our own site hosts: the only ones a token is ever sent to, whatever Host header arrives. */
const SITE_HOSTS = new Set(
    SITE_PROFILES.flatMap((site) => site.hosts).filter((host) => host !== "localhost" && host !== "127.0.0.1"),
);

/**
 * Where to ask about a token. Each hostname is its own Access application, so
 * the one the request came in on goes first; the rest are fallbacks.
 */
export function identityUrls(req?: AccessRequestLike): string[] {
    const host = req ? requestHostname({ get: (name: string) => req.header(name) }) : "";
    const override = (process.env.CF_ACCESS_IDENTITY_URL || "").trim();
    const urls = [
        override,
        SITE_HOSTS.has(host) ? `https://${host}/cdn-cgi/access/get-identity` : "",
        ...DEFAULT_IDENTITY_URLS,
    ];
    return [...new Set(urls.filter(Boolean))];
}

async function defaultFetchIdentity(token: string, req?: AccessRequestLike): Promise<Record<string, unknown> | null> {
    const refusals: string[] = [];
    for (const url of identityUrls(req)) {
        const { host } = new URL(url);
        try {
            const response = await fetch(url, {
                timeout: 5000,
                headers: {
                    cookie: `CF_Authorization=${token}`,
                    accept: "application/json",
                },
            });
            if (!response.ok) {
                refusals.push(`${host} answered ${response.status}`);
                continue;
            }
            const parsed = await response.json();
            if (parsed && typeof parsed === "object") {
                return parsed as Record<string, unknown>;
            }
            refusals.push(`${host} sent no document`);
        } catch (err) {
            refusals.push(`${host} failed (${err instanceof Error ? err.name : "unknown"})`);
        }
    }
    // Never the token or anything from it.
    console.warn(`Access identity lookup failed: ${refusals.join("; ")}`);
    return null;
}

function cacheKey(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

export function configureAccessIdentity(opts: { fetchIdentity?: IdentityFetcher | null }): void {
    identityFetcher = opts.fetchIdentity || null;
    identityCache.clear();
}

export function resetAccessIdentityForTests(): void {
    identityFetcher = null;
    identityCache.clear();
}

/**
 * The identity document Cloudflare holds for this token. Unlike the token's own
 * payload, whose signature is not checked here, Cloudflare only answers for a
 * token it issued, so this is what a permission may rest on.
 */
export async function accessIdentityDocument(req: AccessRequestLike): Promise<Record<string, unknown> | null> {
    const token = accessTokenFromRequest(req);
    if (!token) return null;
    try {
        return await (identityFetcher || defaultFetchIdentity)(token, req);
    } catch {
        return null;
    }
}

async function identityFromAccessEndpoint(token: string, req: AccessRequestLike): Promise<AccessIdentity | null> {
    const now = Date.now();
    for (const [cachedKey, row] of identityCache) {
        if (row.expiresAt <= now) identityCache.delete(cachedKey);
    }
    const key = cacheKey(token);
    const cached = identityCache.get(key);
    if (cached && cached.expiresAt > now) return cached.identity;

    const fetcher = identityFetcher || defaultFetchIdentity;
    let identity: AccessIdentity | null = null;
    try {
        const doc = await fetcher(token, req);
        identity = identityFromAccessIdentity(doc);
    } catch {
        identity = null;
    }
    if (identity) {
        identityCache.set(key, { expiresAt: now + 60_000, identity });
    }
    return identity;
}

export async function identityFromRequest(req: AccessRequestLike): Promise<AccessIdentity | null> {
    const token = accessTokenFromRequest(req);
    if (!token) return null;

    const fromJwt = identityFromAccessJwt(token);
    if (fromJwt) return fromJwt;

    const payload = decodeAccessJwtPayload(token);
    if (!payload || tokenExpired(payload)) return null;

    return identityFromAccessEndpoint(token, req);
}

/**
 * Who to credit for something this person made. Null when unknown. The name is
 * never an email address, and the picture is only ever one Discord serves.
 */
export async function contributorFromRequest(req: AccessRequestLike): Promise<Person | null> {
    const token = accessTokenFromRequest(req);
    if (!token) return null;
    let identity = await identityFromRequest(req);
    // Access trims custom claims from a large token; the identity document has them.
    if (identity && !(identity.displayName && identity.picture)) {
        const full = await identityFromAccessEndpoint(token, req);
        if (full) identity = { ...full, ...identity };
    }
    if (!identity) return null;
    const name = [identity.displayName, identity.preferredUsername]
        .map((value) => (value || "").trim().replace(/\s+/g, " "))
        .find((value) => value && !/\S@\S+\.\S/.test(value));
    if (!name) return null;
    const picture = discordPicture(identity.picture);
    return { name: name.slice(0, 40), discordUserId: identity.discordUserId, ...(picture ? { picture } : {}) };
}
