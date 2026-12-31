const test = require("node:test");
const assert = require("node:assert/strict");

const { renewedTtlMs } = require("../dist/jellyfin/proxy/streamTtl");

const HOUR = 3_600_000;

test("extends a link to a full day from now, up to the ceiling for a new one", () => {
    assert.deepEqual(renewedTtlMs(20 * HOUR, 24 * HOUR, {}), { ttlMs: 44 * HOUR, extended: true });
    assert.deepEqual(renewedTtlMs(719 * HOUR, 720 * HOUR, {}), null);
    assert.equal(renewedTtlMs(700 * HOUR, 701 * HOUR, {}).ttlMs, 720 * HOUR);
});

test("a link that already has a day left gains nothing", () => {
    assert.equal(renewedTtlMs(0, 24 * HOUR, {}), null);
    assert.equal(renewedTtlMs(HOUR, 168 * HOUR, {}), null);
});
