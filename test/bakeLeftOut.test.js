const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { probeTrackSilence, withRetries } = require("../dist/audio/albumBake");
const { isMostlySilent } = require("../dist/audio/listenMix");

describe("a track that cannot be read (#356)", () => {
    let dir;
    before(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), "left-out-"));
    });
    after(() => fs.rmSync(dir, { recursive: true, force: true }));

    it("is an error naming the tool, not a zero-length silent track", async () => {
        const junk = path.join(dir, "junk");
        fs.writeFileSync(junk, "not audio");
        await assert.rejects(probeTrackSilence(junk), /ffprobe could not read it/);
        assert.equal(isMostlySilent({ durationSec: 0, silenceSec: 0 }), false);
    });

    it("is retried, and the last failure is the one reported", async () => {
        let calls = 0;
        const read = await withRetries(async () => {
            calls += 1;
            if (calls < 3) throw new Error(`try ${calls}`);
            return "read";
        }, { delayMs: 0 });
        assert.equal(read, "read");
        calls = 0;
        await assert.rejects(
            withRetries(async () => {
                calls += 1;
                throw new Error(`try ${calls}`);
            }, { delayMs: 0 }),
            /try 3/,
        );
    });

    it("never has silence asserted for it by the bake window or tape history", () => {
        for (const file of ["AlbumMintModal.tsx", "RecentTapesShelf.tsx"]) {
            const source = fs.readFileSync(path.join(__dirname, "../client/components", file), "utf8");
            assert.doesNotMatch(source, /\bsilence\./, file);
            assert.match(source, /\.reason|dropReasons\[/, file);
        }
    });
});
