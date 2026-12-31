const test = require("node:test");
const assert = require("node:assert/strict");

const { betterSpot } = require("../dist/audio/betterSpot");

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

test("moves the odd one out to where it stops clashing", () => {
    // "odd" fights both A minor tracks but sits happily after "bridge".
    const set = [input("a", "A minor"), input("odd", "B minor"), input("b", "A minor"), input("bridge", "E minor")];
    const spot = betterSpot(set, opts, 0);
    assert.equal(spot.itemId, "odd");
    assert.equal(spot.order[spot.order.length - 1], "odd");
    assert.equal(spot.preview.joins.filter((j) => j.verdict === "clash").length, 0);
});

test("says nothing is better when every order clashes the same", () => {
    const set = [input("a", "A minor"), input("b", "D# minor"), input("c", "A minor")];
    assert.equal(betterSpot([set[0], set[1]], opts, 0), null);
});
