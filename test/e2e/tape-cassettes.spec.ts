import { expect, test, type Page } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** Past tapes show as cassettes, with the list still one press away (#417). */
const HOUR = 3_600_000;
const track = (itemId: string, name: string) => ({ itemId, name, artist: "Bedrock" });

function tape(id: string, over: Record<string, unknown>) {
    const tracks = [track("a", "Emerald"), track("b", "Heaven Scent")];
    return {
        id, name: null, kind: "cart", label: "Mix cart: Bedrock - Emerald +1",
        requested: tracks, recorded: tracks, skipped: [], visualize: true, crossfadeMs: 8000,
        proxyId: `cap-${id}`, recordedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 20 * HOUR).toISOString(), status: "live",
        ...over,
    };
}

const TAPES = [
    tape("live", { name: "afterparty" }),
    tape("blank", {}),
    tape("dead", {
        name: "a very long name for last Friday at the pool, the second half", status: "revoked",
        skipped: [track("c", "Preacher Man")], timeline: { dropped: [{ itemId: "c", reason: "the file is missing" }] },
    }),
    tape("old", { name: "sleep", status: "expired", visualize: false, recordedAt: "2025-03-04T21:00:00Z" }),
    tape("bad", { status: "failed", error: "the baker fell over", proxyId: null, expiresAt: null }),
];

async function open(page: Page, tapes = TAPES) {
    await installStubs(page);
    await page.route("**/listen/ledger/recent**", (route) => route.fulfill({ json: { tapes } }));
    await page.goto(`/listen/${LIBRARY_ID}/tapes`);
    return page.getByRole("region", { name: "Recent tapes" });
}

test("shows cassettes by default and remembers the list", async ({ page }) => {
    const shelf = await open(page);
    await expect(shelf.locator(".cassette")).toHaveCount(TAPES.length);
    await shelf.getByRole("button", { name: "List", exact: true }).press("Enter");
    await expect(shelf.locator(".cassette")).toHaveCount(0);
    await page.reload();
    await expect(shelf.getByRole("button", { name: "List", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(shelf.locator(".cassette")).toHaveCount(0);
    await shelf.getByRole("button", { name: "Cassettes" }).click();
    await expect(shelf.locator(".cassette")).toHaveCount(TAPES.length);
});

test("each cassette keeps the row's actions and notes, by keyboard too", async ({ page }) => {
    const shelf = await open(page);
    const items = shelf.locator("li:has(> .cassette)");
    for (const name of ["Copy link", "Extend", "Kill", "Edit this order", "Make link again", "Rename"]) {
        await expect(items.nth(0).getByRole("button", { name, exact: true })).toBeVisible();
    }
    await expect(items.nth(1)).toContainText("Unnamed tape");
    await expect(items.nth(1).getByRole("button", { name: "Name this set" })).toBeVisible();
    await expect(items.nth(2)).toContainText("Link killed");
    await expect(items.nth(3)).toContainText("Expired");
    await expect(items.nth(4)).toContainText("the baker fell over");
    await items.nth(2).locator("summary").press("Enter");
    await expect(items.nth(2)).toContainText("the file is missing");
    await items.nth(1).getByRole("button", { name: "Name this set" }).press("Enter");
    await expect(items.nth(1).getByLabel("Set name")).toBeFocused();
});

for (const [device, size] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
    test(`fits a ${device} with many tapes`, async ({ page }) => {
        await page.setViewportSize(size);
        const many = Array.from({ length: 20 }, (_, i) => ({ ...TAPES[i % TAPES.length], id: `${i}-${TAPES[i % TAPES.length].id}` }));
        const shelf = await open(page, many);
        await expect(shelf.locator(".cassette")).toHaveCount(20);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
        await expect.poll(() => page.evaluate(() => document.fonts.check("700 24px Caveat", "afterparty"))).toBe(true);
        await page.screenshot({ path: `test-results/shots/${device}.png` });
        await page.screenshot({ path: `test-results/shots/${device}-full.png`, fullPage: true });
    });
}
