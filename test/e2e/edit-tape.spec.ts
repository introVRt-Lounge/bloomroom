import { expect, test, type Page } from "@playwright/test";
import { installStubs, LIBRARY_ID, SAMPLE_TRACKS } from "./stubs";

/** "Edit this order" lands on the Mix page with the next steps shown (#419). */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const TAPE = {
    id: "tape-1",
    name: "afterparty",
    kind: "cart",
    label: "Mix cart: Bedrock - Emerald +2",
    requested: SAMPLE_TRACKS,
    recorded: SAMPLE_TRACKS,
    skipped: [],
    visualize: false,
    crossfadeMs: 0,
    proxyId: "cap-abc",
    recordedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 864e5).toISOString(),
    status: "live",
};

const OTHER = { itemId: "other", name: "Already picked", artist: "Someone", song: null };

async function open(page: Page, cart: unknown[] = []) {
    await installStubs(page);
    await page.route("**/listen/ledger/recent*", (route) => route.fulfill({ json: { tapes: [TAPE] } }));
    await page.route("**/listen/cart/tracks*", (route) =>
        route.fulfill({ json: { tracks: SAMPLE_TRACKS.map((t) => ({ ...t, runtimeTicks: 3_000_000_000 })) } }),
    );
    await page.route(`**/music/${LIBRARY_ID}/search*`, (route) =>
        route.fulfill({
            json: {
                total: 2,
                tracks: [
                    { itemId: "n1", song: "s1", name: "Silence (Airscape mix)", artist: "Delerium", genres: [], runtimeTicks: 3_000_000_000 },
                    { itemId: "n2", song: "s2", name: "For an Angel", artist: "Paul van Dyk", genres: [], runtimeTicks: 3_000_000_000 },
                ],
            },
        }),
    );
    await page.addInitScript((rows) => {
        if (window.localStorage.getItem("seeded")) return;
        window.localStorage.setItem("seeded", "1");
        window.localStorage.setItem("listen.mixCart.v1", JSON.stringify(rows));
    }, cart);
    await page.goto(`/listen/${LIBRARY_ID}/tapes`);
}

const edit = async (page: Page) => {
    await page.getByRole("button", { name: /^More for/ }).click();
    await page.getByRole("menuitem", { name: "Edit a copy" }).click();
};
const summary = (page: Page) => page.getByTestId("mix-cart-summary");

test("lands on the Mix page with both steps, and they can be dismissed", async ({ page }) => {
    await open(page);
    await shot(page, "1-tapes");
    await edit(page);

    await expect(page).toHaveURL(new RegExp(`/listen/${LIBRARY_ID}/mix$`));
    await expect(page.getByRole("region", { name: "Editing a tape" })).toContainText("Editing “afterparty”");
    await expect(summary(page)).toHaveText("3 tracks · 15m");
    const search = page.getByRole("searchbox", { name: "Search tracks" });
    await expect(search).toBeFocused();
    await expect(search).toHaveAccessibleDescription(/1\. Search and add more tracks/);
    const review = page.getByRole("button", { name: "Review & record" });
    await expect(review).toHaveAccessibleDescription(/2\. When the tracks are right/);
    await shot(page, "2-editing-desktop");

    // Keyboard alone dismisses a step, and it stays dismissed after a reload.
    await page.getByRole("button", { name: "Dismiss hint: step 1" }).press("Enter");
    await page.getByRole("button", { name: "Dismiss hint: step 2" }).press("Escape");
    await page.reload();
    await expect(page.getByRole("region", { name: "Editing a tape" })).toBeVisible();
    await expect(page.getByText(/^[12]\. /)).toHaveCount(0);

    await page.getByRole("button", { name: "Stop editing, keep these tracks" }).click();
    await expect(page.getByRole("region", { name: "Editing a tape" })).toHaveCount(0);
    await expect(summary(page)).toHaveText("3 tracks · 15m");
});

test("asks before replacing picked tracks, and Undo brings them back", async ({ page }) => {
    await open(page, [OTHER]);
    await edit(page);
    const dialog = page.getByRole("dialog", { name: "Your mix already has tracks" });
    await expect(dialog).toBeVisible();
    await shot(page, "3-ask");

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/\/tapes$/);
    await expect(summary(page)).toContainText("1 track");

    await edit(page);
    await dialog.getByRole("button", { name: "Replace them" }).click();
    await expect(summary(page)).toContainText("3 tracks");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(summary(page)).toContainText("1 track");
    await expect(page.getByRole("region", { name: "Editing a tape" })).toHaveCount(0);
});

test("can add the tape after the picked tracks", async ({ page }) => {
    await open(page, [OTHER]);
    await edit(page);
    await page.getByRole("button", { name: "Add after them" }).click();
    await expect(summary(page)).toContainText("4 tracks");
});

test("fits a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await edit(page);
    await expect(page.getByText(/^2\. /)).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, "4-editing-phone");
});
