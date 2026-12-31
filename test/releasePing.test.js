const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");

const script = path.join(__dirname, "..", "scripts", "discord-release-ping.sh");

/** Runs the ping against a local fake webhook and returns what it received. */
async function ping(tag) {
    const posts = [];
    const server = http.createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
            posts.push(JSON.parse(body));
            res.end();
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const notes = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vj-ping-")), "notes.md");
    fs.writeFileSync(notes, "## 1.1.0\n\n* scrub previews ([abc](https://x/y))\n");
    try {
        await promisify(execFile)(script, [tag, "https://example/rel", notes], {
            env: { ...process.env, DISCORD_RELEASE_WEBHOOK: `http://127.0.0.1:${server.address().port}/hook` },
        });
    } finally {
        server.close();
    }
    return posts;
}

describe("Discord release ping", () => {
    it("announces major and minor releases", async () => {
        for (const tag of ["v1.0.0", "v1.1.0", "v2.0.0", "v1.10.0"]) {
            const [post, ...extra] = await ping(tag);
            assert.equal(extra.length, 0);
            assert.equal(post.embeds[0].title, `VRChat Jellyfin ${tag}`);
            assert.equal(post.embeds[0].description, "* scrub previews");
            assert.deepEqual(post.allowed_mentions, { parse: [] });
            assert.equal(post.username, undefined);
        }
    });

    it("stays quiet for patch releases", async () => {
        for (const tag of ["v1.0.1", "v1.1.10", "v2.3.4"]) {
            assert.deepEqual(await ping(tag), []);
        }
    });
});
