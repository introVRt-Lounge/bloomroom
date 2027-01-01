/** Every how-to picture, in the order a person would reach it. */
import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { recording, station } from "./fixtures";

const LONG = recording ? 40 * 60_000 : 60_000;

// Stand-in people and drawn avatars for the tape stickers.
const avatar = (bg: string, fg: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${bg}"/><circle cx="32" cy="26" r="14" fill="${fg}"/><path d="M8 64c4-20 44-20 48 0z" fill="${fg}"/></svg>`;
const AVATARS: Record<string, string> = {
    sam: avatar("#8a4fd0", "#ffd9a0"),
    alex: avatar("#1f7a8c", "#ffe8c2"),
    robin: avatar("#c0563b", "#f7d6b0"),
};
const who = (n: string) => ({
    name: n[0].toUpperCase() + n.slice(1),
    role: "recorded",
    at: "",
    picture: `https://cdn.discordapp.com/avatars/1/${n}.png?size=64`,
});

/** Only while recording: dress the throwaway station as one with a Discord crew. */
async function dress(page: Page) {
    const real = process.env.RECORD_URL!;
    const upstream = (url: string) => url.replace("http://bloomroom.example", real);
    await page.route("**/config", async (route) => {
        const res = await route.fetch({ url: upstream(route.request().url()), headers: { ...route.request().headers(), host: "localhost" } });
        await route.fulfill({ json: { ...(await res.json()), discordActivityEnabled: true } });
    });
    await page.route("https://cdn.discordapp.com/**", (route) =>
        route.fulfill({ contentType: "image/svg+xml", body: AVATARS[route.request().url().match(/\/(\w+)\.png/)![1]] }),
    );
    await page.route("**/listen/ledger/recent**", async (route) => {
        const res = await route.fetch({ url: upstream(route.request().url()) });
        const data = await res.json();
        const tape = data.tapes[0];
        if (tape) {
            const ago = (hours: number) => new Date(Date.now() - hours * 36e5).toISOString();
            const copy = (id: string, name: string, people: string[], hours: number, over: object) =>
                ({ ...tape, id, name, contributors: people.map(who), recordedAt: ago(hours), ...over });
            data.tapes = [
                { ...tape, name: "warm-up", label: "Mix: Neon Allotment - Seedling +5", contributors: [who("sam"), who("alex")] },
                copy("x2", "pool party", ["alex"], 5, { label: "Mix: Copper Tide - Beacon +5", inDiscordAt: ago(0) }),
                copy("x3", "late one", ["robin", "sam"], 26, { label: "Album: Copper Tide - Harbour Lights" }),
            ];
        }
        await route.fulfill({ json: data });
    });
}

test("the how-to pictures match the app", async ({ page }) => {
    // The join player starts itself; a moving playhead would never compare.
    await page.addInitScript(() => {
        HTMLMediaElement.prototype.play = () => Promise.resolve();
        // The autoplay attribute does not go through play().
        document.addEventListener("play", (e) => {
            const player = e.target as HTMLMediaElement;
            player.pause();
            player.currentTime = 0;
        }, true);
    });
    const live = await station(page);
    if (recording) mkdirSync("/tmp/clip", { recursive: true });
    if (recording) await dress(page);
    const started = Date.now();

    /** The whole window, or just one part of it. */
    const shot = async (name: string, part?: Locator) => {
        await page.mouse.move(1279, 799);
        await page.evaluate(async () => {
            await document.fonts.ready;
            await Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => (i.onload = i.onerror = r))));
        });
        // Let spring animations and late layout finish.
        await page.waitForTimeout(recording ? 2500 : 1200);
        if (recording) await (part ?? page).screenshot({ path: path.join(__dirname, "../../docs/public/screens", `${name}.png`), animations: "disabled", caret: "hide", scale: "css" });
        else if (part) await expect.soft(part).toHaveScreenshot(`${name}.png`);
        else await expect.soft(page).toHaveScreenshot(`${name}.png`);
        await live.taken();
    };
    const dialog = () => page.getByRole("dialog").last();
    const size = async (height: number) => {
        await page.setViewportSize({ width: 1280, height });
        // The dialog re-measures itself; scrolling before it has lands somewhere else each run.
        await page.waitForTimeout(800);
    };
    const imagesIn = () => page.waitForFunction(() => [...document.images].every((i) => i.complete));

    await live.phase("watch");
    await page.goto("/");
    await page.getByText("The Glass Orchard").first().waitFor();
    const lib = await page.evaluate(async () => {
        const libs: Array<{ type: string; itemId: string }> = await (await fetch("/libraries")).json();
        return libs.find((l) => l.type === "music")!.itemId;
    });
    await shot("watch");

    await live.phase("watch-link");
    await page.getByText("The Glass Orchard").first().click();
    // No force: the dialog is still sliding in, and a forced click can miss.
    await page.getByRole("radio", { name: /VRChat cinema/ }).check();
    await dialog().getByRole("button", { name: /make vrchat link/i }).click();
    await page.getByText("VRChat link ready").waitFor();
    await shot("watch-link");

    await live.phase("listen-albums");
    await page.goto(`/listen/${lib}`);
    await page.getByText("Electronic").first().waitFor();
    await shot("listen-albums");

    await live.phase("album");
    await page.getByPlaceholder(/search/i).first().fill("Harbour Lights");
    await page.getByText("Harbour Lights").first().click();
    await page.getByText("Undertow").first().waitFor();
    await shot("album");

    const house = async () => {
        await page.getByPlaceholder("Any genre").click();
        await page.getByPlaceholder("Any genre").fill("House");
        await page.getByRole("option", { name: /^House/ }).click();
        await page.getByText("6 songs in House").waitFor();
    };
    await live.phase("build-mix");
    await page.goto(`/listen/${lib}/mix`);
    await house();
    for (let i = 0; i < 6; i++) await page.getByRole("button", { name: /^Add$/ }).first().click();
    await shot("build-mix");

    await live.phase("review");
    await size(1300);
    await page.getByRole("button", { name: /review & record/i }).first().click();
    const analyse = page.getByRole("button", { name: /listen now and update/i });
    const journey = page.getByText("Keys (Camelot wheel)");
    await analyse.or(journey).first().waitFor();
    // A live station can drop an analysis download; ask again until all are in.
    for (let tries = 0; recording && tries < 5 && (await analyse.count()); tries++) {
        await analyse.click();
        await expect(dialog()).not.toContainText(/Listening/i, { timeout: LONG });
        await page.waitForTimeout(5000);
    }
    await expect(dialog()).not.toContainText(/not analysed|not been listened|Listening/i, { timeout: LONG });
    await expect(page.getByTestId("set-arc").locator("svg").last()).toBeVisible();
    await shot("review");

    await live.phase("hear-join");
    // The first join that overlaps: a clean cut has nothing to draw.
    const hear = dialog().getByRole("button", { name: "Hear this join", disabled: false }).first();
    await hear.click();
    const picture = page.getByTestId("join-picture");
    await picture.waitFor({ timeout: LONG });
    await picture.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("hear-join", picture);

    await live.phase("make-link");
    await size(800);
    await page.keyboard.press("Escape");
    await page.reload();
    await house();
    await page.getByRole("button", { name: /review & record/i }).first().click();
    await dialog().getByRole("button", { name: /^Record and get link$/ }).last().click();
    await dialog().getByRole("checkbox", { name: "Add visualizations" }).check({ force: true });
    await shot("make-link");

    await live.phase("baking");
    await size(1200);
    await dialog().getByRole("button", { name: /^Record and get link$/ }).click();
    const strip = page.getByTestId("frame-strip");
    await expect(strip.locator("button").nth(9)).toBeVisible({ timeout: LONG });
    await imagesIn();
    await strip.evaluate((el) => el.scrollIntoView({ block: "end" }));
    await shot("baking");
    if (recording) {
        // Frames for the clip in the guide: the picture being painted and the strip kept under it.
        const painting = page.getByRole("img", { name: "Latest frame of your video as it renders" });
        for (let i = 0; i < 96; i++) {
            const top = (await painting.boundingBox())!;
            const bottom = (await strip.boundingBox())!;
            await page.screenshot({
                path: `/tmp/clip/${String(i).padStart(3, "0")}.png`,
                clip: { x: top.x, y: top.y, width: top.width, height: bottom.y + bottom.height - top.y },
            });
            await page.waitForTimeout(500);
        }
    }

    await live.phase("link");
    await dialog().getByRole("button", { name: "Turn off link" }).waitFor({ timeout: LONG });
    await size(800);
    await imagesIn();
    // The end of the dialog: a scroll position that cannot land two ways.
    await strip.evaluate((el) => el.scrollIntoView({ block: "end" }));
    // Back to the first frames: some presets end a render in near black (#341).
    await strip.locator("img").first().evaluate((img) => img.closest("button")!.parentElement!.scrollTo({ left: 0 }));
    await shot("link");

    await live.phase("tapes");
    await page.goto(`/listen/${lib}/tapes`);
    await page.getByText("pool party").first().waitFor();
    await shot("tapes");

    expect(live.missing, "requests with no recorded answer: re-record (test/screens/README.md)").toEqual([]);
});
