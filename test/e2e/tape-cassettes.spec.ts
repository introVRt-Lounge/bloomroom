import { expect, test, type Locator, type Page } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** Past tapes show as cassettes, with the list still one press away (#417). */
const HOUR = 3_600_000;
const track = (itemId: string, name: string) => ({ itemId, name, artist: "Bedrock" });

function tape(id: string, over: Record<string, unknown>) {
    const tracks = [track("a", "Emerald"), track("b", "Heaven Scent")];
    return {
        id, name: null, kind: "cart", label: "Mix: Bedrock - Emerald +1",
        requested: tracks, recorded: tracks, skipped: [], visualize: true, crossfadeMs: 8000,
        proxyId: `cap-${id}`, recordedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 20 * HOUR).toISOString(), status: "live",
        ...over,
    };
}

const TAPES = [
    tape("live", {
        name: "afterparty",
        contributors: [
            { name: "Sam", role: "recorded", at: "", picture: "https://cdn.discordapp.com/avatars/1/sam.png?size=64" },
            { name: "Alex", role: "recorded-again", at: "" },
        ],
    }),
    tape("blank", {}),
    tape("dead", {
        name: "a very long name for last Friday at the pool, the second half", status: "revoked",
        skipped: [track("c", "Preacher Man")], timeline: { dropped: [{ itemId: "c", reason: "the file is missing" }] },
    }),
    tape("old", { name: "sleep", status: "expired", visualize: false, recordedAt: "2025-03-04T21:00:00Z" }),
    tape("bad", { status: "failed", error: "the baker fell over", proxyId: null, expiresAt: null }),
];

const more = (tape: Locator) => tape.getByRole("button", { name: /^More for/ }).click();
async function choose(tape: Locator, action: string) {
    await more(tape);
    await tape.page().getByRole("menuitem", { name: action, exact: true }).click();
}

/** The first cassette as the browser drew it, converted back to millimetres. */
function measure(page: Page) {
    return page.locator(".cassette").first().evaluate((cassette) => {
        const all = (part: string) => [...cassette.querySelectorAll(`[data-part="${part}"]`)].map((el) => el.getBoundingClientRect());
        const [shell] = all("shell");
        const box = cassette.getBoundingClientRect();
        const mm = 100.4 / box.width;
        const middle = (r: DOMRect) => r.x + r.width / 2;
        const [left, right] = all("hub").map(middle);
        const [c1, c2] = all("capstan").map(middle);
        const [label] = all("label");
        const [win] = all("window");
        return {
            px: `${box.width.toFixed(1)} x ${box.height.toFixed(1)}`,
            ratio: box.width / box.height,
            shell: [shell.width * mm, shell.height * mm],
            hubSpacing: (right - left) * mm,
            capstanSpacing: (c2 - c1) * mm,
            label: [label.width * mm, label.height * mm],
            window: [win.width * mm, win.height * mm],
        };
    });
}

async function open(page: Page, tapes = TAPES, showDead = true) {
    await installStubs(page);
    // Stands in for Discord's image host.
    await page.route("https://cdn.discordapp.com/**", (route) =>
        route.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#8a4fd0"/><circle cx="32" cy="26" r="14" fill="#ffd9a0"/><path d="M8 64c4-20 44-20 48 0z" fill="#ffd9a0"/></svg>',
        }),
    );
    if (showDead) await page.addInitScript(() => window.localStorage.setItem("listen.showDeadTapes.v1", "yes"));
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
    // One button in view; the rest in order behind More, the destructive one last.
    await expect(items.nth(0).getByRole("button", { name: "Copy link", exact: true })).toBeVisible();
    await expect(items.nth(2).getByRole("button", { name: "Record again", exact: true })).toBeVisible();
    await more(items.nth(0));
    await expect(page.getByRole("menuitem")).toHaveText(["Extend", "Edit a copy", "Record again", "Rename", "Turn off link"]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(items.nth(0).getByRole("button", { name: "Recorded by Sam", exact: true }).locator("img")).toHaveCount(1);
    const alex = items.nth(0).getByRole("button", { name: "Recorded recorded again by Alex" });
    await expect(alex).toHaveText("A");
    await alex.press("Enter");
    await expect(page.getByRole("dialog")).toContainText("recorded again by Alex");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(items.nth(1).getByRole("button", { name: /^Recorded by/ })).toHaveCount(0);
    await choose(items.nth(0), "Record again");
    const sent = page.waitForRequest((r) => r.url().includes("/listen/cart/stream") && r.method() === "POST");
    await page.getByRole("dialog").getByRole("button", { name: /link/i }).last().click();
    expect((await sent).postDataJSON().from).toBe("live");
    await page.reload();
    await expect(items.nth(1)).toContainText("Unnamed tape");
        await expect(items.nth(2)).toContainText("Link off");
    await expect(items.nth(3)).toContainText("Expired");
    await items.nth(4).locator("summary").press("Enter");
    await expect(items.nth(4)).toContainText("the baker fell over");
    await items.nth(2).locator("summary").press("Enter");
    await expect(items.nth(2)).toContainText("the file is missing");
    // All by keyboard: open the menu, walk to the item, choose it.
    await items.nth(1).getByRole("button", { name: /^More for/ }).press("Enter");
    await page.getByRole("menuitem", { name: "Name this tape" }).press("Enter");
    await expect(items.nth(1).getByLabel("Tape name")).toBeFocused();
});

