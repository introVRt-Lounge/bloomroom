const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { sectionMarks } = require("../dist/audio/sectionMarks");

describe("section jump marks", () => {
    it("offers where each section starts, skipping silence and repeats", () => {
        const at = (start, label) => ({ start, label });
        assert.deepEqual(
            sectionMarks([at(0, "silence"), at(1, "intro"), at(12, "verse"), at(35, "chorus"), at(48, "chorus"), at(60, "verse"), at(90, "end")]),
            [at(1, "intro"), at(12, "verse"), at(35, "chorus"), at(60, "verse")],
        );
        assert.deepEqual(sectionMarks([]), []);
    });
});
