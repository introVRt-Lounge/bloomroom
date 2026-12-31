import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** Build a mix takes the window's width and the versions toggle costs no height (#317). */
for (const width of [1024, 1280, 2560]) {
    test(`fills a ${width}px window`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await installStubs(page);
        const row = (itemId: string, versions: number) => ({
            itemId,
            song: itemId,
            name: `Emerald ${itemId}`,
            artist: "Bedrock",
            runtimeTicks: 3_000_000_000,
            versions,
        });
        await page.route("**/music/*/search**", (route) =>
            route.fulfill({ json: { tracks: [row("t1", 4), row("t2", 1)], total: 2 } }),
        );
        await page.goto(`/listen/${LIBRARY_ID}/mix`);
        const toggle = page.getByRole("button", { name: "4 versions of Emerald t1" });
        await expect(toggle).toBeVisible();

        // Volume shares the header band with the page title, at the right edge (#321).
        const volume = (await page.getByTestId("volume-control").boundingBox())!;
        const title = (await page.getByRole("heading", { name: "Build a mix" }).boundingBox())!;
        expect(Math.abs(volume.y + volume.height / 2 - (title.y + title.height / 2))).toBeLessThan(10);
        expect(width - (volume.x + volume.width)).toBeLessThanOrEqual(48);

        const measured = await page.evaluate(() => {
            const rows = [...document.querySelectorAll<HTMLElement>("[data-index]")];
            return {
                heights: rows.map((r) => r.offsetHeight),
                right: Math.max(...rows.map((r) => r.getBoundingClientRect().right)),
                overflow: document.documentElement.scrollWidth - window.innerWidth,
            };
        });
        expect(width - measured.right).toBeLessThanOrEqual(48);
        expect(measured.overflow).toBeLessThanOrEqual(0);
        expect(measured.heights[0]).toBe(measured.heights[1]);
        const box = await toggle.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(36);
        await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
    });
}
