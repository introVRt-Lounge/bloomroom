const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.SONG_STORE_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "votes-")), "songs.db");

const { joinWindow, renderAudition } = require("../dist/audio/joinAudition");
const { planDjMix, buildCrossfadeFilter } = require("../dist/audio/crossfade");
const { saveJoinVote, joinVote } = require("../dist/audio/songStore");

const mix = planDjMix({
    tracks: [
        { durationMs: 300000, cueInMs: 10000, playMs: 200000 },
        { durationMs: 300000, cueInMs: 30000, playMs: 200000, tempoRatio: 1.05 },
    ],
    requestedOverlapMs: 15000,
});

describe("join audition", () => {
    const window = joinWindow(mix, 0, 8000);

    it("takes the end of one track and the start of the next", () => {
        const [out, into] = window.inputs;
        assert.equal(out.startMs + out.durationMs, mix.inputs[0].startMs + mix.inputs[0].durationMs);
        assert.equal(out.durationMs, 23000);
        assert.equal(into.startMs, mix.inputs[1].startMs);
        assert.equal(into.durationMs, Math.round(23000 * 1.05));
        assert.deepEqual(window.overlapsMs, mix.overlapsMs);
        assert.equal(joinWindow(mix, 1), null);
    });

    it("keeps the stretch, gain and bass swap the bake uses", () => {
        const filter = buildCrossfadeFilter(window.inputs, window.overlapsMs, { bassSwap: true });
        assert.match(filter, /rubberband=tempo=1\.05/);
        assert.match(filter, /eval=frame/);
    });

    it("renders a join once and reuses it", async () => {
        let renders = 0;
        const render = async (o) => {
            renders += 1;
            fs.writeFileSync(o.outputPath, "wav");
        };
        const ask = () =>
            renderAudition({
                itemIds: [`a-${process.pid}-${Date.now() >> 20}`, "b"],
                window,
                bassSwap: true,
                sourceUrl: (id) => id,
                render,
            });
        const file = await ask();
        assert.equal(await ask(), file);
        assert.equal(renders, 1);
        fs.rmSync(file);
    });

    it("remembers the latest vote and keeps taking one back", () => {
        saveJoinVote("a", "b", 1, {});
        saveJoinVote("a", "b", -1, {});
        assert.equal(joinVote("a", "b"), -1);
        saveJoinVote("a", "b", 0, {});
        assert.equal(joinVote("a", "b"), undefined);
        assert.equal(joinVote("b", "a"), undefined);
    });
});
