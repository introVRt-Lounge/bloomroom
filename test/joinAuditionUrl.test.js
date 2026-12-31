const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { writeFile, rm } = require("node:fs/promises");

const { rewriteUrlHostToIp } = require("../dist/util/ffmpegUrl");
const { renderAudition } = require("../dist/audio/joinAudition");
const { joinFailureReason } = require("../dist/audio/joinFailure");

describe("URLs handed to ffmpeg (#327)", () => {
    it("gives the join mixer an address, not a Compose name", async () => {
        let paths;
        const file = await renderAudition({
            itemIds: ["a", "b"],
            window: { marker: Date.now() },
            bassSwap: false,
            sourceUrl: (id) => `http://localhost:8096/Audio/${id}/stream?api_key=secret`,
            render: async (opts) => {
                paths = opts.trackPaths;
                await writeFile(opts.outputPath, "wav");
            },
        });
        await rm(file, { force: true });
        assert.equal(paths.length, 2);
        for (const url of paths) assert.match(url, /^http:\/\/(127\.0\.0\.1|\[::1\]):8096\/Audio\//);
    });

    it("leaves https names alone, so certificates still match", async () => {
        const url = "https://localhost/Audio/a/stream";
        assert.equal(await rewriteUrlHostToIp(url), url);
    });

    it("says why in words, without the URL or key", () => {
        assert.equal(
            joinFailureReason(new Error("[tcp] Failed to resolve hostname jellyfin: System error")),
            "The mixer could not reach the media server.",
        );
        const odd = joinFailureReason(new Error("boom at http://jellyfin:8096/x?api_key=secret"));
        assert.match(odd, /^The mixer stopped with an error: /);
        assert.doesNotMatch(odd, /jellyfin|secret/);
    });
});
