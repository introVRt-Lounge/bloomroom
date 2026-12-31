const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { mkdtemp, writeFile, readFile, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const { bakeVisualMp4 } = require("../dist/audio/visualBake");

const JPEG = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);

/** A baker that holds the render open for a moment, with or without /preview.jpg. */
function fakeBaker({ preview }) {
    const asked = { bake: null, frames: [] };
    const server = http.createServer((req, res) => {
        if (req.url === "/healthz") return res.end("ok");
        if (req.url === "/preview.jpg") {
            asked.frames.push(req.headers["x-bake-id"]);
            res.statusCode = preview ? 200 : 404;
            return res.end(preview);
        }
        asked.bake = req.headers["x-bake-id"];
        req.resume();
        req.on("end", () => setTimeout(() => res.end(Buffer.alloc(64, 1)), 250));
    });
    return new Promise((resolve) =>
        server.listen(0, "127.0.0.1", () => resolve({ server, asked, url: `http://127.0.0.1:${server.address().port}` })),
    );
}

describe("live render preview", () => {
    let dir;
    const saved = { ...process.env };

    before(async () => {
        dir = await mkdtemp(path.join(os.tmpdir(), "preview-"));
        await writeFile(path.join(dir, "mix.wav"), "RIFF");
        await writeFile(path.join(dir, "list.txt"), "A|One||1\n");
    });
    after(async () => {
        process.env = saved;
        await rm(dir, { recursive: true, force: true });
    });

    async function bake(baker, frames) {
        delete process.env.LUMIBAKE_BIN;
        delete process.env.LUMIBAKE_BAKE_URL;
        process.env.LUMIBAKE_BAKE_URLS = baker.url;
        const outputPath = path.join(dir, "out.mp4");
        try {
            await bakeVisualMp4({
                audioPath: path.join(dir, "mix.wav"),
                playlistPath: path.join(dir, "list.txt"),
                outputPath,
                onFrame: (jpeg) => frames.push(jpeg),
                previewEveryMs: 20,
            });
            return (await readFile(outputPath)).length;
        } finally {
            baker.server.close();
        }
    }

    it("hands over frames of its own render while the baker works", async () => {
        const baker = await fakeBaker({ preview: JPEG });
        const frames = [];
        assert.equal(await bake(baker, frames), 64);
        assert.ok(frames.length > 0);
        assert.deepEqual(frames[0], JPEG);
        assert.ok(baker.asked.bake);
        assert.ok(baker.asked.frames.every((id) => id === baker.asked.bake));
    });

    it("bakes as before on a baker with no preview endpoint", async () => {
        const baker = await fakeBaker({ preview: null });
        const frames = [];
        assert.equal(await bake(baker, frames), 64);
        assert.equal(frames.length, 0);
    });

    it("ignores a half-written frame", async () => {
        const baker = await fakeBaker({ preview: JPEG.subarray(0, 5) });
        const frames = [];
        await bake(baker, frames);
        assert.equal(frames.length, 0);
    });
});
