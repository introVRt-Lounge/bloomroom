const test = require("node:test");
const assert = require("node:assert/strict");

const { parseJoinShifts, withJoinShiftBakeKey, stripJoinShiftBakeKey } = require("../dist/audio/joinShifts");
const { composeBakeKey } = require("../dist/audio/bakeReuse");
const { planKeyShifts } = require("../dist/audio/camelot");

test("reads the posted choices, as a body or a query string, and drops junk", () => {
    const rows = [{ from: "a", to: "b", keyShift: true }, { from: "a" }, { from: "c", to: "d" }];
    assert.deepEqual(parseJoinShifts(rows), [{ from: "a", to: "b" }]);
    assert.deepEqual(parseJoinShifts(JSON.stringify(rows)), [{ from: "a", to: "b" }]);
    assert.deepEqual(parseJoinShifts("nonsense"), []);
});

test("a chosen join is part of the recording's identity, and mix-wide shift absorbs it", () => {
    const ids = ["a", "b", "c"];
    const shifts = [{ from: "b", to: "c" }, { from: "a", to: "b" }];
    const key = withJoinShiftBakeKey("cart1:a,b,c", ids, shifts);
    assert.equal(key, "cart1:a,b,c:kj0-1.1-2");
    assert.deepEqual(stripJoinShiftBakeKey(key), { bakeKey: "cart1:a,b,c", pairs: [[0, 1], [1, 2]] });

    const profile = { continuous: true, crossfadeSeconds: 8, joinShifts: { trackIds: ids, shifts } };
    assert.match(composeBakeKey("cart1:a,b,c", profile), /:kj0-1\.1-2$/);
    assert.doesNotMatch(composeBakeKey("cart1:a,b,c", { ...profile, keyShift: true }), /:kj/);
});

test("shifts only the chosen join", () => {
    const keys = ["A minor", "A# minor", "A minor", "A# minor"];
    assert.deepEqual(planKeyShifts(keys, (i) => i === 3), [0, 0, 0, -1]);
});
