const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync, statSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");

const { arrangeSet } = require("../dist/audio/djArrange");
const { buildCrossfadeAudioArgs, crossfadeTrackWavs, planDjMix, stretchedMs } = require("../dist/audio/crossfade");
const { joinWindow } = require("../dist/audio/joinAudition");

/** A steady track; `beats` of it tracked, `loud` for every beat unless said. */
function report(bpm, opts = {}) {
    const period = 60 / bpm;
    const count = opts.beats ?? 500;
    const beats = Array.from({ length: count }, (_, i) => Math.round((0.1 + i * period) * 100) / 100);
    for (let i = opts.looseFrom ?? count; i < (opts.looseTo ?? count); i += 1) beats[i] += i % 2 ? 0.07 : -0.07;
    return {
        beats,
        barPositions: beats.map((_, i) => (i % 4) + 1),
        beatsPerBar: 4,
        medianBpm: bpm,
        key: "A minor",
        beatLoudness: beats.map(() => opts.loudness ?? 1),
        durationSec: beats[count - 1] + period,
    };
}

const arrange = (reports) =>
    arrangeSet(
        reports.map((r, i) => ({ report: r, loudnessLufs: -14, artist: null, name: `track ${i + 1}` })),
        { continuous: true, keepOrder: true, keepAll: true },
    );
const moves = (result) => result.set.joins.map((join) => join.move.technique);

describe("join techniques (#377)", () => {
    it("blends 32 beats where grids hold and tempos match", () => {
        const result = arrange([report(126), report(127), report(126)]);
        assert.deepEqual(result.dropped, []);
        assert.deepEqual(moves(result), ["blend", "blend"]);
    });

    it("echoes out when the tempos cannot be matched, without stretching", () => {
        const result = arrange([report(124), report(171)]);
        assert.deepEqual(result.dropped, []);
        assert.deepEqual(moves(result), ["echo"]);
        assert.match(result.set.joins[0].move.why, /tempos are too far apart here/);
        assert.equal(result.set.rows[1].track.tempoRatio, 1);
    });

    it("cuts when there is no loud beat to echo", () => {
        const result = arrange([report(124, { loudness: 0.1 }), report(171)]);
        assert.deepEqual(moves(result), ["cut"]);
        assert.ok(result.set.joins[0].overlapMs < 50);
    });

    it("never matches beats on a grid that does not hold", () => {
        const loose = report(126, { looseFrom: 0, looseTo: 500 });
        const result = arrange([report(126), loose, report(126)]);
        assert.deepEqual(result.dropped, []);
        for (const technique of moves(result)) assert.ok(["echo", "cut"].includes(technique), technique);
        assert.match(result.set.joins[0].move.why, /could not follow track 2/);
        assert.equal(result.set.rows[1].track.tempoRatio, 1);
    });

    it("never matches a track the tracker lost, however steady one stretch of it looks", () => {
        const lost = report(126, { looseFrom: 100, looseTo: 500 });
        const result = arrange([report(126), lost]);
        assert.ok(["echo", "cut"].includes(moves(result)[0]), moves(result)[0]);
        assert.match(result.set.joins[0].move.why, /could not follow track 2/);
    });

    it("still shifts a chosen join, blended or echoed", () => {
        for (const [bpm, technique] of [[126, "blend"], [171, "echo"]]) {
            const items = [report(124), { ...report(bpm), key: "A# minor" }].map((r, i) => ({
                report: r,
                loudnessLufs: -14,
                artist: null,
                name: `track ${i + 1}`,
                id: `t${i + 1}`,
                shiftAfter: i === 1 ? ["t1"] : undefined,
            }));
            const result = arrangeSet(items, { continuous: true, keepOrder: true, keepAll: true });
            assert.deepEqual(result.shifts, [0, -1]);
            assert.deepEqual(moves(result), [technique]);
        }
    });

    it("keeps a track too short for the auto-mix rule", () => {
        const result = arrange([report(126), report(126, { beats: 180 }), report(126)]);
        assert.deepEqual(result.dropped, []);
        assert.equal(result.order.length, 3);
    });

    it("shortens the blend where only a shorter run is steady", () => {
        // Steady for the first 24 beats only, so the entry cannot hold 32.
        const result = arrange([report(126), report(126, { beats: 1200, looseFrom: 25, looseTo: 300 })]);
        assert.deepEqual(moves(result), ["short-blend"]);
        assert.ok(result.set.joins[0].overlapMs < 9_000);
    });

    it("loops a bar where only one bar is steady", () => {
        const result = arrange([report(126), report(126, { beats: 1200, looseFrom: 6, looseTo: 300 })]);
        assert.deepEqual(moves(result), ["loop"]);
        assert.equal(result.set.joins[0].move.head.kind, "loop");
    });
});

