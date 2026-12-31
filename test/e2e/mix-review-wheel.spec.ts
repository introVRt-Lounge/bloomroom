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
    await page.getByRole("button", { name: /Review & make link/ }).click();

    const arc = page.getByTestId("set-arc");
    await expect(arc.getByRole("img", { name: /^Tempo \(BPM\)/ })).toBeVisible();
    await expect(page.getByTestId("key-wheel")).toBeVisible();
    // Five different keys over seven tracks.
    await expect(page.getByTestId("key-stop")).toHaveCount(5);

    const dialog = page.getByRole("dialog");
    const box = (await dialog.boundingBox())!;
    const volume = (await dialog.getByTestId("volume-control").boundingBox())!;
    const title = (await dialog.getByText("Review & make link", { exact: true }).boundingBox())!;
    expect(volume.x).toBeGreaterThan(box.x + box.width / 2);
    expect(volume.y).toBeLessThan(title.y + title.height);

    const chart = arc.getByRole("img", { name: /^Loudness/ });
    const wheel = page.getByTestId("key-wheel");
    const shoot = async (name: string) => {
        if (!process.env.SHOTS) return;
        await page.waitForTimeout(800); // the dialog fades in
        await arc.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
    };
    // Wide: charts left, wheel right.
    const left = (await chart.boundingBox())!;
    expect((await wheel.boundingBox())!.x).toBeGreaterThan(left.x + left.width);
    await shoot("journey-wide");

    // Narrow: stacked, with the chart drawn at the width it is shown.
    await page.setViewportSize({ width: 390, height: 2200 });
    await expect.poll(async () => (await wheel.boundingBox())!.y).toBeGreaterThan((await chart.boundingBox())!.y);
    await expect
        .poll(async () => Number((await chart.getAttribute("viewBox"))!.split(" ")[2]))
        .toBeLessThan(390);
    await shoot("journey-narrow");
});
