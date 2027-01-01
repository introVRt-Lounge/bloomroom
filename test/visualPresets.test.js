const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const root = path.join(__dirname, "..");
const { count } = require("../client/activity/visual-presets.json");
const lines = zlib.gunzipSync(fs.readFileSync(path.join(root, "client/activity/presets.jsonl.gz"))).toString().trim().split("\n");

test("every visual preset is there once, as many as the page counts, and needs no eval", () => {
    const presets = lines.map((line) => JSON.parse(line));
    assert.equal(presets.length, count);
    assert.equal(new Set(presets.map((p) => p.name)).size, count);
    for (const preset of presets) {
        // Without these Butterchurn would fall back to building JavaScript.
        assert.equal(typeof preset.init_eqs_eel, "string", preset.name);
        assert.equal(typeof preset.frame_eqs_eel, "string", preset.name);
    }
});

test("the build puts each preset where the page asks for it", () => {
    const built = path.join(root, "dist/activity/presets");
    assert.equal(fs.readdirSync(built).length, count);
    assert.equal(fs.readFileSync(path.join(built, `${count - 1}.json`), "utf8"), lines[count - 1]);
});
