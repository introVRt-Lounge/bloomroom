const test = require("node:test");
const assert = require("node:assert/strict");

const { camelotCode, compatibleKeys, keyRelation } = require("../dist/audio/camelot");
const { bridgeSong, critiqueMix, fixMix } = require("../dist/audio/mixBuddy");

/** A steady grid long enough to cue and fit. */
function report(bpm, key) {
    const period = 60 / bpm;
    const beats = Array.from({ length: Math.floor(200 / period) }, (_, i) => 0.5 + i * period);
    return {
        itemId: "x",
        analyzerVersion: "test",
        analyzedAt: "2026-01-01T00:00:00Z",
        beats,
        barPositions: beats.map((_, i) => (i % 4) + 1),
        beatsPerBar: 4,
        medianBpm: bpm,
        key,
        beatLoudness: beats.map(() => 1),
        durationSec: 200,
    };
}

const track = (itemId, bpm, key, extra = {}) => ({
    itemId,
    name: `song ${itemId}`,
    artist: `artist ${itemId}`,
    report: report(bpm, key),
    ...extra,
});

function library(rows) {
    const byId = new Map(rows.map(([id, bpm, key]) => [id, track(id, bpm, key)]));
    const pool = rows.map(([itemId, medianBpm, key]) => ({
        itemId, medianBpm, key, name: `song ${itemId}`, artist: `artist ${itemId}`,
    }));
    return { pool, load: (c) => byId.get(c.itemId) };
}

test("names keys on the wheel and lists what mixes with one", () => {
    assert.equal(camelotCode("A minor"), "8A");
    assert.equal(camelotCode("C major"), "8B");
    assert.deepEqual(compatibleKeys("A minor").map((k) => k.code), ["8A", "8B", "7A", "9A"]);
    assert.equal(keyRelation("A minor", "D# minor"), "clash");
    assert.equal(keyRelation("A minor", ""), null);
});

test("calls a clashing join a clash and a matching one smooth", () => {
    const good = critiqueMix([track("a", 126, "A minor"), track("b", 127, "C major")]);
    assert.equal(good.joins[0].verdict, "smooth");
    assert.equal(good.score, 100);
    const bad = critiqueMix([track("a", 126, "A minor"), track("b", 127, "D# minor")]);
    assert.equal(bad.joins[0].verdict, "clash");
    assert.equal(bad.score, 0);
});

test("reports the track the bake would drop for its tempo", () => {
    const c = critiqueMix([track("a", 124, "A minor"), track("b", 126, "A minor"), track("c", 170, "A minor")]);
    assert.deepEqual(c.dropped.map((d) => d.itemId), ["c"]);
    assert.ok(!c.order.includes("c"));
});

test("swaps the unpinned clashing track and says why", () => {
    const { pool, load } = library([["new", 126, "E minor"], ["wrong", 126, "D# minor"]]);
    const fix = fixMix(
        [track("a", 126, "A minor", { pinned: true }), track("b", 126, "D# minor")],
        pool, load,
    );
    assert.deepEqual(fix.swaps.map((s) => [s.outId, s.inId]), [["b", "new"]]);
    assert.match(fix.swaps[0].reason, /key/);
    assert.equal(fix.critique.score, 100);
});

test("flags clashing pinned tracks and leaves them alone", () => {
    const { pool, load } = library([["new", 126, "E minor"]]);
    const fix = fixMix(
        [track("a", 126, "A minor", { pinned: true }), track("b", 126, "D# minor", { pinned: true })],
        pool, load,
    );
    assert.equal(fix.swaps.length, 0);
    assert.deepEqual(fix.tracks.map((t) => t.itemId).sort(), ["a", "b"]);
    assert.equal(fix.pinnedProblems.length, 1);
});

test("pressing again on a clean cart brings fresh tracks and keeps pins", () => {
    const { pool, load } = library([["n1", 126, "A minor"], ["n2", 126, "C major"]]);
    const cart = [track("a", 126, "A minor", { pinned: true }), track("b", 126, "A minor")];
    const first = fixMix(cart, pool, load, { random: () => 0 });
    assert.equal(first.swaps.length, 1);
    const second = fixMix(first.tracks, pool, load, { random: () => 0, seen: ["b"] });
    assert.equal(second.swaps.length, 1);
    assert.notEqual(second.swaps[0].inId, first.swaps[0].inId);
    assert.ok(second.tracks.some((t) => t.itemId === "a"));
});

test("tries the other side of a clash when nothing fits in the blamed slot", () => {
    // No key sits beside both F# major and A minor, so C major's slot cannot be filled.
    const { pool, load } = library([["new", 126, "E minor"]]);
    const fix = fixMix(
        [track("a", 126, "F# major"), track("b", 126, "C major"), track("c", 126, "A minor")],
        pool, load, { keepOrder: true },
    );
    assert.deepEqual(fix.swaps.map((s) => [s.outId, s.inId]), [["a", "new"]]);
    assert.equal(fix.critique.score, 100);
});

test("says how long each track is likely to play, and what to do about a drop", () => {
    const c = critiqueMix([track("a", 124, "A minor"), track("b", 126, "A minor"), track("c", 170, "A minor")]);
    assert.ok(c.playMs.a > 0 && c.playMs.a <= 200_000);
    assert.equal(c.playMs.c, undefined);
    assert.match(c.dropped[0].advice, /170 BPM/);
});

test("drops a second version and a vanished track, as the bake does", () => {
    const c = critiqueMix([
        track("a", 126, "A minor", { song: "s" }),
        track("b", 126, "A minor", { song: "s" }),
        { itemId: "gone", name: null, artist: null, report: null, missing: true },
    ]);
    assert.deepEqual(c.order, ["a"]);
    assert.deepEqual(c.dropped.map((d) => d.itemId).sort(), ["b", "gone"]);
});

test("names the figure that is missing from a join", () => {
    const c = critiqueMix([track("a", 126, "A minor"), track("b", null, "A minor")]);
    assert.equal(c.joins[0].verdict, "unknown");
    assert.deepEqual(c.joins[0].gaps, ["no tempo for song b"]);
});

test("a clash one semitone would fix says so, and is still judged a clash", () => {
    const { joins } = critiqueMix([track("a", 128, "A minor"), track("b", 128, "A# minor")], { keepOrder: true });
    assert.equal(joins[0].verdict, "clash");
    assert.match(joins[0].advice, /Key shift when you bake: song b plays one semitone down/);
});

test("an asked-for swap changes only that track, and never to another version of its song", () => {
    const { pool, load } = library([
        ["version", 126, "A minor"],
        ["other", 126, "A minor"],
    ]);
    pool[0].name = "song b";
    const cart = [track("a", 126, "A minor"), track("b", 126, "A minor", { pinned: true }), track("c", 126, "D# minor")];
    const fix = fixMix(cart, pool, load, { replace: "b", random: () => 0 });
    assert.deepEqual(fix.swaps.map((s) => [s.outId, s.inId]), [["b", "other"]]);
    assert.deepEqual(fix.tracks.map((t) => t.itemId), ["a", "other", "c"]);
});

test("finds a bridge that mixes with both sides, and none when nothing does", () => {
    const { pool, load } = library([
        ["fights", 126, "D# minor"],
        ["bridge", 126, "E minor"],
    ]);
    const cart = [track("a", 126, "A minor"), track("b", 126, "B minor")];
    assert.equal(bridgeSong(cart, "a", pool, load, { random: () => 0 }).itemId, "bridge");
    assert.equal(bridgeSong(cart, "a", pool, load, { seen: ["bridge"] }), null);
    assert.equal(bridgeSong(cart, "b", pool, load), null);
});