describe("join techniques on tape (#377)", () => {
    it("stops a track before its trailing silence, so a cut is not into dead air", () => {
        const mix = planDjMix({
            tracks: [{ durationMs: 100_000, cueInMs: 0, playMs: 100_000, tailSilenceMs: 6_000 }, { durationMs: 30_000 }],
            requestedOverlapMs: 6000,
        });
        assert.equal(mix.inputs[0].durationMs, 94_000);
    });

    const ffmpeg = require("../dist/audio/albumBake").ffmpegBinary();
    const usable = spawnSync(ffmpeg, ["-hide_banner", "-filters"]).stdout?.toString().includes("rubberband");

    it("cuts the bass from the echoes, and only from the echoes (#404)", () => {
        const { buildCrossfadeFilter } = require("../dist/audio/crossfade");
        const graph = (move) => {
            const mix = planDjMix({ tracks: [{ durationMs: 30_000 }, { durationMs: 30_000 }], requestedOverlapMs: 6000, overlapsMs: [2000], moves: [move] });
            return buildCrossfadeFilter(mix.inputs, mix.overlapsMs);
        };
        const beat = (kind) => ({ technique: kind, why: "", tail: { kind, sec: 0.5, times: 4 } });
        assert.equal(graph(beat("echo")).match(/highpass=f=180:poles=2/g).length, 4);
        assert.doesNotMatch(graph(beat("loop")), /highpass/);
    });

    it("renders each technique to the length the plan says, in the bake and in the audition", { skip: !usable }, () => {
        const dir = mkdtempSync(path.join(tmpdir(), "transitions-"));
        try {
            const source = path.join(dir, "tone.wav");
            execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=220:duration=30", "-ac", "2", source]);
            const bar = { kind: "loop", sec: 2, times: 1 };
            const cases = [
                { technique: "echo", why: "", tail: { kind: "echo", sec: 0.5, times: 4 } },
                { technique: "cut", why: "" },
                { technique: "loop", why: "", tail: bar, head: bar },
            ];
            for (const move of cases) {
                const overlap = { echo: 2000, cut: 15, loop: 4000 }[move.technique];
                const mix = planDjMix({
                    tracks: [{ durationMs: 30_000, keyShift: -1 }, { durationMs: 30_000 }],
                    requestedOverlapMs: 6000,
                    overlapsMs: [overlap],
                    moves: [move],
                });
                for (const plan of [mix, joinWindow(mix, 0)]) {
                    const out = path.join(dir, "out.wav");
                    execFileSync(
                        ffmpeg,
                        buildCrossfadeAudioArgs({ trackPaths: [source, source], plan, outputPath: out, bassSwap: true }),
                        { stdio: "ignore" },
                    );
                    const seconds = (statSync(out).size - 78) / (44100 * 4);
                    assert.ok(Math.abs(seconds * 1000 - plan.totalMs) < 60, `${move.technique} ${seconds}s ${plan.totalMs}ms`);
                }
                if (move.tail) assert.ok(stretchedMs(mix.inputs[0]) > 30_000, "the repeats add to the outgoing track");
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("keeps both tracks of a cut in the audition, waveforms and all", { skip: !usable }, async () => {
        const dir = mkdtempSync(path.join(tmpdir(), "transitions-"));
        try {
            // 48 kHz sources are where one combined render stalled or lost the incoming track.
            for (const [ext, seconds] of [["mp3", 110], ["flac", 201], ["m4a", 30], ["m4a", 74]]) {
                const source = path.join(dir, `${seconds}.${ext}`);
                execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", `anoisesrc=d=${seconds}:r=48000`, "-ac", "2", source]);
                const mix = planDjMix({
                    tracks: [{ durationMs: seconds * 1000 }, { durationMs: seconds * 1000 }],
                    requestedOverlapMs: 6000,
                    overlapsMs: [15],
                    moves: [{ technique: "cut", why: "" }],
                });
                const plan = joinWindow(mix, 0);
                const out = path.join(dir, "out.wav");
                const taps = [path.join(dir, "a.pcm"), path.join(dir, "b.pcm")];
                await crossfadeTrackWavs({
                    trackPaths: [source, source],
                    plan,
                    outputPath: out,
                    bassSwap: true,
                    tapPaths: taps,
                    signal: AbortSignal.timeout(20_000),
                });
                const got = (statSync(out).size - 78) / 176.4;
                assert.ok(Math.abs(got - plan.totalMs) < 100, `${ext} ${seconds}s: ${got}ms of ${plan.totalMs}ms`);
                for (const tap of taps) assert.ok(statSync(tap).size > 0);
            }
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
