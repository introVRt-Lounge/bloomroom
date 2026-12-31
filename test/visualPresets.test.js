const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const names = require("../client/activity/visual-presets.json");

test("every listed visual preset exists, once, and needs no eval", () => {
    assert.equal(new Set(names).size, names.length);
    for (const name of names) {
        const file = path.join(root, "node_modules/butterchurn-presets/presets/converted", name);
        const preset = JSON.parse(fs.readFileSync(file, "utf8"));
        // Without these Butterchurn would fall back to building JavaScript.
        assert.equal(typeof preset.init_eqs_eel, "string", name);
        assert.equal(typeof preset.frame_eqs_eel, "string", name);
    }
});

test("the build puts each preset where the page asks for it", () => {
    const built = fs.readdirSync(path.join(root, "dist/activity/presets"));
    assert.equal(built.length, names.length);
});
