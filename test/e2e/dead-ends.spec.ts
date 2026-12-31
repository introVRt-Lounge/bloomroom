import { expect, test, type Page } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** Places that used to leave a person with nothing to do next (#421). */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

async function seedMix(page: Page) {
    await installStubs(page);
    await page.addInitScript(() => {
        window.localStorage.setItem(
            "listen.mixCart.v1",
            JSON.stringify([{ itemId: "t1", name: "Emerald", artist: "Bedrock", song: null }]),
        );
    });
}

test("says once where added tracks went, with a way to Mix", async ({ page }) => {
    await seedMix(page);
    await page.goto(`/listen/${LIBRARY_ID}`);
    const hint = page.getByRole("status").filter({ hasText: "collect in your mix" });
    await expect(hint).toBeVisible();
    await shot(page, "1-first-add-hint");
    await page.getByRole("button", { name: "Dismiss hint about your mix" }).press("Enter");
    await page.reload();
    await expect(page.getByRole("button", { name: "Review & record" })).toBeVisible();
    await expect(hint).toHaveCount(0);
});

test("the hint leads to Mix, and is not shown there", async ({ page }) => {
    await seedMix(page);
    await page.goto(`/listen/${LIBRARY_ID}`);
    await page.getByRole("link", { name: "Open Mix" }).click();
    await expect(page).toHaveURL(new RegExp(`/listen/${LIBRARY_ID}/mix$`));
    await expect(page.getByText("collect in your mix")).toHaveCount(0);
});

test("the track count stays readable on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedMix(page);
    await page.goto(`/listen/${LIBRARY_ID}`);
    const summary = page.getByTestId("mix-cart-summary");
    await expect(summary).toBeVisible();
    expect(await summary.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await shot(page, "2-phone-bar");
});

test("a room that has gone offers the way back", async ({ page }) => {
    await installStubs(page);
    await page.route("**/w/gone/session", (route) => route.fulfill({ status: 404, json: {} }));
    await page.goto("/w/gone");
    await expect(page.getByRole("alert")).toContainText("Room not found or expired.");
    await shot(page, "3-room-gone");
    await page.getByRole("link", { name: "Back to Watch" }).click();
    await expect(page).toHaveURL(/\/$/);
});

test("a host link opened elsewhere shows no player, and offers the ways out", async ({ page }) => {
    await installStubs(page);
    await page.route("**/w/elsewhere/session", (route) =>
        route.fulfill({ json: { id: "elsewhere", title: "Big Buck Bunny", participantCount: 2 } }),
    );
    await page.goto("/w/elsewhere/host");
    await expect(page.getByRole("alert")).toContainText("Open the host link you got when you started the room.");
    await expect(page.getByRole("link", { name: "Watch as a guest" })).toBeVisible();
    await expect(page.getByText(/Loading|connecting|Starting|undefined/)).toHaveCount(0);
    await expect(page.locator("video")).toHaveCount(0);
    await shot(page, "4-not-the-host");
    await page.getByRole("link", { name: "Watch as a guest" }).click();
    await expect(page).toHaveURL(/\/w\/elsewhere$/);
    await expect(page.getByText("Guest (view only)")).toBeVisible();
    await expect(page.getByText(/undefined/)).toHaveCount(0);
    await expect(page.locator("video")).toHaveCount(1);
});

test("empty Tapes offers a way to start", async ({ page }) => {
    await installStubs(page);
    await page.route("**/listen/ledger/recent*", (route) => route.fulfill({ json: { tapes: [] } }));
    await page.goto(`/listen/${LIBRARY_ID}/tapes`);
    await expect(page.getByRole("button", { name: "Build a mix" })).toBeVisible();
    await shot(page, "5-empty-tapes");
    await page.getByRole("button", { name: "Build a mix" }).press("Enter");
    await expect(page).toHaveURL(new RegExp(`/listen/${LIBRARY_ID}/mix$`));
});

test("a host link to a room that has gone says there is no room", async ({ page }) => {
    await installStubs(page);
    await page.route("**/w/gone/session", (route) => route.fulfill({ status: 404, json: {} }));
    await page.goto("/w/gone/host");
    await expect(page.getByRole("heading", { name: "No room here" })).toBeVisible();
});
