const test = require("node:test");
const assert = require("node:assert/strict");

const { parseBpmRanges, factMatches, withFacts } = require("../dist/audio/mixFilters");
const { keyRelation } = require("../dist/audio/camelot");

test("reads open and closed tempo ranges and ignores junk", () => {
    assert.deepEqual(parseBpmRanges("-90,120-128,160-,x,-"), [[0, 90], [120, 128], [160, Infinity]]);
});

test("matches tempo from the start of a range up to its end, and key from the set", () => {
    const fact = { bpm: 128, key: "A minor", camelot: "8A" };
    assert.equal(factMatches(fact, [[120, 128]], null), false);
    assert.equal(factMatches(fact, [[128, 133]], new Set(["A minor"])), true);
    assert.equal(factMatches(fact, [], new Set(["C minor"])), false);
    assert.equal(factMatches({ bpm: null, key: null, camelot: null }, [[0, Infinity]], null), false);
});

test("adds tempo and key from facts the caller already holds, without reading the store", () => {
    const facts = new Map([["a", { bpm: 124, key: "A minor", camelot: "8A" }]]);
    const [known, unknown] = withFacts([{ itemId: "a" }, { itemId: "b" }], "A minor", facts);
    assert.equal(known.bpm, 124);
    assert.equal(known.keyRelation, keyRelation("A minor", "A minor"));
    assert.equal(unknown.bpm, null);
});
