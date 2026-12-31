import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID, SAMPLE_TRACKS } from "./stubs";

/** Emptying the cart must leave the page standing (#338). */
test("Clear empties the cart and keeps the page", async ({ page }) => {
    await installStubs(page);
    // No plan: the cart is shown as picked.
    await page.route("**/listen/cart/plan", (route) => route.fulfill({ status: 500, json: { error: "no plan" } }));
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((tracks) => {
        window.localStorage.setItem("listen.mixCart.v1", JSON.stringify(tracks));
    }, SAMPLE_TRACKS);

    await page.goto(`/listen/${LIBRARY_ID}`);
    await page.getByRole("button", { name: /Review & make link/ }).click();
    await page.getByRole("button", { name: "Clear", exact: true }).click();

    await expect(page.getByRole("button", { name: /Review & make link/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Albums" })).toBeVisible();
    expect(errors).toEqual([]);
});
