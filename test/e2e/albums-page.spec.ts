import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** The genre radio on the Mix tab is picked by typing, from the same list as Build a mix (#344). */
for (const width of [390, 1280, 2560]) {
    test(`filters genres by typing at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await installStubs(page);
        await page.goto(`/listen/${LIBRARY_ID}/mix`);
        await page.getByRole("button", { name: "Genre radio" }).click();
        const picker = page.getByRole("combobox", { name: "Genre mix genre" });
        await picker.fill("tec");
        await expect(page.getByRole("option")).toHaveCount(1);
        await page.getByRole("option", { name: /Techno/ }).click();
        await expect(page.getByRole("button", { name: "Start genre mix" })).toBeEnabled();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow).toBeLessThanOrEqual(0);
    });
}
