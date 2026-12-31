import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** Tempo, keys and volume on the review dialog (#370). */
const KEYS = ["8A", "6B", "5A", "8A", "5B", "9A", "5B"];
const RELATIONS = ["boost", "diagonal", "clash", "clash", "clash", "clash"];
const LUFS = [-12.6, -13, -14, -18.2, -7.7, -9.7, -13.1];
const tracks = KEYS.map((camelot, i) => ({
    itemId: `t${i}`,
    name: `Track ${i + 1}`,
    artist: "Someone",
    albumId: null,
    startMs: i * 180_000,
    endMs: (i + 1) * 180_000,
    cueInMs: 0,
    cueOutMs: 180_000,
    runtimeMs: 200_000,
    tempoRatio: 1,
    playedBpm: 116,
    loudnessLufs: LUFS[i],
    camelot,
    keyShift: 0,
    analysed: true,
    sections: [],
}));
const joins = RELATIONS.map((keyRelation, i) => ({
    fromId: `t${i}`,
    toId: `t${i + 1}`,
    startMs: (i + 1) * 180_000,
    overlapMs: 15_000,
    overlapBeats: 32,
    bassSwap: true,
    fromCamelot: KEYS[i],
    toCamelot: KEYS[i + 1],
    keyRelation,
    tempoGapPct: 0,
    fromBpm: 116,
    toBpm: 116,
    toSourceBpm: 116,
    stretchPct: 0,
    verdict: keyRelation === "clash" ? "clash" : "workable",
    summary: "Join.",
    warnings: [],
}));

test("draws a steady tempo and the key path, with volume top right", async ({ page }) => {
    await installStubs(page);
    await page.route("**/listen/cart/plan", (route) =>
        route.fulfill({
            json: { totalMs: 1_260_000, tracks, joins, dropped: [], unanalysed: [], unmeasured: [] },
        }),
    );
    await page.addInitScript(
        (cart) => window.localStorage.setItem("listen.mixCart.v1", JSON.stringify(cart)),
        tracks.map((t) => ({ itemId: t.itemId, name: t.name, artist: t.artist, song: null, runtimeTicks: 2_000_000_000 })),
    );
    await page.setViewportSize({ width: 1400, height: 1100 });
    await page.goto(`/listen/${LIBRARY_ID}`);
    await page.getByRole("button", { name: /Review & record/ }).click();

    const arc = page.getByTestId("set-arc");
    await expect(arc.getByRole("img", { name: /^Tempo \(BPM\)/ })).toBeVisible();
    await expect(page.getByTestId("key-wheel")).toBeVisible();
    // Five different keys over seven tracks.
    await expect(page.getByTestId("key-stop")).toHaveCount(5);

    const dialog = page.getByRole("dialog");
    const box = (await dialog.boundingBox())!;
    const volume = (await dialog.getByTestId("volume-control").boundingBox())!;
    const title = (await dialog.getByText("Review & record", { exact: true }).boundingBox())!;
    expect(volume.x).toBeGreaterThan(box.x + box.width / 2);
    expect(volume.y).toBeLessThan(title.y + title.height);

    if (process.env.SHOTS) {
        await page.waitForTimeout(800); // the dialog fades in
        await page.screenshot({ path: `${process.env.SHOTS}/dialog-top.png` });
        await arc.screenshot({ path: `${process.env.SHOTS}/journey.png` });
        await page.getByRole("button", { name: "Close" }).first().click();
        await page.waitForTimeout(800);
        await page.screenshot({ path: `${process.env.SHOTS}/page.png` });
    }
});
