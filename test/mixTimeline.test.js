const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, rm, stat } = require("node:fs/promises");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const os = require("node:os");
const path = require("node:path");

const run = promisify(execFile);
const { planDjMix, crossfadeTrackWavs } = require("../dist/audio/crossfade");
const { buildMixTimeline, timelineCueSheet, transitionWindow, cutAudio } = require("../dist/audio/mixTimeline");
const { ffmpegBinary } = require("../dist/audio/albumBake");
const { ledgerEntryFromJob, migrateLedgerEntry } = require("../dist/audio/listenLedger");

const names = ["a", "b", "c"].map((id) => ({ itemId: id, name: id.toUpperCase(), artist: null }));

function plan(overlapsMs) {
    return planDjMix({
        tracks: names.map(() => ({ durationMs: 20000, cueInMs: 2000, playMs: 12000 })),
        requestedOverlapMs: 6000,
        overlapsMs,
    });
}

/** RMS level in dB of one tone over a slice of a file. */
async function toneDb(file, hz, fromSec) {
    const { stderr } = await run(ffmpegBinary(), [
        "-ss", String(fromSec), "-t", "0.5", "-i", file,
        "-af", `bandpass=f=${hz}:width_type=h:w=20,bandpass=f=${hz}:width_type=h:w=20,astats`,
        "-f", "null", "-",
    ]);
    return Number(/RMS level dB:\s*(-?[\d.]+|-inf)/.exec(stderr)[1].replace("-inf", "-200"));
}

describe("mix timeline", () => {
    it("places each join using the planned overlap, not the requested crossfade", () => {
        const t = buildMixTimeline({ tracks: names, plan: plan([4000, 3000]), durationsMs: [], dropped: [] });
        assert.deepEqual(t.joins, [{ startMs: 8000, overlapMs: 4000 }, { startMs: 17000, overlapMs: 3000 }]);
        assert.deepEqual(t.tracks.map((x) => [x.startMs, x.cueInMs, x.cueOutMs]), [
            [0, 2000, 14000], [8000, 2000, 14000], [17000, 2000, 14000],
        ]);
        assert.equal(t.totalMs, plan([4000, 3000]).totalMs);
    });

    it("butts hard cuts together and writes them without a pre-gap", () => {
        const t = buildMixTimeline({ tracks: names, plan: null, durationsMs: [61000, 30000, 1000], dropped: [] });
        assert.deepEqual(t.joins, [{ startMs: 61000, overlapMs: 0 }, { startMs: 91000, overlapMs: 0 }]);
        const cue = timelineCueSheet(t, "x.mp4", 'My "set"');
        assert.match(cue, /TITLE "My 'set'"\r\nFILE "x.mp4" WAVE/);
        assert.match(cue, /INDEX 01 01:01:00/);
        assert.doesNotMatch(cue, /INDEX 00/);
    });

    it("writes the overlap as INDEX 00 to INDEX 01", () => {
        const t = buildMixTimeline({ tracks: names, plan: plan([4000, 3000]), durationsMs: [], dropped: [] });
        assert.match(timelineCueSheet(t, "x.mp4", "t"), /INDEX 00 00:08:00\r\n {4}INDEX 01 00:12:00/);
    });

    it("windows a join with context, clamped to the file", () => {
        const t = buildMixTimeline({ tracks: names, plan: plan([4000, 3000]), durationsMs: [], dropped: [] });
        assert.deepEqual(transitionWindow(t, 1, 2), { startMs: 6000, durationMs: 8000 });
        assert.deepEqual(transitionWindow(t, 2, 30), { startMs: 0, durationMs: t.totalMs });
        assert.equal(transitionWindow(t, 0), null);
        assert.equal(transitionWindow(t, 3), null);
        assert.equal(transitionWindow(t, 1.5), null);
    });

    it("matches where the tracks really are in the rendered audio", async () => {
        const dir = await mkdtemp(path.join(os.tmpdir(), "timeline-"));
        try {
            const tones = [500, 1100, 2300];
            const paths = [];
            for (const hz of tones) {
                const file = path.join(dir, `${hz}.wav`);
                await run(ffmpegBinary(), ["-y", "-f", "lavfi", "-i", `sine=frequency=${hz}:duration=20`, "-ac", "2", file]);
                paths.push(file);
            }
            const p = plan([4000, 3000]);
            const mixed = path.join(dir, "mix.wav");
            await crossfadeTrackWavs({ trackPaths: paths, plan: p, outputPath: mixed });
            const t = buildMixTimeline({ tracks: names, plan: p, durationsMs: [], dropped: [] });
            for (const [i, join] of t.joins.entries()) {
                const into = tones[i + 1];
                const mid = (join.startMs + join.overlapMs / 2) / 1000;
                const silent = await toneDb(mixed, into, join.startMs / 1000 - 0.7);
                const both = await toneDb(mixed, into, mid);
                assert.ok(both - silent > 20, `join ${i + 1}: ${silent} then ${both}`);
                assert.ok((await toneDb(mixed, tones[i], mid)) - silent > 20, "outgoing still up mid-join");
            }
            const cut = path.join(dir, "t1.flac");
            await cutAudio(mixed, transitionWindow(t, 1, 0), cut);
            assert.ok((await stat(cut)).size > 1000);
            const { stderr } = await run(ffmpegBinary(), ["-i", cut, "-f", "null", "-"]);
            assert.match(stderr, /Duration: 00:00:04\.00/);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it("gives the ledger the played order and keeps old rows readable", () => {
        const timeline = buildMixTimeline({
            tracks: [names[2], names[0]],
            plan: null,
            durationsMs: [1000, 1000],
            dropped: [{ ...names[1], reason: "mostly silent" }],
        });
        const entry = ledgerEntryFromJob({
            jobId: "j", albumId: "cart:a,b,c", ttlMs: 1, status: "ready", createdAt: "x", updatedAt: "x",
            tracks: names.map((n) => ({ ...n, stage: n.itemId === "b" ? "skipped" : "done" })),
            timeline,
        });
        assert.deepEqual(entry.recorded.map((x) => x.itemId), ["c", "a"]);
        assert.deepEqual(entry.requested.map((x) => x.itemId), ["a", "b", "c"]);
        assert.equal(entry.timeline.dropped[0].reason, "mostly silent");
        assert.equal(migrateLedgerEntry({ id: "old", pressed: [] }).timeline, undefined);
    });
});
