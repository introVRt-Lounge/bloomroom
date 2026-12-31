import { expect, test, type Page } from "@playwright/test";
import { installStubs, LIBRARY_ID, SAMPLE_TRACKS } from "./stubs";

/** A move that makes joins worse is shown before it happens, and can be taken back (#360). */
const NAMES = ["Emerald", "Hack the Planet", "Sunrise"];
const BEST = ["a", "b", "c"];

async function open(page: Page) {
    await installStubs(page);
    // Only neighbours in the best order blend; everything else fights.
    await page.route("**/listen/cart/plan", (route) => {
        const { trackIds, reorder } = route.request().postDataJSON() as { trackIds: string[]; reorder: boolean };
        const ids = reorder ? BEST : trackIds;
        const good = (x: string, y: string) => x === "d" || y === "d" || BEST.indexOf(y) - BEST.indexOf(x) === 1;
        route.fulfill({
            json: {
                totalMs: 500_000,
                tracks: ids.map((itemId, i) => ({
                    itemId, name: NAMES[BEST.indexOf(itemId)] ?? "Night Ferry", artist: "Someone", startMs: i * 165_000,
                    endMs: i * 165_000 + 180_000, cueInMs: 0, cueOutMs: 180_000, runtimeMs: 300_000, tempoRatio: 1,
                    playedBpm: 126, camelot: "8A", keyShift: 0, analysed: true, sections: [],
                })),
                joins: ids.slice(1).map((toId, i) => ({
                    fromId: ids[i], toId, startMs: 165_000 * (i + 1), overlapMs: 15_000, overlapBeats: 32,
                    keyRelation: good(ids[i], toId) ? "same" : "clash", fromCamelot: "8A",
                    toCamelot: good(ids[i], toId) ? "8A" : "3B", fromBpm: 126, toBpm: 126, toSourceBpm: 126,
                    bassSwap: true, tempoGapPct: 0, stretchPct: 0, verdict: good(ids[i], toId) ? "smooth" : "clash",
                    summary: good(ids[i], toId) ? "Smooth: same key, beats locked." : "Risky: keys that fight, beats locked.",
                    warnings: [],
                })),
                dropped: [], unanalysed: [], unmeasured: [],
            },
        });
    });
    const cart = BEST.map((itemId, i) => ({ ...SAMPLE_TRACKS[0], itemId, name: NAMES[i], song: null, runtimeTicks: 3_000_000_000 }));
    await page.addInitScript((tracks) => window.localStorage.setItem("listen.mixCart.v1", JSON.stringify(tracks)), cart);
    await page.goto(`/listen/${LIBRARY_ID}`);
    await page.getByRole("button", { name: /Review & make link/ }).click();
}

const order = (page: Page) => page.locator("ol li span.truncate.text-gray-100").allTextContents();

test("warns before a move makes joins worse, and takes it back", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("order-help")).toContainText("The mix chose this order");

    await page.getByRole("button", { name: "Move Sunrise to the top" }).click();
    const ask = page.getByRole("alertdialog", { name: "Check this move" });
    await expect(ask).toContainText("makes the mix worse");
    await expect(ask).toContainText("Sunrise → Emerald: Risky");
    expect(await order(page)).toEqual(NAMES);
    await page.screenshot({ path: "test-results/move-ask.png" });

    await ask.getByRole("button", { name: "Cancel move" }).click();
    expect(await order(page)).toEqual(NAMES);

    await page.getByRole("button", { name: "Move Sunrise to the top" }).click();
    await ask.getByRole("button", { name: "Move it anyway" }).click();
    await expect.poll(() => order(page)).toEqual(["Sunrise", "Emerald", "Hack the Planet"]);
    await expect(page.getByTestId("order-help")).toContainText("This is your order");
    await page.screenshot({ path: "test-results/move-done.png" });

    await page.getByRole("button", { name: "Undo move" }).click();
    await expect.poll(() => order(page)).toEqual(NAMES);
});

test("restores the best order without swapping or removing a track", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Move Sunrise to the top" }).click();
    await page.getByRole("button", { name: "Move it anyway" }).click();
    await page.getByRole("button", { name: "Restore the best order" }).click();
    await expect.poll(() => order(page)).toEqual(NAMES);
});

test("offers a better spot for a weak join and moves only on confirm", async ({ page }) => {
    await open(page);
    await page.route("**/listen/cart/better-spot", (route) => {
        const smooth = (fromId: string, toId: string) => ({ fromId, toId, verdict: "smooth", summary: "Smooth: same key, beats locked." });
        route.fulfill({
            json: {
                spot: {
                    itemId: "c",
                    order: BEST,
                    preview: { tracks: BEST.map((itemId) => ({ itemId })), joins: [smooth("a", "b"), smooth("b", "c")] },
                },
            },
        });
    });
    await page.getByRole("button", { name: "Move Sunrise to the top" }).click();
    await page.getByRole("button", { name: "Move it anyway" }).click();
    await page.setViewportSize({ width: 1280, height: 960 });
    const find = page.getByRole("button", { name: "Find a better spot" });
    await find.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: "test-results/better-spot-before.png" });
    await find.click();
    const ask = page.getByRole("alertdialog", { name: "Check this move" });
    await expect(ask).toContainText("Better spot found: move Sunrise to number 3. Now: 1 smooth, 1 risky. After: 2 smooth, 0 risky.");
    expect((await order(page))[0]).toBe("Sunrise");
    await page.screenshot({ path: "test-results/better-spot-after.png" });
    await ask.getByRole("button", { name: "Move it", exact: true }).click();
    await expect.poll(() => order(page)).toEqual(NAMES);
});

test("adds a bridge song only on confirm, and takes it out again", async ({ page }) => {
    await open(page);
    await page.route("**/listen/cart/mixbuddy", (route) =>
        route.fulfill({
            json: { bridge: { itemId: "d", name: "Night Ferry", artist: "Harbour", runtimeTicks: 3_000_000_000 }, rows: [] },
        }),
    );
    await page.getByRole("button", { name: "Move Sunrise to the top" }).click();
    await page.getByRole("button", { name: "Move it anyway" }).click();
    await page.setViewportSize({ width: 1280, height: 960 });
    const find = page.getByRole("button", { name: "Add a bridge song" });
    await find.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: "test-results/bridge-before.png" });
    await find.click();
    const ask = page.getByRole("alertdialog", { name: "Check this move" });
    await expect(ask).toContainText("Add “Harbour - Night Ferry” between Sunrise and Emerald.");
    expect(await order(page)).toHaveLength(3);
    await expect(ask).toContainText("After: 3 smooth, 0 risky.");
    await page.screenshot({ path: "test-results/bridge-after.png" });
    await ask.getByRole("button", { name: "Add it" }).click();
    await expect.poll(async () => (await order(page)).length).toBe(4);
    await page.getByRole("button", { name: "Remove the bridge song" }).click();
    await expect.poll(async () => (await order(page)).length).toBe(3);
});
