const { describe, it } = require("node:test");
const assert = require("node:assert");

const { planKeyShifts, transposeKey, keyRelation } = require("../dist/audio/camelot");
const { composeBakeKey } = require("../dist/audio/bakeReuse");
const { buildCrossfadeFilter, planDjMix } = require("../dist/audio/crossfade");

describe("key shift (#289)", () => {
    it("moves a clashing track one semitone into a mixable key", () => {
        const [first, shift] = planKeyShifts(["A minor", "A# minor"]);
        assert.strictEqual(first, 0);
        assert.strictEqual(shift, -1);
        assert.strictEqual(keyRelation("A minor", transposeKey("A# minor", shift)), "same");
    });

    it("leaves a join that already works, or that one semitone cannot fix", () => {
        assert.deepStrictEqual(planKeyShifts(["A minor", "E minor"]), [0, 0]);
        assert.deepStrictEqual(planKeyShifts(["C major", "D# major"]), [0, 0]);
        assert.deepStrictEqual(planKeyShifts(["A minor", null, "A# minor"]), [0, 0, 0]);
    });

    it("does not start a clash with the track after", () => {
        // A# minor would fit after A minor if lowered, but F minor follows it.
        assert.deepStrictEqual(planKeyShifts(["A minor", "A# minor", "F minor"]), [0, 0, 0]);
    });

    it("judges each track against the previous one as it is played", () => {
        assert.deepStrictEqual(planKeyShifts(["A minor", "A# minor", "A minor"]), [0, -1, 0]);
    });

    it("is its own bake, and only where the analysis runs", () => {
        const shifted = composeBakeKey("alb", { beatmatch: true, keyShift: true });
        assert.ok(shifted.endsWith(":ks1"));
        assert.notStrictEqual(shifted, composeBakeKey("alb", { beatmatch: true }));
        assert.strictEqual(composeBakeKey("alb", { keyShift: true }), "alb");
    });

    it("shifts pitch with Rubber Band, leaving the other tracks untouched", () => {
        const track = { cueInMs: 0, playMs: 0, durationMs: 60_000, integratedLufs: -14 };
        const plan = planDjMix({ tracks: [track, { ...track, keyShift: -1 }], requestedOverlapMs: 8000 });
        const filter = buildCrossfadeFilter(plan.inputs, plan.overlapsMs);
        assert.strictEqual(filter.match(/rubberband/g).length, 1);
        assert.match(filter, /rubberband=pitch=0\.943874/);
    });
});
