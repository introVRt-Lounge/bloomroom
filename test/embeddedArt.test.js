const test = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

const { extractEmbeddedArt } = require("../dist/audio/embeddedArt");
const { ffmpegBinary } = require("../dist/audio/albumBake");

test("reads the picture inside a track, and answers null for one without", async (t) => {
    const dir = mkdtempSync(path.join(tmpdir(), "art-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const run = (...args) => execFileSync(ffmpegBinary(), ["-v", "error", "-y", ...args]);
    const tone = ["-f", "lavfi", "-i", "sine=duration=1"];
    const bare = path.join(dir, "bare.mp3");
    const covered = path.join(dir, "covered.mp3");
    const picture = path.join(dir, "cover.png");
    run(...tone, bare);
    run("-f", "lavfi", "-i", "color=red:s=600x600", "-frames:v", "1", picture);
    run(...tone, "-i", picture, "-map", "0:a", "-map", "1:v", "-c:v", "copy", "-disposition:v", "attached_pic", covered);

    const art = await extractEmbeddedArt(covered, 160);
    assert.deepStrictEqual([...art.subarray(0, 2)], [0xff, 0xd8], "a JPEG");
    assert.strictEqual(await extractEmbeddedArt(bare, 160), null);
});
