import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** A search that finds nothing offers to fetch the song (#319). */
test("requests a song the library does not have", async ({ page }) => {
    await installStubs(page);
    await page.route("**/config", (route) =>
        route.fulfill({ json: { theme: "lounge", features: { listen: true }, albumRequestsEnabled: true } }),
    );
    await page.route("**/music/*/search**", (route) => route.fulfill({ json: { tracks: [], total: 0, index: { status: "ready", trackCount: 1 } } }));
    await page.route("**/music/*/index", (route) => route.fulfill({ json: { status: "ready", trackCount: 1 } }));
    await page.route("**/api/song-requests**", (route) =>
        route.fulfill({
            json: {
                held: [],
                versions: [
                    { id: "r:g", artist: "Delerium", title: "Silence", note: null, seconds: 390,
                      releaseTitle: "The Single", releaseArtist: "Delerium", year: 1999, kind: "Single", held: false },
                ],
            },
        }),
    );
    const posted: unknown[] = [];
    await page.route("**/api/track-versions", (route) => {
        posted.push(route.request().postDataJSON());
        return route.fulfill({ json: { requestId: "1", message: "Searching for it now." } });
    });
    await page.route("**/api/track-versions/fetches**", (route) => route.fulfill({ json: { fetches: [] } }));

    await page.goto(`/listen/${LIBRARY_ID}/mix`);
    await page.getByPlaceholder("Track, artist or album…").fill("silence delerium");
    await page.getByRole("button", { name: /Go and get/ }).click();
    await page.getByRole("button", { name: "Get", exact: true }).click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toEqual({ q: "silence delerium", versionId: "r:g" });
});
