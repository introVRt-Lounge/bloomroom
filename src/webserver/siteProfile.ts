/**
 * Hostname → site profile (brand, feature flags, Discord gate guild).
 * Lounge keeps full VRChat + Listen; friendplay is Play Together only.
 */

import { BRAND } from "../brand";

export type SiteId = "lounge" | "friendplay";

export interface SiteFeatures {
    /** Mint VRChat paste / Stream links. */
    vrchatMint: boolean;
    /** Listen libraries, album bake, YouTube Listen. */
    listen: boolean;
    /** Browser sync rooms (/w/...). */
    playTogether: boolean;
    /** Discord Widgetbot / channel embed on home. */
    discordEmbed: boolean;
    /** Movie / album request CTAs. */
    mediaRequests: boolean;
}

export interface SiteProfile {
    id: SiteId;
    /** Match Host / X-Forwarded-Host (lowercase, no port). */
    hosts: string[];
    /** Community hosting this site, shown beside the logo. Empty for none. */
    communityName: string;
    productName: string;
    tagline: string;
    /** What to do on the home page. */
    intro: string;
    /** UI label for browser sync rooms. */
    playTogetherLabel: string;
    theme: "bloomroom" | "lounge" | "default";
    /** Public absolute origin for OG tags (no trailing slash). */
    publicOrigin: string;
    /** Discord guild used for Access / role claims on this host (informational in /config). */
    discordGuildId: string;
    /** Discord role ids in that guild whose holders may delete tapes. Empty: nobody. */
    tapeAdminRoleIds: string[];
    features: SiteFeatures;
}

const LOUNGE_GUILD = "1103814778616557638";
const FRIEND_GUILD = "1287753541661757550";

export const SITE_PROFILES: SiteProfile[] = [
    {
        id: "lounge",
        hosts: [
            "vrchat.introvrtlounge.com",
            "bloomroom.introvrtlounge.com",
            "vrchat-dev.introvrtlounge.com",
            "localhost",
            "127.0.0.1",
        ],
        communityName: "IntroVRt Lounge",
        productName: BRAND.name,
        tagline: BRAND.tagline,
        intro: "Pick a library, make a link, paste it into VRChat.",
        playTogetherLabel: "Watch Together",
        theme: "bloomroom",
        publicOrigin: "https://vrchat.introvrtlounge.com",
        discordGuildId: LOUNGE_GUILD,
        // The guild's Admin role.
        tapeAdminRoleIds: ["1157060872150200461"],
        features: {
            vrchatMint: true,
            listen: true,
            playTogether: true,
            discordEmbed: true,
            mediaRequests: true,
        },
    },
    {
        id: "friendplay",
        hosts: ["friendplay.heavygee.dev", "bloomroom.heavygee.dev"],
        communityName: "",
        productName: BRAND.name,
        tagline: BRAND.tagline,
        intro: "Pick a title and start a synced browser room.",
        playTogetherLabel: "Watch Together",
        theme: "bloomroom",
        publicOrigin: "https://friendplay.heavygee.dev",
        discordGuildId: FRIEND_GUILD,
        tapeAdminRoleIds: [],
        features: {
            vrchatMint: false,
            listen: false,
            playTogether: true,
            discordEmbed: false,
            mediaRequests: false,
        },
    },
];

/** Hosts whose link previews point back at themselves instead of the profile's origin. */
const OWN_ORIGIN_HOSTS = ["bloomroom.introvrtlounge.com", "bloomroom.heavygee.dev"];

function stripPort(host: string): string {
    const h = host.trim().toLowerCase();
    if (h.startsWith("[")) {
        const end = h.indexOf("]");
        return end >= 0 ? h.slice(0, end + 1) : h;
    }
    const idx = h.indexOf(":");
    return idx >= 0 ? h.slice(0, idx) : h;
}

/** Prefer X-Forwarded-Host (first hop) then Host. */
export function requestHostname(headers: {
    get?(name: string): string | undefined;
    [key: string]: unknown;
}): string {
    const xf =
        typeof headers.get === "function"
            ? headers.get("x-forwarded-host") || headers.get("X-Forwarded-Host")
            : (headers["x-forwarded-host"] as string | undefined) ||
              (headers["X-Forwarded-Host"] as string | undefined);
    const host =
        typeof headers.get === "function"
            ? headers.get("host") || headers.get("Host")
            : (headers["host"] as string | undefined) || (headers["Host"] as string | undefined);
    const raw = (xf || host || "").split(",")[0]?.trim() || "";
    return stripPort(raw);
}

export function resolveSiteProfile(hostname: string): SiteProfile {
    const host = stripPort(hostname);
    const hit = SITE_PROFILES.find((p) => p.hosts.includes(host));
    if (!hit) return SITE_PROFILES[0]!;
    return OWN_ORIGIN_HOSTS.includes(host) ? { ...hit, publicOrigin: `https://${host}` } : hit;
}

export function resolveSiteProfileFromHeaders(headers: {
    get?(name: string): string | undefined;
    [key: string]: unknown;
}): SiteProfile {
    return resolveSiteProfile(requestHostname(headers));
}
