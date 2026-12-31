import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID, SAMPLE_TRACKS } from "./stubs";

/** Swapping a track from a join says what changed, asks first for a kept track, and undoes (#359). */
test("asks before swapping a kept track, names the swap and takes it back", async ({ page }) => {
    await installStubs(page);
    const cart = SAMPLE_TRACKS.slice(0, 2).map((t, i) => ({ ...t, song: null, runtimeTicks: 3_000_000_000, pinned: i === 1 }));
    const [, second] = cart;
    await page.route("**/listen/cart/plan", (route) => {
        const ids: string[] = route.request().postDataJSON().trackIds;
        route.fulfill({
            json: {
                totalMs: 345_000,
                tracks: ids.map((itemId, i) => ({
                    itemId, name: itemId, artist: "Someone", startMs: i * 165_000, endMs: i * 165_000 + 180_000,
                    cueInMs: 0, cueOutMs: 180_000, runtimeMs: 300_000, tempoRatio: 1, playedBpm: 126, camelot: "8A",
                    keyShift: 0, analysed: true, sections: [],
                })),
                joins: [{
                    fromId: ids[0], toId: ids[1], startMs: 165_000, overlapMs: 15_000, overlapBeats: 32,
                    keyRelation: "same", fromCamelot: "8A", toCamelot: "8A", fromBpm: 126, toBpm: 126, toSourceBpm: 126, bassSwap: true, tempoGapPct: 0, stretchPct: 0, verdict: "smooth",
                    summary: "Smooth: same key, beats locked.", warnings: [],
                }],
                dropped: [], unanalysed: [], unmeasured: [],
            },
        });
    });
    const asked: Array<{ replace: string; force: boolean }> = [];
    await page.route("**/listen/cart/mixbuddy", (route) => {
        const body = route.request().postDataJSON();
        asked.push(body);
        route.fulfill({
            json: body.force
                ? {
                      swaps: [{ outId: second.itemId, inId: "new" }],
                      rows: [{ itemId: "new", name: "A Different Song", artist: "Another Artist", runtimeTicks: 3_000_000_000 }],
                  }
                : { kept: "pinned", rows: [] },
        });
    });
    await page.addInitScript((tracks) => window.localStorage.setItem("listen.mixCart.v1", JSON.stringify(tracks)), cart);

    await page.goto(`/listen/${LIBRARY_ID}`);
    await page.getByRole("button", { name: /Review & make link/ }).click();
    const swap = page.getByRole("button", { name: `Swap “${second.name}” for a different song` });
    await swap.click();
    await expect(page.getByRole("alertdialog")).toContainText("You pinned");
    await page.screenshot({ path: "test-results/swap-ask.png" });
    await page.getByRole("button", { name: "Swap it anyway" }).click();
    const notice = page.getByTestId("swap-notice");
    await expect(notice).toContainText("A Different Song");
    await expect(notice).toContainText(second.name!);
    await page.screenshot({ path: "test-results/swap-done.png" });
    expect(asked.map((a) => [a.replace, a.force])).toEqual([[second.itemId, false], [second.itemId, true]]);

    await page.getByRole("button", { name: "Undo swap" }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole("button", { name: `Swap “${second.name}” for a different song` })).toBeVisible();
});
