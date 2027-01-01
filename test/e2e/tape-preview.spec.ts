import { expect, test, type Page } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** Pointing at a tape plays it from somewhere, and the reels show where (#452). */
const MINUTES = 10;

/** A quiet WAV, long enough to seek about in. */
function recording(): Buffer {
    const rate = 8000;
    const samples = rate * 60 * MINUTES;
    const out = Buffer.alloc(44 + samples, 128);
    out.write("RIFF", 0);
    out.writeUInt32LE(36 + samples, 4);
    out.write("WAVEfmt ", 8);
    out.writeUInt32LE(16, 16);
    out.writeUInt16LE(1, 20);
    out.writeUInt16LE(1, 22);
    out.writeUInt32LE(rate, 24);
    out.writeUInt32LE(rate, 28);
    out.writeUInt16LE(1, 32);
    out.writeUInt16LE(8, 34);
    out.write("data", 36);
    out.writeUInt32LE(samples, 40);
    return out;
}
const WAV = recording();

const tracks = [{ itemId: "a", name: "Paper Lanterns", artist: "The Tin Foxes" }];
const tape = (id: string, name: string, over: Record<string, unknown> = {}) => ({
    id, name, kind: "cart", label: "Mix: The Tin Foxes - Paper Lanterns",
    requested: tracks, recorded: Array(12).fill(tracks[0]), skipped: [], visualize: false, crossfadeMs: 8000,
    proxyId: `cap-${id}`, recordedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 20 * 3_600_000).toISOString(), status: "live",
    ...over,
});
const TAPES = [tape("one", "rooftop warm-up"), tape("two", "late swim"), tape("off", "old campfire", { status: "revoked" })];

async function open(page: Page) {
    const asked: string[] = [];
    await installStubs(page);
    await page.route("**/listen/ledger/recent**", (route) => route.fulfill({ json: { tapes: TAPES } }));
    await page.route("**/v/cap-*", (route) => {
        asked.push(new URL(route.request().url()).pathname);
        const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? "");
        const from = range ? Number(range[1]) : 0;
        const to = range?.[2] ? Number(range[2]) : WAV.length - 1;
        return route.fulfill({
            status: range ? 206 : 200,
            contentType: "audio/wav",
            headers: { "accept-ranges": "bytes", ...(range ? { "content-range": `bytes ${from}-${to}/${WAV.length}` } : {}) },
            body: WAV.subarray(from, to + 1),
        });
    });
    await page.addInitScript(() => window.localStorage.setItem("listen.showDeadTapes.v1", "yes"));
    await page.goto(`/listen/${LIBRARY_ID}/tapes`);
    const cassettes = page.locator(".cassette");
    await expect(cassettes).toHaveCount(TAPES.length);
    return { asked, one: cassettes.nth(0), two: cassettes.nth(1), off: cassettes.nth(2) };
}

const reel = async (cassette: ReturnType<Page["locator"]>, side: string) =>
    Number(await cassette.locator(`[data-reel="${side}"]`).getAttribute("r"));
/** A press anywhere that does nothing, which is what lets a browser make sound. */
const press = (page: Page) => page.getByRole("heading", { name: "Recent tapes" }).click();

test("tapes rest rewound, and one hovered plays from part way with the reels to match", async ({ page }) => {
    const { asked, one } = await open(page);
    const full = await reel(one, "left");
    expect(full).toBeGreaterThan(20);
    expect(await reel(one, "right")).toBe(11);
    await press(page);

    await one.hover();
    await expect(one.locator(".cassette-life")).toContainText(`of ${MINUTES}:00`);
    await expect.poll(() => reel(one, "right")).toBeGreaterThan(12);
    // Both in one look, or the reels move between the two readings.
    const [left, right] = await one.evaluate((el) =>
        ["left", "right"].map((side) => Number(el.querySelector(`[data-reel="${side}"]`)!.getAttribute("r"))),
    );
    expect(left).toBeLessThan(full);
    // Nothing is lost between the reels: the tape's area is the same as at rest.
    expect(left ** 2 + right ** 2).toBeCloseTo(full ** 2 + 11 ** 2, 0);
    const turned = await one.locator('[data-hub="left"]').getAttribute("transform");
    await expect.poll(() => one.locator('[data-hub="left"]').getAttribute("transform")).not.toBe(turned);
    expect(new Set(asked)).toEqual(new Set(["/v/cap-one"]));

    await page.mouse.move(0, 0);
    await expect(one).toHaveAttribute("data-preview", "idle");
    await expect.poll(() => reel(one, "right")).toBe(11);
    await expect.poll(() => reel(one, "left")).toBe(full);
});