test("hides dead tapes until asked, in both views, and remembers", async ({ page }) => {
    const shelf = await open(page, TAPES, false);
    await expect(shelf.locator(".cassette")).toHaveCount(2);
    await shelf.getByRole("button", { name: "List", exact: true }).click();
    await expect(shelf).not.toContainText("sleep");
    await shelf.getByRole("button", { name: "Show dead tapes (3)" }).press("Enter");
    await expect(shelf).toContainText("sleep");
    await page.reload();
    await expect(shelf).toContainText("sleep");
    await shelf.getByRole("button", { name: "Hide dead tapes (3)" }).click();
    await expect(shelf).not.toContainText("sleep");
    await shelf.getByRole("button", { name: "Show named tapes" }).click();
    await expect(shelf).toContainText("sleep");
});

for (const [device, size] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }], ["narrow", { width: 320, height: 640 }]] as const) {
    test(`every cassette is the same size on a ${device} screen`, async ({ page }) => {
        await page.setViewportSize(size);
        const many = Array.from({ length: 20 }, (_, i) => ({ ...TAPES[i % TAPES.length], id: `${i}-${TAPES[i % TAPES.length].id}` }));
        const shelf = await open(page, many);
        await expect(shelf.locator(".cassette")).toHaveCount(20);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
        await expect.poll(() => page.evaluate(() => document.fonts.check("700 24px Caveat", "afterparty"))).toBe(true);
        const sizes = await shelf.locator(".cassette").evaluateAll((all) =>
            all.map((el) => `${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`),
        );
        expect([...new Set(sizes)]).toHaveLength(1);
        // True to a compact cassette at every width: 100.4 x 63.8, hubs 42.5 apart.
        const shape = await measure(page);
        expect(shape.ratio).toBeCloseTo(100.4 / 63.8, 2);
        expect(shape.hubSpacing).toBeCloseTo(42.5, 0);
        // Nothing on a label is clipped out of the meta line.
        expect(await shelf.locator(".cassette-meta").evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth).length)).toBe(0);
        await shelf.locator("li", { hasText: "Link off" }).first().getByRole("button", { name: "Show full name" }).press("Enter");
        await expect(page.getByRole("dialog")).toContainText("the second half");
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await page.screenshot({ path: `test-results/shots/${device}-all.png` });
    });

    test(`default view on a ${device} screen`, async ({ page }) => {
        await page.setViewportSize(size);
        const live = [TAPES[0], TAPES[1], tape("long", { name: "Friday pool party warm-up, second half" }), tape("longer", { name: "a very long name for last Friday at the pool, the second half" })];
        const shelf = await open(page, [...live, ...TAPES.slice(2)], false);
        await expect(shelf.locator(".cassette")).toHaveCount(4);
        await expect.poll(() => page.evaluate(() => document.fonts.check("700 24px Caveat", "afterparty"))).toBe(true);
        await page.screenshot({ path: `test-results/shots/${device}.png` });
        await shelf.getByRole("button", { name: /Show dead tapes/ }).click();
        await page.screenshot({ path: `test-results/shots/${device}-dead-shown-full.png`, fullPage: true });
    });
}

