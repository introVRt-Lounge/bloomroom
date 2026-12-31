const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { previewSet } = require("../dist/audio/setPreview");

/** A steady grid on a 10 ms clock, long enough to cue inside. */
function report(bpm, key, seconds = 300) {
    const period = 60 / bpm;
    const beats = Array.from({ length: Math.floor(seconds / period) }, (_, i) =>
        Math.round((0.5 + i * period) * 100) / 100,
    );
    return {
        beats,
        barPositions: beats.map((_, i) => (i % 4) + 1),
        beatsPerBar: 4,
        medianBpm: bpm,
        key,
        beatLoudness: beats.map(() => 1),
        durationSec: seconds,
    };
}

const track = (itemId, bpm, key, extra = {}) => ({
    itemId,
    name: itemId,
    artist: `artist ${itemId}`,
    albumId: null,
    runtimeTicks: 300 * 10_000_000,
    report: bpm ? report(bpm, key) : null,
    loudnessLufs: -10,
    headSilenceMs: null,
    tailSilenceMs: null,
    ...extra,
});

const dj = { crossfadeMs: 6000, beatmatch: true, continuous: true, keepOrder: false };

describe("set preview", () => {
    const inputs = [
        track("a", 126, "A minor"),
        track("b", 128, "D# minor"),
        track("c", 127, "E minor"),
        track("odd", 171, "A minor"),
    ];
    const preview = previewSet(inputs, dj);

    it("keeps every picked track, and says how an unmatched one is joined (#377)", () => {
        assert.deepEqual(preview.dropped, []);
        const apart = preview.joins.filter((j) => j.technique === "echo" || j.technique === "cut");
        assert.ok(apart.length >= 1);
        for (const join of apart) {
            assert.match(join.techniqueWhy, /tempos are too far apart here/);
            assert.equal(join.bassSwap, false);
            assert.deepEqual(join.warnings.filter((w) => /drift/.test(w)), []);
        }
    });

    it("draws each track where the mix puts it, overlapping its neighbour", () => {
        assert.equal(preview.tracks.length, 4);
        preview.joins.forEach((join, i) => {
            assert.equal(join.startMs, preview.tracks[i + 1].startMs);
            assert.ok(join.overlapMs > 0);
            if (join.technique === "blend") {
                assert.equal(join.overlapBeats, 32);
                assert.equal(join.bassSwap, true);
            }
            assert.ok(Math.abs(preview.tracks[i].endMs - (join.startMs + join.overlapMs)) <= 5);
        });
        const played = preview.tracks.reduce((sum, t) => sum + t.runtimeMs, 0);
        assert.ok(preview.totalMs < played, "cues and overlaps shorten the set");
    });

    it("shows an order that plans the same way when recorded as shown", () => {
        const byId = new Map(inputs.map((t) => [t.itemId, t]));
        const again = previewSet(
            preview.tracks.map((t) => byId.get(t.itemId)),
            { ...dj, keepOrder: true },
        );
        assert.deepEqual(again.dropped, []);
        assert.equal(again.totalMs, preview.totalMs);
        assert.deepEqual(again.joins, preview.joins);
    });

    it("does not warn of drift on a half-time pair that is locked (#377)", () => {
        const half = previewSet([track("a", 126, "A minor"), track("b", 63, "A minor")], { ...dj, keepOrder: true });
        assert.deepEqual(half.joins[0].warnings, []);
    });

    it("plays the whole tracks in cart order for straight cuts", () => {
        const cut = previewSet(inputs, { crossfadeMs: 0, beatmatch: false, continuous: false, keepOrder: false });
        assert.deepEqual(cut.tracks.map((t) => t.itemId), ["a", "b", "c", "odd"]);
        assert.equal(cut.totalMs, 4 * 300_000);
        assert.ok(cut.joins.every((j) => j.verdict === "cut" && j.overlapBeats === null));
        assert.deepEqual(cut.unmeasured, []);
    });

    it("admits what it has not heard", () => {
        const some = previewSet([track("a", 126, "A minor"), track("new", null, null, { loudnessLufs: null })], dj);
        assert.deepEqual(some.unanalysed, ["new"]);
        assert.deepEqual(some.unmeasured, ["new"]);
        assert.equal(some.joins[0].verdict, "unknown");
        assert.match(some.joins[0].summary, /new has not been analysed/);
    });

    it("marks sections on the set clock and names where the mix enters and leaves", () => {
        const sections = {
            model: "test",
            version: "1",
            sections: [
                { start: 0, end: 30, label: "intro" },
                { start: 30, end: 180, label: "chorus" },
                { start: 180, end: 300, label: "outro" },
            ],
        };
        const withSections = [track("a", 126, "A minor"), track("c", 127, "E minor")];
        for (const t of withSections) t.report.sections = sections;
        const out = previewSet(withSections, dj);
        for (const t of out.tracks) {
            assert.ok(t.sections.length > 0);
            assert.ok(t.sections.every((s) => s.startMs >= t.startMs && s.endMs <= t.endMs + 1));
        }
        assert.equal(out.tracks[1].enterSection, "intro");
        assert.ok(out.tracks[0].leaveSection);
    });

    it("shows the semitone the bake will shift, and the keys as heard", () => {
        const clash = [track("a", 126, "A minor"), track("b", 126, "A# minor")];
        const plain = previewSet(clash, { ...dj, keepOrder: true });
        const shifted = previewSet(clash, { ...dj, keepOrder: true, keyShift: true });
        assert.equal(plain.joins[0].keyRelation, "clash");
        assert.equal(shifted.tracks[1].keyShift, -1);
        assert.equal(shifted.joins[0].keyRelation, "same");
    });
});
