import { expect, test, type Page } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** One header over Watch, Listen and Requests (#329). */
async function open(page: Page, path: string, config: Record<string, unknown> = {}) {
    await installStubs(page);
    await page.route("**/config", (route) =>
        route.fulfill({
            json: { features: { listen: true, mediaRequests: true }, movieRequestsEnabled: true, ...config },
        }),
    );
    await page.goto(path);
}

const main = (page: Page) => page.getByRole("navigation", { name: "Main" }).locator("visible=true");

for (const width of [390, 1280, 1440]) {
    test(`switches places by keyboard at ${width}px without sideways scroll`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await open(page, "/");
        await expect(main(page).getByRole("link", { name: "Watch" })).toHaveAttribute("aria-current", "page");

        await main(page).getByRole("link", { name: "Listen" }).focus();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(`/listen/${LIBRARY_ID}`);

        const tabs = page.getByRole("navigation", { name: "Listen" });
        await tabs.getByRole("link", { name: "Tapes" }).focus();
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(`/listen/${LIBRARY_ID}/tapes`);
        await expect(main(page).getByRole("link", { name: "Listen" })).toHaveAttribute("aria-current", "page");

        await main(page).getByRole("link", { name: "Requests" }).click();
        await expect(page.getByRole("heading", { name: "Requests" })).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
    });
}

test("a shared cart link survives the hop into the only music library", async ({ page }) => {
    const asked: string[] = [];
    page.on("request", (request) => asked.push(request.url()));
    await open(page, "/listen?cart=t1,t2");
    await expect(page).toHaveURL(new RegExp(`/listen/${LIBRARY_ID}`));
    await expect.poll(() => asked.some((url) => url.includes("/listen/cart/tracks?ids=t1%2Ct2"))).toBe(true);
});

test("phones keep the filters on Mix behind one button", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, `/listen/${LIBRARY_ID}/mix`);
    const genre = page.getByRole("combobox", { name: "Filter by genre" });
    await expect(genre).toBeHidden();
    await page.getByRole("button", { name: "Filters" }).click();
    await expect(genre).toBeVisible();
});

test("a one-feature site offers no other places", async ({ page }) => {
    await open(page, "/", { features: { listen: false, mediaRequests: false, playTogether: true } });
    await expect(page.getByRole("navigation", { name: "Watch" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
});
