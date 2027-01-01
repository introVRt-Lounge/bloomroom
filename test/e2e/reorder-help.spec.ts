import { expect, test, type Page } from "@playwright/test";
import { installStubs, LIBRARY_ID, SAMPLE_TRACKS } from "./stubs";

/** A move the joins cannot take is put right without being asked, and can be undone. */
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
    await page.getByRole("button", { name: /Review & record/ }).click();
}

const order = (page: Page) => page.locator("ol li span.truncate.text-gray-100").allTextContents();

/** Moving the last track to the front with the keyboard: two steps up. */
async function moveSunriseUp(page: Page) {
    await page.getByRole("button", { name: "Pick up Sunrise" }).click();
    await page.getByRole("button", { name: "Drop here" }).first().click();
}

/** The station moves it back when asked to fit. */
async function fits(page: Page) {
    await page.route("**/listen/cart/fit", (route) => {
        const { trackIds } = route.request().postDataJSON() as { trackIds: string[] };
        route.fulfill({
            json: { order: BEST, shifts: [], moves: [{ itemId: "c", from: trackIds.indexOf("c"), to: 2 }] },
        });
    });
}

test("moves a track that cannot work where it was put, shows it, and lets it be undone", async ({ page }) => {
    await open(page);
    await fits(page);
    await moveSunriseUp(page);
    const moved = page.getByRole("button", { name: "Sunrise was moved from number 1: undo" });
    await expect(moved).toBeVisible();
    await expect.poll(() => order(page)).toEqual(NAMES);
    await moved.click();
    await expect.poll(() => order(page)).toEqual(["Sunrise", "Emerald", "Hack the Planet"]);
    // An undone move stays undone.
    await page.waitForTimeout(1000);
    expect((await order(page))[0]).toBe("Sunrise");
});

test("restores the best order without removing a track", async ({ page }) => {
    await open(page);
    await moveSunriseUp(page);
    await page.getByRole("button", { name: "Restore the best order" }).click();
    await expect.poll(() => order(page)).toEqual(NAMES);
});

test("never adds a track whose file is gone, and says why", async ({ page }) => {
    await open(page);
    await page.route("**/tracks/gone/file", (route) =>
        route.fulfill({ status: 404, json: { error: "It is not available: its file is missing." } }),
    );
    await page.route("**/listen/cart/tracks*", (route) =>
        route.fulfill({ json: { tracks: [{ itemId: "gone", name: "Lost Tape", artist: "x" }] } }),
    );
    await page.goto(`/listen/${LIBRARY_ID}?cart=gone`);
    await expect(page.getByRole("alert")).toContainText("Not added: “Lost Tape”. It is not available: its file is missing.");
    await expect(page.getByTestId("mix-cart-summary")).toContainText("3 tracks");
});
