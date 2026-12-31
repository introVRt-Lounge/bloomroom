/**
 * The product brand, in one place. Site profiles (src/webserver/siteProfile.ts)
 * carry it to the server and the SPA.
 *
 * The share card (client/public/social-card.svg and og.png) has the tagline
 * drawn into it, so changing `tagline` means re-exporting the card too;
 * test/openGraph.test.js fails until you do.
 */
export const BRAND = {
    name: "Bloomroom",
    tagline: "Bring your Jellyfin. Bring your friends.",
    description: "Films, shows and music, enjoyed together.",
    themeColor: "#071C19",
} as const;

/** Page title: the product, plus the community hosting it when there is one. */
export function siteTitle(productName: string, communityName: string): string {
    return communityName ? `${productName} · ${communityName}` : productName;
}
