import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID, SAMPLE_TRACKS } from "./stubs";

/** Key shift can be asked for on one join, and goes to the recording (#369). */
test("shifts one join only and records it that way", async ({ page }) => {
    await installStubs(page);
    const names = ["Emerald", "Hack the Planet", "Sunrise"];
    await page.route("**/listen/cart/plan", (route) => {
        const { trackIds: ids, joins: chosen } = route.request().postDataJSON();
        const shifted = (from: string, to: string) => chosen.some((c: { from: string; to: string }) => c.from === from && c.to === to);
        const fights = (i: number) => i === 1 && !shifted(ids[1], ids[2]);
        route.fulfill({
            json: {
                totalMs: 500_000,
                tracks: ids.map((itemId: string, i: number) => ({
                    itemId, name: names[i], artist: "Someone", startMs: i * 165_000, endMs: i * 165_000 + 180_000,
                    cueInMs: 0, cueOutMs: 180_000, runtimeMs: 300_000, tempoRatio: 1, playedBpm: 126,
                    camelot: i === 2 && !shifted(ids[1], ids[2]) ? "3A" : "8A", keyShift: i === 2 && shifted(ids[1], ids[2]) ? -1 : 0, analysed: true, sections: [],
                })),
                joins: ids.slice(1).map((toId: string, i: number) => ({
                    fromId: ids[i], toId, startMs: 165_000 * (i + 1), overlapMs: 15_000, overlapBeats: 32,
                    keyRelation: fights(i) ? "clash" : "same", fromCamelot: "8A", toCamelot: fights(i) ? "3A" : "8A",
                    fromBpm: 126, toBpm: 126, toSourceBpm: 126, bassSwap: true, tempoGapPct: 0, stretchPct: 0,
                    verdict: fights(i) ? "clash" : "smooth",
                    summary: fights(i) ? "Risky: keys that fight, beats locked." : "Smooth: same key, beats locked.",
                    warnings: [],
                })),
                dropped: [], unanalysed: [], unmeasured: [],
            },
        });
    });
    const recorded: Array<{ joins: unknown; keyShift: boolean }> = [];
    await page.route("**/listen/cart/stream", (route) => {
        recorded.push(route.request().postDataJSON());
        return route.fulfill({ json: { status: "ready", jobId: "j", proxyId: "cap" } });
    });
    const cart = ["a", "b", "c"].map((itemId, i) => ({ ...SAMPLE_TRACKS[0], itemId, name: names[i], song: null, runtimeTicks: 3_000_000_000 }));
    await page.addInitScript((tracks) => window.localStorage.setItem("listen.mixCart.v1", JSON.stringify(tracks)), cart);
    await page.setViewportSize({ width: 1280, height: 960 });
    await page.goto(`/listen/${LIBRARY_ID}`);
    await page.getByRole("button", { name: "Review & record" }).click();

    const one = page.getByRole("button", { name: "Key shift this join only" });
    await one.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(800); // let the dialog finish fading in
    await page.screenshot({ path: "test-results/keyshift-before.png" });
    await one.click();
    const undo = page.getByRole("button", { name: "Undo key shift for this join" });
    await expect(undo).toBeVisible();
    await expect(page.getByTestId("join-card").nth(1)).toContainText("shifted -1 semitone");
    await undo.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: "test-results/keyshift-after.png" });

    await page.getByRole("button", { name: "Record and get link" }).click();
    await page.getByRole("dialog", { name: "Record and get link", exact: true }).getByRole("button", { name: "Record and get link" }).click();
    await expect.poll(() => recorded.length).toBe(1);
    expect(recorded[0]).toMatchObject({ keyShift: false, joins: [{ from: "b", to: "c", keyShift: true }] });
});