test("prints the measured proportions", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    await open(page, [TAPES[0]]);
    await expect.poll(() => page.evaluate(() => document.fonts.check("700 24px Caveat", "afterparty"))).toBe(true);
    await page.locator("li:has(> .cassette)").evaluate((li) => (li.style.maxWidth = "700px"));
    await page.locator("ul:has(.cassette)").evaluate((ul) => (ul.style.gridTemplateColumns = "700px"));
    await page.waitForTimeout(500);
    const m = await measure(page);
    const n = (v: number) => v.toFixed(1);
    const rows = [
        `drawn at ${m.px} px`,
        `shell width : height = ${m.ratio.toFixed(3)} : 1 (real 100.4 x 63.8 = 1.574)`,
        `hub centres ${n(m.hubSpacing)} mm apart (quoted 42.5)`,
        `capstan holes ${n(m.capstanSpacing)} mm apart (drawing 48.3)`,
        `label ${n(m.label[0])} x ${n(m.label[1])} mm (drawing 90.6 x 41.5)`,
        `window ${n(m.window[0])} x ${n(m.window[1])} mm (drawing 71.4 x 14.9)`,
    ];
    await page.locator(".cassette").evaluate((el, text) => {
        const note = document.createElement("pre");
        note.textContent = text;
        note.style.cssText = "position:fixed;left:24px;top:760px;z-index:99;margin:0;padding:12px;background:#fff;color:#000;font:16px/1.6 monospace";
        document.body.append(note);
        el.scrollIntoView({ block: "start" });
    }, rows.join("\n"));
    await page.screenshot({ path: "test-results/shots/measured.png" });
});

test("stickers stay put, leave the writing alone, and a crowd is counted", async ({ page }) => {
    const names = ["Sam", "Alex", "Jo", "Kit", "Ray", "Mo", "Bea", "Lou", "Ash"];
    const crowd = (count: number) =>
        names.slice(0, count).map((name, i) => ({
            name,
            role: "recorded",
            at: "",
            picture: `https://cdn.discordapp.com/avatars/${100 + i}/x.png?size=64`,
        }));
    const tapes = Array.from({ length: 12 }, (_, i) =>
        tape(`s${i}`, { name: "a very long name for last Friday at the pool, the second half", contributors: crowd([1, 3, 6, 9][i % 4]) }),
    );
    for (const size of [{ width: 1280, height: 900 }, { width: 320, height: 640 }]) {
        await page.setViewportSize(size);
        const shelf = await open(page, tapes);
        await expect(shelf.locator(".cassette")).toHaveCount(tapes.length);
        await expect(shelf.locator(".cassette").nth(3).locator(".sticker")).toHaveCount(6);
        await expect(shelf.locator(".cassette").nth(3).locator(".sticker").last()).toHaveText("+4");
        await expect.poll(() => page.evaluate(() => document.fonts.check("700 24px Caveat", "afterparty"))).toBe(true);
        const covered = await shelf.locator(".cassette").evaluateAll((all) =>
            all.flatMap((cassette, n) => {
                // The writing itself, not the boxes it sits in.
                const writing = [".cassette-name", ".cassette-sub > span", ".cassette-meta > span", ".cassette-life", ".cassette-more"]
                    .flatMap((selector) => [...cassette.querySelectorAll(selector)])
                    .map((el) => [el.className || el.parentElement!.className, el.getBoundingClientRect()] as const);
                return [...cassette.querySelectorAll(".sticker")].flatMap((sticker) => {
                    const s = sticker.getBoundingClientRect();
                    // A tilted square's box is wider than what is drawn.
                    const inset = s.width * 0.14;
                    return writing
                        .filter(([, w]) => s.left + inset < w.right && s.right - inset > w.left && s.top + inset < w.bottom && s.bottom - inset > w.top)
                        .map(([what]) => `${n}: ${what}`);
                });
            }),
        );
        expect(covered).toEqual([]);
        const where = () => shelf.locator(".sticker").evaluateAll((all) => all.map((el) => el.getAttribute("style")));
        const before = await where();
        await page.reload();
        await expect(shelf.locator(".sticker")).toHaveCount(before.length);
        expect(await where()).toEqual(before);
    }
});