test("passing over fetches nothing, only one tape plays, and a dead one never does", async ({ page }) => {
    const { asked, one, two, off } = await open(page);
    await press(page);
    await one.hover();
    await page.mouse.move(0, 0);
    await off.hover();
    await page.waitForTimeout(1200);
    expect(asked).toEqual([]);
    await expect(off.locator(".cassette-play")).toHaveCount(0);

    // By keyboard, so the first is still playing when the second starts.
    await one.locator(".cassette-play").press("Enter");
    await expect(one).toHaveAttribute("data-preview", "playing");
    await two.hover();
    await expect(two).toHaveAttribute("data-preview", "playing");
    await expect(one).toHaveAttribute("data-preview", "idle");
    await expect.poll(() => reel(one, "right")).toBe(11);
});

test("before any click a hover only asks for one, and the click plays", async ({ page }) => {
    // Playwright's own scripts count as a gesture, so the fresh page is stood in for.
    await page.addInitScript(() => Object.defineProperty(navigator, "userActivation", { value: { hasBeenActive: false } }));
    const { asked, one } = await open(page);
    await one.hover();
    await expect(one.locator(".cassette-life")).toHaveText("Click to listen");
    expect(asked).toEqual([]);
    await one.click({ position: { x: 20, y: 60 } });
    await expect(one).toHaveAttribute("data-preview", "playing");
});

test.describe("by touch", () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });
    test("a tap plays and a second tap rewinds", async ({ page }) => {
        const { one } = await open(page);
        await one.tap({ position: { x: 20, y: 60 } });
        await expect(one).toHaveAttribute("data-preview", "playing");
        await one.tap({ position: { x: 20, y: 60 } });
        await expect(one).toHaveAttribute("data-preview", "idle");
        await expect.poll(() => reel(one, "right")).toBe(11);
    });
});

test("with reduced motion the reels show the position without turning", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { one } = await open(page);
    await press(page);
    await one.hover();
    await expect.poll(() => reel(one, "right")).toBeGreaterThan(12);
    await page.waitForTimeout(500);
    await expect(one.locator('[data-hub="left"]')).toHaveAttribute("transform", /rotate\(-?0\.0\)/);
});

test("opening a tape's menu stops what is playing and starts nothing", async ({ page }) => {
    const { asked, one } = await open(page);
    const more = page.getByRole("button", { name: "More for rooftop warm-up" });
    await press(page);
    await more.click();
    await page.waitForTimeout(1000);
    expect(asked).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    await one.locator(".cassette-play").press("Enter");
    await expect(one).toHaveAttribute("data-preview", "playing");
    // Without moving focus or the pointer first, as a tap on a phone may not.
    await more.dispatchEvent("keydown", { key: "Enter" });
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(one).toHaveAttribute("data-preview", "idle");
});

test("a pointer left lying on a tape by a closing menu starts nothing", async ({ page }) => {
    const { asked, one } = await open(page);
    await press(page);
    const box = (await one.boundingBox())!;
    // A cover that goes away under a still pointer, as a menu does.
    await page.evaluate(({ x, y }) => {
        const cover = document.createElement("div");
        cover.id = "cover";
        cover.style.cssText = `position:fixed;left:${x - 5}px;top:${y - 5}px;width:10px;height:10px;z-index:999`;
        document.body.appendChild(cover);
    }, { x: box.x + 20, y: box.y + 60 });
    await page.mouse.move(box.x + 20, box.y + 60);
    await page.evaluate(() => document.getElementById("cover")!.remove());
    await page.waitForTimeout(1200);
    expect(asked).toEqual([]);
    await page.mouse.move(box.x + 22, box.y + 62);
    await expect(one).toHaveAttribute("data-preview", "playing");
});
