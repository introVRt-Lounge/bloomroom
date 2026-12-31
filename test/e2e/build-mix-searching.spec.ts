import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** While a search runs the old results are covered and cannot be added (#358). */
test("covers the previous results with a spinner until the new ones arrive", async ({ page }) => {
    await installStubs(page);
    const row = (itemId: string) => ({
        itemId,
        song: itemId,
        name: `Emerald ${itemId}`,
        artist: "Bedrock",
        runtimeTicks: 3_000_000_000,
        versions: 1,
    });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/music/*/search**", async (route) => {
        const slow = route.request().url().includes("q=two");
        if (slow) await held;
        await route.fulfill({ json: { tracks: [row(slow ? "new" : "old")], total: 1 } });
    });
    await page.goto(`/listen/${LIBRARY_ID}/mix`);
    await expect(page.getByText("Emerald old")).toBeVisible();

    const search = page.getByRole("searchbox", { name: "Search tracks" });
    await search.fill("two");
    const cover = page.getByTestId("searching");
    await expect(cover).toBeVisible();

    // Neither the keyboard nor a click reaches the stale row.
    await search.press("Enter");
    const add = page.getByRole("button", { name: /Add Emerald old/ });
    await add.click({ timeout: 1000 }).catch(() => undefined);
    await expect(page.getByTestId("mix-cart-summary")).toHaveCount(0);

    release();
    await expect(page.getByText("Emerald new")).toBeVisible();
    await expect(cover).toHaveCount(0);
});
