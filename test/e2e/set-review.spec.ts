import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID, SAMPLE_TRACKS } from "./stubs";

/** The review screen shows the planner's answer and records exactly that (#305). */
const planned = (itemId: string, name: string, startMs: number) => ({
    itemId,
    name,
    artist: "Someone",
    albumId: null,
    startMs,
    endMs: startMs + 180_000,
    cueInMs: 30_000,
    cueOutMs: 210_000,
    runtimeMs: 300_000,
    tempoRatio: 1,
    playedBpm: 126,
    camelot: "8A",
    keyShift: 0,
    analysed: true,
    sections: [{ startMs, endMs: startMs + 180_000, label: "chorus" }],
    enterSection: "chorus",
    leaveSection: "outro",
});

test("shows the mix, the join and what is left off, and records the order shown", async ({ page }) => {
    const { bakeRequests } = await installStubs(page);
    await page.route("**/listen/cart/plan", (route) =>
        route.fulfill({
            json: {
                totalMs: 345_000,
                tracks: [planned("t2", "Second", 0), planned("t1", "First", 165_000)],
                joins: [
                    {
                        fromId: "t2",
                        toId: "t1",
                        startMs: 165_000,
                        overlapMs: 15_000,
                        overlapBeats: 32,
                        bassSwap: true,
                        fromCamelot: "8A",
                        toCamelot: "8A",
                        keyRelation: "same",
                        tempoGapPct: 0,
                        fromBpm: 126,
                        toBpm: 126,
                        toSourceBpm: 126,
                        stretchPct: 0,
                        verdict: "smooth",
                        summary: "Smooth: same key, beats locked.",
                        warnings: [],
                    },
                ],
                dropped: [{ itemId: "t3", name: "Third", artist: "x", reason: "it has no good point to mix out of" }],
                unanalysed: [],
                unmeasured: [],
            },
        }),
    );
    const posted: unknown[] = [];
    await page.route("**/listen/cart/stream", (route) => {
        posted.push(route.request().postDataJSON());
        return route.fulfill({ json: { status: "ready", proxyId: "cap-abc", jobId: "j" } });
    });
    await page.addInitScript((tracks) => {
        window.localStorage.setItem("listen.mixCart.v1", JSON.stringify(tracks));
    }, SAMPLE_TRACKS.map((t) => ({ ...t, song: null, runtimeTicks: 3_000_000_000 })));

    await page.goto(`/listen/${LIBRARY_ID}`);
    await page.getByRole("button", { name: /Review & record/ }).click();
    await expect(page.getByTestId("timeline-block")).toHaveCount(2);
    await expect(page.getByTestId("join-card")).toContainText("beats locked");
    await expect(page.getByTestId("left-off")).toContainText("no good point to mix out of");

    await page.route("**/listen/cart/join-preview", (route) =>
        route.fulfill({ contentType: "audio/wav", headers: { "X-Levels": "unmatched" }, body: Buffer.alloc(64) }),
    );
    const votes: unknown[] = [];
    await page.route("**/listen/cart/join-vote", (route) => {
        votes.push(route.request().postDataJSON());
        return route.fulfill({ json: { saved: true } });
    });
    await page.getByRole("button", { name: "Hear this join" }).click();
    await expect(page.getByTestId("join-audio")).toBeVisible();
    await page.getByRole("button", { name: "This join is good" }).click();
    await expect.poll(() => votes.length).toBe(1);
    expect(votes[0]).toMatchObject({ fromId: "t2", toId: "t1", vote: 1 });

    await page.getByRole("button", { name: "Record this tape" }).click();
    await page.getByRole("button", { name: "Make one stream" }).click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toMatchObject({ trackIds: ["t2", "t1"], continuous: true, reorder: false });
    expect(bakeRequests).toEqual([]);
});
