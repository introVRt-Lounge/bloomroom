const test = require("node:test");
const assert = require("node:assert/strict");

const { autoFit } = require("../dist/audio/autoFit");
const { previewSet } = require("../dist/audio/setPreview");
/** A steady grid long enough to cue and fit. */
function input(itemId, key) {
    const beats = Array.from({ length: 420 }, (_, i) => 0.5 + i * (60 / 126));
    return {
        itemId, name: itemId, artist: `artist ${itemId}`, albumId: null, runtimeTicks: 2_000_000_000,
        loudnessLufs: -9, headSilenceMs: 0, tailSilenceMs: 0,
        report: {
            itemId, analyzerVersion: "test", analyzedAt: "2026-01-01T00:00:00Z", beats,
            barPositions: beats.map((_, i) => (i % 4) + 1), beatsPerBar: 4, medianBpm: 126, key,
            beatLoudness: beats.map(() => 1), durationSec: 200,
        },
    };
}

const opts = { crossfadeMs: 8000, beatmatch: true, continuous: true, keepOrder: true };

const risky = (tracks, fit) =>
    previewSet(
        fit.order.map((id) => tracks.find((t) => t.itemId === id)),
        { ...opts, joinShifts: fit.shifts },
    ).joins.filter((j) => j.verdict === "clash").length;

test("a bad key pair is made to work and no track is left out", () => {
    const set = [input("a", "A minor"), input("odd", "D# minor"), input("b", "A minor"), input("bridge", "E minor")];
    const fit = autoFit(set, opts);
    assert.deepEqual([...fit.order].sort(), ["a", "b", "bridge", "odd"]);
    assert.ok(fit.moves.length || fit.shifts.length);
    const before = previewSet(set, opts).joins.filter((j) => j.verdict === "clash").length;
    assert.ok(before > 0);
    assert.ok(risky(set, fit) < before);
});

test("a fixed track stays where it is", () => {
    const set = [input("a", "A minor"), input("odd", "D# minor"), input("b", "A minor"), input("bridge", "E minor")];
    const fit = autoFit(set, opts, new Set(["a", "odd"]));
    assert.deepEqual(fit.order.slice(0, 2), ["a", "odd"]);
});

test("a tempo nothing can reach still plays", () => {
    const slow = input("slow", "A minor");
    slow.report = { ...slow.report, medianBpm: 82, beats: slow.report.beats.map((_, i) => 0.5 + i * (60 / 82)).slice(0, 270) };
    slow.report.barPositions = slow.report.beats.map((_, i) => (i % 4) + 1);
    const set = [input("a", "A minor"), slow, input("b", "A minor")];
    const fit = autoFit(set, opts);
    // Moved to an end, it costs one rough join instead of two.
    assert.deepEqual(fit.moves.map((m) => m.itemId), ["slow"]);
    assert.equal(fit.order.length, 3);
    assert.equal(risky(set, fit), 1);
});
