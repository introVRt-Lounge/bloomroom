import { expect, test, type Page } from "@playwright/test";
import { installStubs, LIBRARY_ID, SAMPLE_TRACKS } from "./stubs";

/** A successful recording empties the cart and leaves a way back; a failed one does not (#362). */
async function record(page: Page, outcome: "ready" | "failed") {
    await installStubs(page);
    await page.route("**/listen/cart/plan", (route) => {
        const ids: string[] = route.request().postDataJSON().trackIds;
        route.fulfill({
            json: {
                totalMs: 360_000,
                tracks: ids.map((itemId, i) => ({
                    itemId, name: itemId, artist: "Someone", startMs: i * 180_000, endMs: (i + 1) * 180_000,
                    cueInMs: 0, cueOutMs: 180_000, runtimeMs: 300_000, tempoRatio: 1, keyShift: 0, sections: [],
                })),
                joins: [], dropped: [], unanalysed: [], unmeasured: [],
            },
        });
    });
    await page.route("**/listen/cart/stream", (route) =>
        route.fulfill({
            json:
                outcome === "ready"
                    ? { status: "ready", jobId: "j", proxyId: "cap-abc" }
                    : { status: "failed", jobId: "j", error: "the baker fell over" },
        }),
    );
    await page.addInitScript((tracks) => {
        if (!window.sessionStorage.getItem("seeded")) {
            window.localStorage.setItem("listen.mixCart.v1", JSON.stringify(tracks));
            window.sessionStorage.setItem("seeded", "1");
        }
    }, SAMPLE_TRACKS.slice(0, 2).map((t) => ({ ...t, song: null, runtimeTicks: 3_000_000_000 })));
    await page.goto(`/listen/${LIBRARY_ID}`);
    await page.getByRole("button", { name: /Review & record/ }).click();
    await page.getByRole("button", { name: "Record this tape" }).click();
    await page.getByRole("button", { name: "Make one stream" }).click();
}

test("empties the cart once recorded, and brings it back on request", async ({ page }) => {
    await record(page, "ready");
    await expect(page.getByTestId("mix-cart-summary")).toHaveText("Recorded and emptied");
    await expect(page.getByLabel("Album stream URL")).toHaveValue(/cap-abc/);
    await page.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Show that recording" })).toBeVisible();
    await page.screenshot({ path: "test-results/recorded.png" });
    await expect(page.getByRole("button", { name: "Past mixes" })).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Bring those tracks back" }).click();
    await expect(page.getByTestId("mix-cart-summary")).toContainText("2 tracks");
});

test("keeps the cart when the recording fails", async ({ page }) => {
    await record(page, "failed");
    await expect(page.getByText("the baker fell over").first()).toBeVisible();
    await expect(page.getByTestId("mix-cart-summary")).toContainText("2 tracks");
});
