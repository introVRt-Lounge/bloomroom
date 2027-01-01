import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** A live tape can have its link kept longer (#361). */
test("extends a live link from the past tapes", async ({ page }) => {
    await installStubs(page);
    let hours = 3;
    await page.route("**/listen/ledger/recent**", (route) =>
        route.fulfill({
            json: {
                tapes: [{
                    id: "j1", name: null, kind: "cart", label: "Mix cart: Bedrock - Emerald +2",
                    requested: [{ itemId: "a", name: "Emerald", artist: "Bedrock" }],
                    recorded: [{ itemId: "a", name: "Emerald", artist: "Bedrock" }], skipped: [],
                    visualize: true, crossfadeMs: 8000, proxyId: "cap-abc", recordedAt: new Date().toISOString(),
                    expiresAt: new Date(Date.now() + hours * 3_600_000).toISOString(), status: "live",
                }],
            },
        }),
    );
    await page.route("**/streams/cap-abc/extend", (route) => {
        hours = 24;
        return route.fulfill({ json: { expiresAt: new Date(Date.now() + hours * 3_600_000).toISOString() } });
    });
    await page.goto(`/listen/${LIBRARY_ID}/tapes`);
    const shelf = page.getByRole("region", { name: "Recent tapes" });
    await expect(shelf).toContainText("Expires in 3 hours");
    await shelf.getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Extend" }).click();
    await expect(shelf).toContainText("Expires in 24 hours");
    await shelf.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/extend.png" });
});
