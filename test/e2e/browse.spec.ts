import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** Genre, artist, album, and back up again (#439). */
const album = {
    artistKey: "bedrock",
    albumKey: "beats",
    name: "Beats",
    artist: "Bedrock",
    year: 2000,
    tracks: 1,
    coverId: "t1",
    coverAlbumId: null,
    partial: { have: 1, atLeast: 4 },
};

for (const width of [390, 1280]) {
    test(`browses genre to album at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await installStubs(page);
        await page.route(`**/music/${LIBRARY_ID}/browse**`, (route) => {
            const view = new URL(route.request().url()).pathname.split("/browse")[1];
            const body = {
                "": { genres: [{ id: "electronic", name: "Electronic", artists: 1, tracks: 1 }] },
                "/genre": {
                    id: "electronic",
                    name: "Electronic",
                    subgenres: [{ id: "trance", name: "Trance", tracks: 1 }],
                    letters: ["B"],
                    letter: "B",
                    artists: [{ key: "bedrock", name: "Bedrock", albums: 1, tracks: 1 }],
                    compilations: 0,
                },
                "/artist": { name: "Bedrock", genres: [{ id: "electronic", name: "Electronic" }], albums: [album], appearsOn: [] },
                "/album": {
                    ...album,
                    genreName: "Electronic",
                    list: [{ itemId: "t1", name: "Emerald", artist: "Bedrock", albumId: null, index: 4, disc: 1, runtimeTicks: 1 }],
                },
            }[view];
            return route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
        });
        await page.goto(`/listen/${LIBRARY_ID}`);
        await page.getByRole("link", { name: /Electronic/ }).click();
        await page.getByRole("link", { name: /Bedrock/ }).click();
        await page.getByRole("link", { name: /Beats/ }).click();
        await expect(page.getByText("Part of an album: 1 of at least 4 tracks")).toBeVisible();
        await expect(page.getByText("Tracks 1–3 not in the library")).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
        await page.goBack();
        await expect(page.getByRole("heading", { name: "Bedrock" })).toBeVisible();
    });
}