test("shows what the stickers look like", async ({ page }) => {
    const names = ["Sam", "Alex", "Jo", "Kit", "Ray", "Mo", "Bea", "Lou", "Ash"];
    const colours = ["8a4fd0", "d0614f", "3f9b6c", "c99a2e", "4f7fd0", "c04f8f", "5a5a66", "2a9d9d", "9d6b2a"];
    const crowd = (count: number) =>
        names.slice(0, count).map((name, i) => ({
            name, role: i ? "recorded-again" : "recorded", at: "",
            // Every third person has no picture, to show the initial.
            ...(i % 3 === 2 ? {} : { picture: `https://cdn.discordapp.com/avatars/${100 + i}/${colours[i]}.png` }),
        }));
    const tapes = [1, 2, 3, 4, 6, 9].map((count, i) =>
        tape(`look${i}`, { name: ["afterparty", "sleep", "pool day", "last Friday", "warm-up", "everyone"][i], contributors: crowd(count) }),
    );
    for (const [device, size] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
        await page.setViewportSize(size);
        await open(page, tapes);
        await page.route("https://cdn.discordapp.com/**", (route) =>
            route.fulfill({
                contentType: "image/svg+xml",
                body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#${/(\w{6})\.png/.exec(route.request().url())![1]}"/><circle cx="32" cy="26" r="14" fill="#ffd9a0"/><path d="M8 64c4-20 44-20 48 0z" fill="#ffd9a0"/></svg>`,
            }),
        );
        await page.reload();
        await expect.poll(() => page.evaluate(() => document.fonts.check("700 24px Caveat", "afterparty"))).toBe(true);
        await page.screenshot({ path: `test-results/shots/stickers-${device}.png` });
        await page.screenshot({ path: `test-results/shots/stickers-${device}-full.png`, fullPage: true });
    }
});

test("a tape is shown in the Discord Activity and taken back", async ({ page }) => {
    const rows = TAPES.map((t) => ({ ...t })) as Array<Record<string, unknown>>;
    rows[3].inDiscordAt = new Date().toISOString();
    const shelf = await open(page, rows as typeof TAPES);
    await page.route("**/config", (route) =>
        route.fulfill({ json: { features: { listen: true }, discordActivityEnabled: true } }),
    );
    await page.route("**/listen/ledger/*/share", async (route) => {
        const id = route.request().url().split("/").at(-2);
        const { on } = route.request().postDataJSON();
        rows.find((t) => t.id === id)!.inDiscordAt = on ? new Date().toISOString() : null;
        await route.fulfill({ json: {} });
    });
    await page.reload();
    const items = shelf.locator("li:has(> .cassette)");
    await expect(items.nth(3)).toContainText("Expired: not showing in Discord");
    // Only a live tape can be shown there.
    await more(items.nth(2));
    await expect(page.getByRole("menuitem", { name: "Show in Discord" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await choose(items.nth(0), "Show in Discord");
    await expect(items.nth(0)).toContainText("Showing in Discord");
    await page.screenshot({ path: "test-results/show-in-discord.png", fullPage: true });
    await choose(items.nth(0), "Hide from Discord");
    await expect(items.nth(0)).not.toContainText("Showing in Discord");
});

test("only an admin is offered Delete, and it asks first", async ({ page }) => {
    const shelf = await open(page);
    await expect(shelf.locator(".cassette")).toHaveCount(TAPES.length);
    const top = shelf.locator("li:has(> .cassette)").first();
    await more(top);
    await expect(page.getByRole("menuitem", { name: "Delete this tape" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    let tapes = TAPES;
    const deleted: string[] = [];
    await page.route("**/listen/ledger/recent**", (route) => route.fulfill({ json: { tapes, canDelete: true } }));
    await page.route("**/listen/ledger/live", async (route) => {
        deleted.push(route.request().method());
        tapes = TAPES.slice(1);
        await route.fulfill({ json: { deleted: true } });
    });
    await page.reload();
    const first = shelf.locator("li:has(> .cassette)").first();
    await choose(first, "Delete this tape");
    await expect(page.getByRole("dialog")).toContainText("can’t be undone");
    await page.screenshot({ path: "test-results/delete-tape.png" });
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(deleted).toEqual([]);
    await choose(first, "Delete this tape");
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(shelf.locator(".cassette")).toHaveCount(TAPES.length - 1);
    expect(deleted).toEqual(["DELETE"]);
});

test("the list keeps the full name, collapses the notes, and shows one button", async ({ page }) => {
    const shelf = await open(page);
    await shelf.getByRole("button", { name: "List", exact: true }).click();
    const row = shelf.getByRole("listitem").filter({ hasText: "second half" });
    await expect(row.getByText("Preacher Man")).toBeHidden();
    await row.getByText("Recorded without: 1").click();
    await expect(row.getByText("Preacher Man")).toBeVisible();
    await expect(row.getByRole("button")).toHaveText(["Record again", "More ▾"]);
    // Nothing of the name is cut off.
    expect(await row.getByText("a very long name").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
