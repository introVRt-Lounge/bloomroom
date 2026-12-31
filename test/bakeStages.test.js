const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { BakeStageTracker, readBakeRates } = require("../dist/audio/bakeStages");
const { latestProgressMs } = require("../dist/audio/visualBake");

const steps = [
    { id: "prepare", label: "Fetch", unit: "tracks" },
    { id: "paint", label: "Paint", unit: "time" },
];

function clocked(rates) {
    let at = 1_000_000;
    const tracker = new BakeStageTracker(steps, 1000, rates, () => at);
    return { tracker, wait: (sec) => (at += sec * 1000), left: () => (Date.parse(tracker.eta()) - at) / 1000 };
}

describe("bake stages and finish time (#374)", () => {
    it("gives no finish time while any step has never been measured", () => {
        const { tracker, wait } = clocked({});
        tracker.start("prepare", 10);
        wait(60);
        tracker.progress("prepare", 5, 10);
        assert.equal(tracker.eta(), undefined);
    });

    it("uses the running step's pace and history for the steps to come", () => {
        const { tracker, wait, left } = clocked({ paint: 0.5, mixShare: 0.8 });
        tracker.start("prepare", 10);
        wait(60);
        tracker.progress("prepare", 5, 10);
        // 60 s left of preparing, then half of an expected 800 s mix.
        assert.equal(left(), 460);
        tracker.mixLength(600);
        assert.equal(left(), 360);
    });

    it("shows what is done, current and to come with real counts", () => {
        const { tracker } = clocked({});
        tracker.start("prepare", 10);
        tracker.progress("prepare", 3, 10);
        assert.deepEqual(tracker.snapshot(), [
            { id: "prepare", label: "Fetch", state: "current", done: 3, total: 10, unit: "tracks" },
            { id: "paint", label: "Paint", state: "todo" },
        ]);
        tracker.start("paint");
        assert.equal(tracker.snapshot()[0].state, "done");
    });

    it("remembers measured rates, and learns nothing from a failed step", async () => {
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "rates-")), "bake-rates.json");
        const { tracker, wait } = clocked({});
        tracker.start("prepare", 10);
        wait(100);
        tracker.start("paint");
        tracker.size("paint", 500);
        wait(100);
        tracker.finish("paint", { learn: false });
        await tracker.save(file);
        assert.deepEqual(readBakeRates(file), { prepare: 0.1 });
    });

    it("reads the latest position from ffmpeg -progress output", () => {
        assert.equal(latestProgressMs("frame=30\nout_time_us=1000000\nprogress=continue\nframe=60\nout_time_us=2000000\n"), 2000);
        assert.equal(latestProgressMs(""), null);
    });
});
