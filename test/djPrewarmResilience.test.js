// A missing track must not look like a dead analyser ring (run after `npx tsc`).
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

process.env.JELLYFIN_HOST = process.env.JELLYFIN_HOST || "http://jellyfin.invalid:8096";
process.env.JELLYFIN_DEVICE_ID = "jellyfin-vrchat-unit-test";

const { MissingTrackError } = require("../dist/audio/djPrewarm");

describe("a missing track is not a dead ring", () => {
    it("is a distinct error type, so the pass can tell them apart", () => {
        // The whole point: a 404 from the media server says nothing about the
        // analysers. A contiguous block of moved files was repeatedly killing a
        // bulk pass whose ring was entirely healthy.
        const e = new MissingTrackError("download failed (404)");
        assert.ok(e instanceof MissingTrackError);
        assert.ok(e instanceof Error, "still an Error, so existing handlers work");
        assert.match(e.message, /404/);
    });

    it("an analyser failure stays an ordinary Error", () => {
        // Only the download path raises MissingTrackError; an analyser that
        // returns 500 must still count toward giving up.
        const e = new Error("analyser failed (500)");
        assert.equal(e instanceof MissingTrackError, false);
    });
});
