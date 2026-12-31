const { describe, it } = require("node:test");
const assert = require("node:assert");

const { evenOctave } = require("../dist/audio/beatOctave");

/** A grid from stretches of [bpm, beats], with the tracker's own bar count. */
function grid(...stretches) {
    const beats = [];
    let at = 0.5;
    for (const [bpm, count] of stretches) {
        for (let i = 0; i < count; i += 1) {
            beats.push(Math.round(at * 100) / 100);
            at += 60 / bpm;
        }
    }
    return { beats, barPositions: beats.map((_, i) => (i % 4) + 1), medianBpm: 0 };
}

const bpms = (beats) => beats.slice(1).map((b, i) => 60 / (b - beats[i]));

describe("evenOctave", () => {
    it("fills in a stretch counted at half speed, keeping the bar count", () => {
        const found = evenOctave(grid([130, 128], [65, 250]));
        assert.ok(bpms(found.beats).every((bpm) => Math.abs(bpm - 130) < 5));
        assert.ok(Math.abs(found.medianBpm - 130) < 2);
        found.barPositions.slice(1).forEach((p, i) => assert.strictEqual(p, (found.barPositions[i] % 4) + 1));
    });

    it("thins a stretch counted double when double is too fast to be the beat", () => {
        const found = evenOctave(grid([96, 200], [192, 80], [96, 40]));
        assert.ok(Math.abs(found.medianBpm - 96) < 2);
        assert.ok(bpms(found.beats).filter((bpm) => bpm > 150).length <= 1);
    });

    it("leaves a slow track slow and a steady one alone", () => {
        for (const track of [grid([70, 200]), grid([128, 200]), grid([190, 200])]) {
            assert.strictEqual(evenOctave(track), track);
        }
    });

    it("does not double a slow track for a short flurry", () => {
        const track = grid([70, 200], [140, 8], [70, 100]);
        assert.strictEqual(evenOctave(track), track);
    });
});
