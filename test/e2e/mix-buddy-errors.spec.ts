import { expect, test, type Page } from "@playwright/test";
import { LIBRARY_ID, installStubs } from "./stubs";

/** "Fix my mix failed" with no reason was all the operator got (#302). */

const CART = [
    { itemId: "a1", name: "First", artist: "One", albumId: null, runtimeTicks: 3_000_000_000, song: null },
    { itemId: "a2", name: "Second", artist: "Two", albumId: null, runtimeTicks: 3_000_000_000, song: null },
];

const VERDICT = {
    rows: [],
    critique: { order: ["a1", "a2"], joins: [], dropped: [], playMs: {}, unanalysed: [], score: null },
};

async function openBuddy(page: Page, fix: Array<{ status: number; contentType: string; body: string }>) {
    await installStubs(page);
    let asked = 0;
    await page.route("**/listen/cart/mixbuddy/listen", (route) =>
        route.fulfill({ status: 200, contentType: "application/x-ndjson", body: "" }),
    );
    await page.route("**/listen/cart/mixbuddy", (route) => {
        if (!route.request().postDataJSON().fix) {
            return route.fulfill({ contentType: "application/json", body: JSON.stringify(VERDICT) });
        }
        return route.fulfill(fix[Math.min(asked++, fix.length - 1)]);
    });
    await page.addInitScript((cart) => localStorage.setItem("listen.mixCart.v1", cart), JSON.stringify(CART));
    await page.goto(`/listen/${LIBRARY_ID}/mix`);
    await page.getByRole("button", { name: "Mix buddy" }).click();
    await page.getByRole("button", { name: "Fix my mix" }).click();
    return () => asked;
}

const down = { status: 404, contentType: "text/plain; charset=utf-8", body: "404 page not found\n" };

test("Fix my mix waits out a restart", async ({ page }) => {
    const fixed = { status: 200, contentType: "application/json", body: JSON.stringify({ ...VERDICT, order: ["a1", "a2"], swaps: [] }) };
    const asked = await openBuddy(page, [down, down, fixed]);
    await expect(page.getByTestId("buddy-swaps")).toBeVisible();
    expect(asked()).toBe(3);
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
});

test("Fix my mix says why it failed", async ({ page }) => {
    await openBuddy(page, [
        { status: 500, contentType: "application/json", body: JSON.stringify({ error: "The library database was busy." }) },
    ]);
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
        "Fix my mix failed. The library database was busy. Your cart is unchanged.",
    );
    await page.screenshot({ path: "test-results/fix-my-mix-reason.png" });
});
