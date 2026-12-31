const { describe, it } = require("node:test");
const assert = require("node:assert");

const { fitFileGrid, intervalTempo, keyNotations, toJams } = require("../dist/audio/analysisExport");

/** Beats on madmom's 10 ms reporting grid, from a list of [bpm, count] stretches. */
function track(...stretches) {
    const beats = [];
    let at = 0.5;
    for (const [bpm, count] of stretches) {
        for (let i = 0; i < count; i += 1) {
            beats.push(Math.round(at * 100) / 100);
            at += 60 / bpm;
        }
    }
    return { beats, bars: beats.map((_, i) => (i % 4) + 1) };
}

/** Beat times a reader of the markers would draw, from the first downbeat on. */
function drawn(markers, count) {
    const times = [];
    markers.forEach((marker, i) => {
        const next = markers[i + 1];
        const beats = next ? marker.beats_till_next_marker : count - times.length;
        const period = next ? (next.position - marker.position) / beats : 60 / marker.bpm;
        for (let n = 0; n < beats; n += 1) times.push(marker.position + n * period);
    });
    return times;
}

const worstMs = (beats, markers) =>
    Math.max(...drawn(markers, beats.length).map((t, i) => Math.abs(t - beats[i]) * 1000));

describe("fitFileGrid", () => {
    it("gives a steady track a single terminal marker", () => {
        const { beats, bars } = track([128, 600]);
        const grid = fitFileGrid(beats, bars);
        assert.strictEqual(grid.markers.length, 1);
        assert.ok(Math.abs(grid.bpm - 128) < 0.01);
        assert.ok(worstMs(beats, grid.markers) <= 25);
    });

    it("adds a marker where the tempo changes, on a downbeat", () => {
        const { beats, bars } = track([120, 256], [124, 384]);
        const grid = fitFileGrid(beats, bars);
        assert.ok(grid.markers.length >= 2);
        for (const marker of grid.markers.slice(0, -1)) assert.strictEqual(marker.beats_till_next_marker % 4, 0);
        assert.ok(worstMs(beats, grid.markers) <= 25);
        assert.ok(Math.abs(grid.bpm - 124) < 0.1, "tempo of the longest stretch");
    });

    it("starts the grid on the first downbeat", () => {
        const { beats } = track([128, 200]);
        const bars = beats.map((_, i) => ((i + 2) % 4) + 1);
        const [marker] = fitFileGrid(beats, bars).markers;
        assert.ok(Math.abs(marker.position - beats[2]) < 0.02);
    });

    it("does not reject a track for one noisy anchor beat", () => {
        const { beats, bars } = track([120, 256], [124, 384]);
        const noisy = beats.map((b, i) => (i === 0 ? b + 0.022 : i % 3 === 1 ? b - 0.012 : b));
        const grid = fitFileGrid(noisy, bars);
        assert.ok(grid, "a grid exists within tolerance");
        assert.ok(worstMs(noisy, grid.markers) <= 25);
        for (const marker of grid.markers.slice(0, -1)) assert.strictEqual(marker.beats_till_next_marker % 4, 0);
        assert.ok(grid.markers[0].position >= 0);
    });

    it("refuses a gap in the tracked beats", () => {
        const { beats, bars } = track([128, 400]);
        const gappy = beats.map((b, i) => (i < 200 ? b : b + 7.3));
        assert.strictEqual(fitFileGrid(gappy, bars), null);
    });

    it("refuses beats too loose to follow", () => {
        const { beats, bars } = track([128, 400]);
        const loose = beats.map((b, i) => b + (i % 2 ? 0.06 : -0.06));
        assert.strictEqual(fitFileGrid(loose, bars), null);
    });
});

