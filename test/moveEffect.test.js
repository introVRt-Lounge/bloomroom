const test = require("node:test");
const assert = require("node:assert/strict");

const { moveEffect, orderStory } = require("../dist/audio/moveEffect");

const join = (fromId, toId, verdict) => ({ fromId, toId, verdict, summary: verdict });
const set = (ids, verdicts) => ({
    tracks: ids.map((itemId) => ({ itemId })),
    joins: verdicts.map((verdict, i) => join(ids[i], ids[i + 1], verdict)),
});

test("a move that adds a risky join, or leaves a track off, is worse", () => {
    const now = set(["a", "b", "c"], ["smooth", "smooth"]);
    const risky = moveEffect(now, set(["b", "a", "c"], ["smooth", "clash"]));
    assert.equal(risky.worse, true);
    assert.deepEqual(risky.joins.map((j) => `${j.fromId}${j.toId}`), ["ba", "ac"]);
    const lost = moveEffect(now, set(["b", "a"], ["smooth"]));
    assert.deepEqual([lost.worse, lost.lost], [true, ["c"]]);
});

test("a move that keeps or improves the joins goes through", () => {
    const now = set(["a", "b", "c"], ["clash", "smooth"]);
    assert.equal(moveEffect(now, set(["a", "c", "b"], ["smooth", "workable"])).worse, false);
});

test("says who chose the order, and owns up when no order can be clean", () => {
    assert.match(orderStory([join("a", "b", "smooth")], true).join(" "), /The mix chose this order.*1 smooth, 0 risky/);
    assert.match(orderStory([join("a", "b", "clash")], true).join(" "), /Even the best order has a risky join/);
    assert.match(orderStory([join("a", "b", "clash")], false).join(" "), /This is your order/);
});
