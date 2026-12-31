const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
    ENERGY_POINTS,
    EXACT_ORDER_LIMIT,
    KEY_POINTS,
    SAME_ARTIST_PENALTY,
    SAME_SONG_PENALTY,
    TEMPO_POINTS,
    chooseSetOrder,
    describeSetOrder,
    energyScore,
    keyScore,
    orderScore,
    sameArtist,
    sameSong,
    selectIncompatibleTracks,
    stripSetOrderBakeKey,
    tempoScore,
    transitionScore,
    wantKeepOrder,
    withSetOrderBakeKey,
} = require("../dist/audio/djSetOrder");
const { composeBakeKey } = require("../dist/audio/bakeReuse");

const track = (opts = {}) => ({
    bpm: opts.bpm ?? 128,
    key: opts.key ?? "A minor",
    loudnessLufs: opts.loudnessLufs ?? -10,
    artist: opts.artist ?? "Someone",
    name: opts.name ?? "A Track",
});

describe("keyScore", () => {
    it("rates the wheel the way a DJ reads it", () => {
        assert.equal(keyScore("A minor", "A minor"), KEY_POINTS, "same position");
        assert.equal(keyScore("A minor", "C major"), KEY_POINTS, "relative major is the same position");
        assert.equal(keyScore("A minor", "E minor"), KEY_POINTS * 0.875, "one step round");
        assert.equal(keyScore("A minor", "B minor"), KEY_POINTS * 0.5, "two steps is a lift, not smooth");
        assert.equal(keyScore("A minor", "D# minor"), 0, "the tritone clashes");
    });

    it("treats an unreadable key as neutral rather than a clash", () => {
        assert.equal(keyScore(null, "A minor"), KEY_POINTS * 0.375);
        assert.equal(keyScore("A minor", "nonsense"), KEY_POINTS * 0.375);
    });
});

describe("tempoScore", () => {
    it("rewards a close tempo and refuses one past the stretch limit", () => {
        assert.equal(tempoScore(128, 128), TEMPO_POINTS);
        assert.ok(tempoScore(128, 130) > TEMPO_POINTS * 0.7, "a 1.5% step is comfortable");
        assert.equal(tempoScore(120, 150), 0, "25% apart does not mix");
    });

    it("counts half and double time as the same grid", () => {
        assert.equal(tempoScore(170, 85), TEMPO_POINTS);
        assert.equal(tempoScore(85, 170), TEMPO_POINTS);
    });

    it("stays neutral when a tempo is unknown", () => {
        assert.equal(tempoScore(null, 128), TEMPO_POINTS * 0.5);
    });
});

describe("selectIncompatibleTracks", () => {
    it("drops the track from tonight's actual pool - 142.857 BPM against six housemates at 120-130.435, all flat 0 (#242)", () => {
        const pool = [142.857, 125, 130.435, 125, 125, 120, 120].map((bpm) => ({ bpm }));
        assert.deepEqual(selectIncompatibleTracks(pool), [0]);
    });

    it("leaves a healthy pool alone", () => {
        const pool = [128, 130, 126, 124].map((bpm) => ({ bpm }));
        assert.deepEqual(selectIncompatibleTracks(pool), []);
    });

    it("does not drop two outliers that mix with each other, even if nobody else", () => {
        const pool = [128, 128, 180, 182].map((bpm) => ({ bpm }));
        assert.deepEqual(selectIncompatibleTracks(pool), []);
    });

    it("treats an unreadable tempo as neutral, not a reason to drop", () => {
        const pool = [null, 125, 130].map((bpm) => ({ bpm }));
        assert.deepEqual(selectIncompatibleTracks(pool), []);
    });
});

describe("energyScore", () => {
    it("prefers a set that builds", () => {
        const lifting = energyScore(-12, -9);
        const flat = energyScore(-10, -10);
        const dropping = energyScore(-9, -14);
        assert.ok(lifting > flat, "lifting beats flat");
        assert.ok(flat > dropping, "flat beats a drop");
        assert.equal(dropping, 0, "a 5 dB drop scores nothing");
    });

    it("stays neutral when loudness is unknown", () => {
        assert.equal(energyScore(null, -10), ENERGY_POINTS * 0.6);
    });
});

describe("repeat penalties", () => {
    it("spots the same song under a remix title", () => {
        assert.equal(sameSong(track({ name: "Mantra" }), track({ name: "Mantra (Club Mix)" })), true);
        assert.equal(sameSong(track({ name: "Mantra" }), track({ name: "Paradise" })), false);
    });

    it("spots the same artist", () => {
        assert.equal(sameArtist(track({ artist: "Miro" }), track({ artist: "miro " })), true);
        assert.equal(sameArtist(track({ artist: "" }), track({ artist: "" })), false);
    });

    it("docks both in the transition score", () => {
        const a = track({ artist: "Miro", name: "Paradise" });
        const b = track({ artist: "Miro", name: "Paradise (Remix)" });
        const clean = track({ artist: "Other", name: "Something Else" });
        assert.ok(
            transitionScore(a, clean) - transitionScore(a, b) >= SAME_SONG_PENALTY + SAME_ARTIST_PENALTY - 0.01,
        );
    });
});

