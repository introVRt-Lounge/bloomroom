// Scheduling the nightly pre-warm (run after `npx tsc`).
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
    prewarmScheduleConfig,
    msUntilNext,
    startPrewarmSchedule,
    DEFAULT_PREWARM_GENRES,
} = require("../dist/audio/djPrewarmSchedule");

describe("when the nightly pre-warm runs", () => {
    it("is off unless switched on", () => {
        // A station that starts analysing someone's library the moment it
        // boots would be a rude surprise on hardware that is not ours.
        assert.equal(prewarmScheduleConfig({}).enabled, false);
        assert.equal(prewarmScheduleConfig({ DJ_PREWARM_SCHEDULE: "true" }).enabled, true);
        assert.equal(prewarmScheduleConfig({ DJ_PREWARM_SCHEDULE: "1" }).enabled, true);
        assert.equal(prewarmScheduleConfig({ DJ_PREWARM_SCHEDULE: "no" }).enabled, false);
    });

    it("defaults to 04:30 and takes an override", () => {
        const d = prewarmScheduleConfig({});
        assert.equal(d.hour, 4);
        assert.equal(d.minute, 30);
        const o = prewarmScheduleConfig({ DJ_PREWARM_AT: "02:15" });
        assert.equal(o.hour, 2);
        assert.equal(o.minute, 15);
    });

    it("falls back rather than accepting nonsense times", () => {
        for (const bad of ["25:00", "4:5", "banana", "-1:00", "04:60"]) {
            const c = prewarmScheduleConfig({ DJ_PREWARM_AT: bad });
            assert.equal(c.hour, 4, `${bad} should not be accepted`);
        }
    });

    it("defaults to the dance genres, and an empty string means the whole library", () => {
        assert.deepEqual(prewarmScheduleConfig({}).genres, DEFAULT_PREWARM_GENRES);
        assert.deepEqual(prewarmScheduleConfig({ DJ_PREWARM_GENRES: "" }).genres, []);
        assert.deepEqual(
            prewarmScheduleConfig({ DJ_PREWARM_GENRES: "techno, dub " }).genres,
            ["techno", "dub"],
        );
    });

    it("counts to the next occurrence, today or tomorrow", () => {
        const before = new Date("2026-12-29T01:00:00");
        assert.equal(msUntilNext(4, 30, before), 3.5 * 3600 * 1000);
        const after = new Date("2026-12-29T05:00:00");
        // Already past today, so tomorrow: 23h30m.
        assert.equal(msUntilNext(4, 30, after), 23.5 * 3600 * 1000);
    });

    it("treats the exact scheduled minute as tomorrow, not a double run", () => {
        const exact = new Date("2026-12-29T04:30:00");
        assert.equal(msUntilNext(4, 30, exact), 24 * 3600 * 1000);
    });

    it("does nothing at all when disabled", () => {
        let called = 0;
        const stop = startPrewarmSchedule(() => ["lib"], async () => { called += 1; },
            { enabled: false, hour: 4, minute: 30, genres: [] });
        stop();
        assert.equal(called, 0);
    });

    it("hands back a stop function that actually stops it", () => {
        const stop = startPrewarmSchedule(() => ["lib"], async () => undefined,
            { enabled: true, hour: 4, minute: 30, genres: [] });
        assert.equal(typeof stop, "function");
        stop();   // must not throw, and must leave no timer holding the process
        stop();   // idempotent
    });
});