describe("toJams", () => {
    const { beats, bars } = track([128, 200]);
    const stored = {
        itemId: "abc",
        analyzerVersion: "v1",
        analyzedAt: "2026-12-30T00:00:00.000Z",
        beats,
        barPositions: bars,
        beatsPerBar: 4,
        medianBpm: 128,
        key: "G# minor",
        beatLoudness: beats.map(() => 1),
        durationSec: 95,
    };

    it("carries path, tempo, key, beats and markers with provenance", () => {
        const record = toJams(stored, "/media/music/a.mp3");
        assert.strictEqual(record.file_metadata.identifiers.path, "/media/music/a.mp3");
        const by = Object.fromEntries(record.annotations.map((a) => [a.namespace, a]));
        assert.strictEqual(by.tempo.data[0].confidence, 1, "JAMS tempo needs a number");
        assert.strictEqual(by.key_mode.data[0].value, "G#:minor");
        assert.strictEqual(by.key_mode.sandbox.tkey, "G#m");
        assert.strictEqual(by.beat.data.length, 200);
        assert.strictEqual(by.beat.sandbox.serato_beatgrid.markers.length, 1);
        assert.strictEqual(by.tempo.annotation_metadata.version, "v1");
        assert.strictEqual(by.tempo.sandbox.analyzed_at, stored.analyzedAt);
    });

    it("keeps tempo and key, without beats, when the grid fails", () => {
        const gappy = beats.map((b, i) => (i < 100 ? b : b + 7.3));
        const record = toJams({ ...stored, beats: gappy }, "/x");
        assert.deepStrictEqual(record.annotations.map((a) => a.namespace), ["tempo", "key_mode"]);
        const [{ value, confidence }] = record.annotations[0].data;
        assert.ok(Math.abs(value - 128) < 0.1, `tempo ${value}`);
        assert.ok(confidence > 0.9 && confidence < 1);
    });

    it("leaves out what it cannot read", () => {
        const scattered = beats.map((_, i) => i * 0.5 + [0, 0.2, 0.25][i % 3]);
        assert.strictEqual(intervalTempo(scattered), null);
        const keyed = toJams({ ...stored, beats: scattered }, "/x");
        assert.deepStrictEqual(keyed.annotations.map((a) => a.namespace), ["key_mode"]);
        assert.strictEqual(toJams({ ...stored, beats: scattered, key: "" }, "/x"), null);
        assert.ok(!toJams({ ...stored, key: "" }, "/x").annotations.some((a) => a.namespace === "key_mode"));
        assert.strictEqual(keyNotations("unknown"), null);
    });
});

describe("toJams section maps", () => {
    const { beats, bars } = track([128, 200]);
    const grid = {
        itemId: "abc", analyzerVersion: "v1", analyzedAt: "2026-12-30T00:00:00.000Z",
        beats, barPositions: bars, beatsPerBar: 4, key: "A minor", durationSec: 95, medianBpm: 128,
    };

    it("adds the map under the model that wrote it", () => {
        const map = { model: "songformer", version: "r1", sections: [{ start: 0, end: 12, label: "intro" }] };
        const found = toJams(grid, "/m/a.mp3", map).annotations.find((a) => a.namespace === "segment_open");
        assert.strictEqual(found.annotation_metadata.annotation_tools, "songformer");
        assert.strictEqual(found.annotation_metadata.version, "r1");
        assert.deepStrictEqual(found.data, [{ time: 0, duration: 12, value: "intro", confidence: null }]);
    });

    it("says nothing about sections without a map", () => {
        assert.ok(!toJams(grid, "/m/a.mp3").annotations.some((a) => a.namespace === "segment_open"));
    });
});

describe("toJams cue points", () => {
    const { beats, bars } = track([128, 400]);
    const grid = {
        itemId: "abc", analyzerVersion: "v1", analyzedAt: "2026-12-30T00:00:00.000Z",
        beats, barPositions: bars, beatsPerBar: 4, key: "A minor", durationSec: 190, medianBpm: 128,
    };
    const map = {
        model: "scale", version: "r1",
        sections: [
            { start: 0, end: 30, label: "intro" },
            { start: 30, end: 90, label: "chorus" },
            { start: 90, end: 150, label: "verse" },
            { start: 150, end: 190, label: "outro" },
        ],
    };

    it("marks mix in, drop and mix out on downbeats, under the map's model", () => {
        const found = toJams(grid, "/m/a.mp3", map).annotations.find((a) => a.namespace === "tag_open");
        assert.strictEqual(found.annotation_metadata.annotation_tools, "scale");
        assert.deepStrictEqual(found.data.map((c) => c.value), ["mix in", "drop", "mix out"]);
        for (const cue of found.data) assert.strictEqual(grid.barPositions[beats.indexOf(cue.time)], 1);
        assert.ok(Math.abs(found.data[1].time - 30) < 2 && Math.abs(found.data[2].time - 150) < 2);
    });
});

describe("toJams tempo in doubt", () => {
    it("writes no tempo or grid for a slow reading with a stretch at double speed", () => {
        const { beats, bars } = track([65, 300], [130, 24]);
        const grid = {
            itemId: "abc", analyzerVersion: "v1", analyzedAt: "2026-12-30T00:00:00.000Z",
            beats, barPositions: bars, beatsPerBar: 4, key: "A minor", durationSec: 290, medianBpm: 65,
        };
        const names = toJams(grid, "/m/a.mp3").annotations.map((a) => a.namespace);
        assert.deepStrictEqual(names, ["key_mode"]);
    });
});
