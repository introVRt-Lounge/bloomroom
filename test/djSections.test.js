const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, writeFileSync } = require("fs");
const os = require("os");
const path = require("path");

const { parseSectionsJams, readSections, sectionCuePoints } = require("../dist/audio/djSections");
const { planDjSet, describeDjSet } = require("../dist/audio/djSetPlan");

/** 120 BPM, so a beat is 0.5 s and a bar 2 s: beat index = seconds * 2. */
function report(beats = 640) {
    return {
        beats: Array.from({ length: beats }, (_, i) => i * 0.5),
        barPositions: Array.from({ length: beats }, (_, i) => (i % 4) + 1),
        beatsPerBar: 4,
        medianBpm: 120,
        key: "A minor",
        beatLoudness: Array.from({ length: beats }, () => 1),
        durationSec: beats * 0.5,
    };
}

function sections(rows) {
    return rows.map(([start, label], i) => ({ start, label, end: rows[i + 1]?.[0] ?? 320 }));
}

const window = { minPlayableSec: 120, maxPlayableSec: 240, holds: () => true };
const song = sections([
    [0, "silence"], [1, "intro"], [32, "verse"], [64, "chorus"], [96, "verse"],
    [160, "chorus"], [192, "bridge"], [224, "chorus"], [256, "outro"],
]);

function jams(rows, ticks = "3200000000") {
    return {
        file_metadata: { identifiers: { jellyfin_item_id: "abc", jellyfin_runtime_ticks: ticks } },
        annotations: [{
            namespace: "segment_open",
            annotation_metadata: { annotation_tools: "songformer", version: "rev1" },
            data: rows.map((s) => ({ time: s.start, duration: s.end - s.start, value: s.label, confidence: null })),
        }],
    };
}

describe("section cue points (#256)", () => {
    it("enters 32 beats before the first non-intro section and leaves at the outro", () => {
        const cues = sectionCuePoints(report(), song.map((s) => (s.label === "outro" ? { ...s, start: 240 } : s)), window);
        assert.equal(cues.cueInBeat, 32);
        assert.equal(cues.dropBeat, 64);
        assert.equal(cues.cueOutBeat, 480);
    });

    it("leaves where a chorus ends when the outro is outside the window", () => {
        // The outro at 256 s would run past 240 s of play; 192 s is where a chorus ends.
        assert.equal(sectionCuePoints(report(), song, window).cueOutBeat, 384);
    });

    it("takes the latest boundary when there is no outro or chorus", () => {
        const plain = sections([[0, "intro"], [32, "inst"], [128, "inst"], [200, "bridge"]]);
        assert.equal(sectionCuePoints(report(), plain, window).cueOutBeat, 400);
    });

    it("passes over a boundary the planner's grid gate would reject", () => {
        const holds = (_in, out) => out !== 384;
        assert.notEqual(sectionCuePoints(report(), song, { ...window, holds }).cueOutBeat, 384);
        assert.equal(sectionCuePoints(report(), song, { ...window, holds: () => false }), null);
    });

    it("offers nothing when no boundary makes a playable window", () => {
        assert.equal(sectionCuePoints(report(), sections([[0, "intro"], [32, "verse"], [64, "outro"]]), window), null);
        assert.equal(sectionCuePoints(report(), sections([[0, "intro"]]), window), null);
    });
});

describe("section records (#256)", () => {
    it("reads a JAMS record and reports the model that wrote it", () => {
        const parsed = parseSectionsJams(jams(song), "3200000000");
        assert.equal(parsed.model, "songformer");
        assert.equal(parsed.version, "rev1");
        assert.deepEqual(parsed.sections.map((s) => s.label), song.map((s) => s.label));
    });

    it("ignores a record made from a file of another length", () => {
        assert.equal(parseSectionsJams(jams(song), "1"), null);
    });

    it("is a miss when the file is absent or broken", () => {
        const dir = mkdtempSync(path.join(os.tmpdir(), "sections-"));
        process.env.DJ_SECTIONS_DIR = dir;
        try {
            writeFileSync(path.join(dir, "bad.jams"), "{");
            writeFileSync(path.join(dir, "abc.jams"), JSON.stringify(jams(song)));
            assert.equal(readSections("none", "3200000000"), null);
            assert.equal(readSections("bad", "3200000000"), null);
            assert.equal(readSections("../abc", "3200000000"), null);
            assert.equal(readSections("abc", "3200000000").sections.length, song.length);
        } finally {
            delete process.env.DJ_SECTIONS_DIR;
        }
    });
});

describe("planDjSet with sections (#256)", () => {
    const record = { model: "songformer", version: "rev1", sections: song };

    it("uses sections where a track has them and cuePoints where it does not", () => {
        const plan = planDjSet([
            { ...report(), sections: record },
            { ...report(), sections: record },
            report(),
        ]);
        assert.deepEqual(plan.rows.map((r) => r.cueSource), ["songformer", "songformer", "cuePoints"]);
        assert.equal(plan.rows[1].cues.cueInBeat, 32);
        assert.equal(plan.rows[1].cues.cueOutBeat, 384);
        // Opener keeps its intro, closer keeps its outro.
        assert.equal(plan.rows[0].cues.cueInBeat, planDjSet([report(), report()]).rows[0].cues.cueInBeat);
        assert.match(describeDjSet(plan), /~songformer/);
    });
});
