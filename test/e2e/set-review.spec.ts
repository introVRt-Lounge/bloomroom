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
    loudnessLufs: -9,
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
        return route.fulfill({ json: { status: "baking", jobId: "j" } });
    });
    let painted = false;
    await page.route("**/albums/jobs/j", (route) =>
        route.fulfill({
            json: painted
                ? { status: "ready", proxyId: "cap-abc", jobId: "j", frames: [1, 3] }
                : {
                      status: "baking",
                      jobId: "j",
                      previewSeq: 1,
                      progress: { phase: "join", percent: 80, label: "Painting MilkDrop visuals" },
                  },
        }),
    );
    await page.route("**/albums/jobs/j/preview.jpg*", (route) =>
        route.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#7a1fa2"/></svg>',
        }),
    );
    await page.route("**/albums/jobs/j/frames/*", (route) =>
        route.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#1f7a3a"/></svg>',
        }),
    );
    await page.addInitScript((tracks) => {
        window.localStorage.setItem("listen.mixCart.v1", JSON.stringify(tracks));
    }, SAMPLE_TRACKS.map((t) => ({ ...t, song: null, runtimeTicks: 3_000_000_000 })));

    await page.goto(`/listen/${LIBRARY_ID}`);
    await page.getByRole("button", { name: /Review & record/ }).click();
    await expect(page.getByTestId("timeline-block")).toHaveCount(2);
    await expect(page.getByTestId("join-card")).toContainText("beats locked");
    await expect(page.getByTestId("left-off")).toContainText("no good point to mix out of");
    await expect(page.getByTestId("set-arc")).toContainText("Tempo holds at 126 BPM.");
    await expect(page.getByRole("button", { name: "Copy liner notes" })).toBeVisible();

    await page.route("**/listen/cart/join-preview", (route) =>
        route.fulfill({ contentType: "audio/wav", headers: { "X-Levels": "unmatched" }, body: Buffer.alloc(64) }),
    );
    const deck = (offsetMs: number) => ({
        name: "First",
        artist: "Someone",
        offsetMs,
        lengthMs: 23_000,
        bpm: 126,
        tempoRatio: 1,
        keyShift: 0,
        camelot: "8A",
        gainDb: 0,
        waveform: { version: 2, channels: 3, sample_rate: 100, samples_per_pixel: 100, bits: 8, length: 1, data: [-9, 9, -9, 9, -9, 9] },
        level: [1],
        bass: [1],
        beatsMs: [1000],
        downbeatsMs: [1000],
        sections: [],
    });
    await page.route("**/listen/cart/join-picture", (route) =>
        route.fulfill({
            json: {
                durationMs: 31_000,
                overlap: { startMs: 8000, endMs: 23_000 },
                bassSwapMs: 15_500,
                decks: [deck(0), deck(8000)],
            },
        }),
    );
    const votes: unknown[] = [];
    await page.route("**/listen/cart/join-vote", (route) => {
        votes.push(route.request().postDataJSON());
        return route.fulfill({ json: { saved: true } });
    });
    await page.getByRole("button", { name: "Hear this join" }).click();
    // The picture is the player: no native slider beside it.
    await expect(page.getByTestId("join-audio")).not.toHaveAttribute("controls");
    await expect(page.getByTestId("join-picture")).toBeVisible();
    await expect(page.getByTestId("join-playhead")).toBeAttached();
    await expect(page.getByTestId("join-picture").getByRole("button", { name: "Play" })).toBeVisible();
    await expect(page.getByRole("slider", { name: /Position in the join/ })).toBeVisible();
    await page.getByRole("button", { name: "This join is good" }).click();
    await expect.poll(() => votes.length).toBe(1);
    expect(votes[0]).toMatchObject({ fromId: "t2", toId: "t1", vote: 1 });

    await page.getByRole("button", { name: "Record and get link" }).click();
    await page.getByRole("dialog", { name: "Record and get link", exact: true }).getByRole("button", { name: "Record and get link" }).click();
    await expect.poll(() => posted.length).toBe(1);
    await expect(page.getByAltText("Latest frame of your video as it renders")).toBeVisible();
    painted = true;
    await expect(page.getByAltText("Latest frame of your video as it renders")).toBeHidden();
    // The frames stay beside the link, open large, and survive closing the window.
    await expect(page.getByLabel("Your link")).toBeVisible();
    await page.getByRole("button", { name: "Enlarge frame 2" }).click();
    await expect(page.getByAltText("Frame 2 of 2, large")).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(page.getByTestId("frame-strip")).toBeHidden();
    // The cart emptied itself on success; the finished window is still one press away (#362).
    await page.getByRole("button", { name: "Show that tape" }).click();
    await expect(page.getByTestId("frame-strip")).toBeVisible();
    await expect(page.getByLabel("Your link")).toBeVisible();
    expect(posted[0]).toMatchObject({ trackIds: ["t2", "t1"], continuous: true, reorder: false });
    expect(bakeRequests).toEqual([]);
});