describe("chooseSetOrder", () => {
    it("leaves a set that is already in a good order", () => {
        const tracks = [
            track({ key: "A minor", bpm: 128, loudnessLufs: -12 }),
            track({ key: "E minor", bpm: 129, loudnessLufs: -11, artist: "B", name: "Two" }),
            track({ key: "B minor", bpm: 130, loudnessLufs: -10, artist: "C", name: "Three" }),
        ];
        const chosen = chooseSetOrder(tracks);
        assert.equal(chosen.changed, false);
        assert.deepEqual(chosen.order, [0, 1, 2]);
        assert.match(describeSetOrder(tracks, chosen), /order kept/);
    });

    it("arranges a scrambled selection into a compatible chain", () => {
        // One chain works harmonically and by tempo: 8A -> 9A -> 10A rising.
        const tracks = [
            track({ key: "B minor", bpm: 130, loudnessLufs: -9, artist: "C", name: "Three" }),
            track({ key: "A minor", bpm: 128, loudnessLufs: -12, artist: "A", name: "One" }),
            track({ key: "E minor", bpm: 129, loudnessLufs: -11, artist: "B", name: "Two" }),
        ];
        const chosen = chooseSetOrder(tracks);
        assert.equal(chosen.changed, true);
        assert.deepEqual(chosen.order, [1, 2, 0]);
        assert.ok(chosen.scoreAfter > chosen.scoreBefore);
        assert.match(describeSetOrder(tracks, chosen), /order .*->/);
    });

    it("keeps a clashing track away from the middle of the chain", () => {
        const tracks = [
            track({ key: "A minor", bpm: 128, loudnessLufs: -12, artist: "A", name: "One" }),
            track({ key: "D# minor", bpm: 128, loudnessLufs: -11, artist: "X", name: "Clash" }),
            track({ key: "E minor", bpm: 128, loudnessLufs: -10, artist: "B", name: "Two" }),
            track({ key: "B minor", bpm: 128, loudnessLufs: -9, artist: "C", name: "Three" }),
        ];
        const chosen = chooseSetOrder(tracks);
        const position = chosen.order.indexOf(1);
        assert.ok(position === 0 || position === chosen.order.length - 1,
            `the tritone track belongs at an end, landed at ${position}`);
    });

    it("splits two tracks by the same artist", () => {
        const tracks = [
            track({ key: "A minor", artist: "Repeat", name: "One" }),
            track({ key: "A minor", artist: "Repeat", name: "Two" }),
            track({ key: "A minor", artist: "Other", name: "Three" }),
        ];
        const chosen = chooseSetOrder(tracks);
        const first = chosen.order.indexOf(0);
        const second = chosen.order.indexOf(1);
        assert.ok(Math.abs(first - second) > 1, "the repeat should not sit back to back");
    });

    it("leaves a pair alone", () => {
        const tracks = [track({ key: "A minor" }), track({ key: "D# minor", name: "Other" })];
        const chosen = chooseSetOrder(tracks);
        assert.deepEqual(chosen.order, [0, 1]);
        assert.equal(chosen.changed, false);
    });

    it("places tracks the analyser could not read without blocking the rest", () => {
        const tracks = [
            track({ key: null, bpm: null, loudnessLufs: null, artist: "A", name: "Unknown" }),
            track({ key: "A minor", bpm: 128, loudnessLufs: -12, artist: "B", name: "One" }),
            track({ key: "E minor", bpm: 129, loudnessLufs: -11, artist: "C", name: "Two" }),
            track({ key: "B minor", bpm: 130, loudnessLufs: -10, artist: "D", name: "Three" }),
        ];
        const chosen = chooseSetOrder(tracks);
        assert.equal(chosen.order.length, 4, "every track still plays");
        assert.deepEqual([...chosen.order].sort(), [0, 1, 2, 3]);
    });

    it("switches to the heuristic past the exact limit and still improves", () => {
        const keys = ["A minor", "E minor", "B minor", "F# minor", "C# minor", "G# minor"];
        const tracks = [];
        for (let i = 0; i < EXACT_ORDER_LIMIT + 3; i += 1) {
            tracks.push(track({
                key: keys[(i * 5) % keys.length],
                bpm: 128 + (i % 3),
                loudnessLufs: -14 + (i % 4),
                artist: `Artist ${i}`,
                name: `Track ${i}`,
            }));
        }
        const chosen = chooseSetOrder(tracks);
        assert.equal(chosen.exact, false);
        assert.equal(chosen.order.length, tracks.length);
        assert.deepEqual([...chosen.order].sort((a, b) => a - b), tracks.map((_, i) => i));
        assert.ok(chosen.scoreAfter >= chosen.scoreBefore);
    });

    it("never drops or repeats a track", () => {
        const tracks = [];
        for (let i = 0; i < 9; i += 1) {
            tracks.push(track({
                key: ["A minor", "D# minor", "E minor"][i % 3],
                bpm: [128, 174, 92][i % 3],
                loudnessLufs: -8 - i,
                artist: `Artist ${i % 4}`,
                name: `Track ${i}`,
            }));
        }
        const chosen = chooseSetOrder(tracks);
        assert.deepEqual([...chosen.order].sort((a, b) => a - b), tracks.map((_, i) => i));
        assert.equal(new Set(chosen.order).size, tracks.length);
    });

    it("reports a score matching the order it returned", () => {
        const tracks = [
            track({ key: "B minor", bpm: 130, artist: "C", name: "Three" }),
            track({ key: "A minor", bpm: 128, artist: "A", name: "One" }),
            track({ key: "E minor", bpm: 129, artist: "B", name: "Two" }),
        ];
        const chosen = chooseSetOrder(tracks);
        assert.equal(chosen.scoreAfter, orderScore(tracks, chosen.order));
    });
});

