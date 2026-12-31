/** Server side of the site profile: what a host does not offer, it does not answer. */

import type express from "express";
import { isWatchLibrary } from "../jellyfin/libraryModes";
import { resolveSiteProfileFromHeaders, type SiteFeatures, type SiteProfile } from "./siteProfile";

export function requireSiteFeature(feature: keyof SiteFeatures): express.RequestHandler {
    return (req, res, next) => {
        const site = resolveSiteProfileFromHeaders(req.headers);
        if (!site.features[feature]) {
            res.status(404).json({ error: "Not available on this host" });
            return;
        }
        next();
    };
}

/** Path prefixes of the music APIs. `/v/` is not here: a link already made keeps playing. */
export const LISTEN_PATHS = [
    "/music",
    "/albums",
    "/listen",
    "/tracks",
    "/api/track-versions",
    "/api/song-requests",
    "/api/youtube",
];

export const REQUEST_PATHS = [
    "/api/movie-requests",
    "/api/album-requests",
    "/api/track-versions",
    "/api/song-requests",
];

/** Mount before the routes these cover. */
export function mountSiteGates(app: express.Express): void {
    app.use(LISTEN_PATHS, requireSiteFeature("listen"));
    app.use(REQUEST_PATHS, requireSiteFeature("mediaRequests"));
}

/** Without Listen, only what Watch shows: a playlist library can hold music. */
export function visibleLibraries<T extends { type?: string | null }>(site: SiteProfile, libraries: T[]): T[] {
    if (site.features.listen) return libraries;
    return libraries.filter((library) => isWatchLibrary(library.type || ""));
}

/** Music items stay unnamed on a host with no Listen. */
export function isHiddenItem(site: SiteProfile, type: string | null | undefined): boolean {
    return !site.features.listen && /^(audio|musicalbum|musicartist)$/i.test(type || "");
}
