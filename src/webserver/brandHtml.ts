/** Fill the `{{…}}` brand slots in index.html and share.html for one site. */

import { BRAND, siteTitle } from "../brand";
import type { SiteProfile } from "./siteProfile";

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

/** `path` is the page being served, without its query: a host link carries its secret there. */
export function renderBrandHtml(html: string, site: SiteProfile, path = "/"): string {
    const slots: Record<string, string> = {
        title: siteTitle(site.productName, site.communityName),
        brandName: site.productName,
        tagline: site.tagline,
        communityName: site.communityName,
        description: `${site.tagline} ${BRAND.description}`,
        origin: site.publicOrigin,
        path,
        imageAlt: `${site.productName}. ${site.tagline}`,
        themeColor: BRAND.themeColor,
    };
    return html.replace(/\{\{(\w+)\}\}/g, (slot, key: string) =>
        key in slots ? escapeHtml(slots[key]!) : slot,
    );
}