describe("running order bake key", () => {
    it("marks only a kept order", () => {
        assert.equal(withSetOrderBakeKey("alb1", false), "alb1");
        assert.equal(withSetOrderBakeKey("alb1", true), "alb1:ro0");
        assert.deepEqual(stripSetOrderBakeKey("alb1:ro0"), { bakeKey: "alb1", keepOrder: true });
        assert.deepEqual(stripSetOrderBakeKey("alb1"), { bakeKey: "alb1", keepOrder: false });
        assert.equal(wantKeepOrder(false), true, "reorder:false means keep the operator's order");
        assert.equal(wantKeepOrder(true), false);
        assert.equal(wantKeepOrder(undefined), false, "arranging is the default");
    });

    it("composes after the continuous suffix and only with it", () => {
        assert.equal(
            composeBakeKey("alb1", { continuous: true, keepOrder: true }),
            "alb1:xf6:bm1:cm3:ro0",
        );
        assert.equal(
            composeBakeKey("alb1", { beatmatch: true, keepOrder: true }),
            "alb1:xf6:bm1",
            "only a continuous mix arranges, so only it can keep an order",
        );
    });
});

describe("which tempo figure a running order should use", () => {
    // A beat tracker drops beats through breakdowns. Each dropped beat is a
    // discontinuity in the index-to-time mapping, so a least-squares fit over
    // the whole track tilts and reports the tempo LOW - measured at 10.2% of
    // 7,758 analysed tracks, worst case 45 BPM under. The median interval is
    // immune because a dropped beat is one long gap among hundreds.
    //
    // This is the arithmetic that justifies ordering by medianBpm rather than
    // by a fitted grid; the fitting used for joins is a different problem with
    // its own residual guard.
    const { fitBeatGrid } = require("../dist/audio/djAnalyze");

    function grid(bpm, count, dropEvery) {
        const period = 60 / bpm;
        const beats = [];
        for (let i = 0; i < count; i += 1) {
            if (dropEvery && i > 0 && i % dropEvery === 0) continue;
            beats.push(Number((i * period).toFixed(2)));
        }
        return beats;
    }

    function medianBpm(beats) {
        const d = [];
        for (let i = 1; i < beats.length; i += 1) d.push(beats[i] - beats[i - 1]);
        d.sort((a, b) => a - b);
        return 60 / d[Math.floor(d.length / 2)];
    }

    it("a whole-track fit reads a gappy grid as far slower than it is", () => {
        const beats = grid(174, 600, 7);
        const fitted = fitBeatGrid(beats);
        assert.ok(fitted, "the fit still produces a number");
        assert.ok(
            fitted.bpm < 160,
            `a 174 BPM track with dropped beats fits at ${fitted.bpm.toFixed(1)}, which is why ordering must not use it`,
        );
    });

    it("the median interval survives the same dropped beats", () => {
        // 10 ms quantisation costs a little precision at speed: a true 174
        // reads 171.4 off a grid rounded to centiseconds, and exactly 174.00
        // off an unrounded one. That residue is what makes the median wrong
        // for beat matching and harmless for ordering.
        const beats = grid(174, 600, 7);
        const got = medianBpm(beats);
        assert.ok(
            Math.abs(got - 174) < 4,
            `median reads ${got.toFixed(1)} against a true 174 - quantisation only`,
        );
    });

    it("so a fast gappy track sorts next to fast tracks, not slow ones", () => {
        const fastGappy = medianBpm(grid(174, 600, 7));
        assert.ok(
            tempoScore(fastGappy, 172) > tempoScore(fastGappy, 120),
            "the gappy 174 belongs beside 172, not beside 120",
        );
    });

    it("the fitted figure loses tempo affinity with everything", () => {
        // Worse than sorting it wrongly: 174 fits at 149, which is outside
        // the tolerance of both a fast and a slow neighbour, so the track
        // scores zero against the whole set and tempo stops influencing its
        // placement at all.
        const fitted = fitBeatGrid(grid(174, 600, 7));
        assert.equal(tempoScore(fitted.bpm, 172), 0, "no affinity with a fast neighbour");
        assert.equal(tempoScore(fitted.bpm, 120), 0, "nor with a slow one");
        assert.ok(
            tempoScore(medianBpm(grid(174, 600, 7)), 172) > 0,
            "while the median keeps the affinity that ordering exists to use",
        );
    });
});
