const test = require("node:test");
const assert = require("node:assert");

const { buildOciHlsPublishConfig } = require("../dist/oci/config");
const { buildUiConfig } = require("../dist/webserver/uiConfig");
const { findReusableBake } = require("../dist/audio/bakeReuse");

const SERVICE_KEYS = ["LUMIBAKE_BIN", "LUMIBAKE_BAKE_URL", "LUMIBAKE_BAKE_URLS", "DJ_ANALYZE_URL", "DJ_ANALYZE_URLS"];

test("a room plays the whole film unless a cap is set", () => {
    assert.strictEqual(buildOciHlsPublishConfig({}).maxSeconds, 0);
    assert.strictEqual(buildOciHlsPublishConfig({ OCI_HLS_MAX_SECONDS: "90" }).maxSeconds, 90);
});

test("/config says which optional services are set up", () => {
    const saved = SERVICE_KEYS.map((key) => [key, process.env[key]]);
    try {
        for (const key of SERVICE_KEYS) delete process.env[key];
        const bare = buildUiConfig({});
        assert.strictEqual(bare.visualsEnabled, false);
        assert.strictEqual(bare.djAnalyzerEnabled, false);
        process.env.LUMIBAKE_BAKE_URL = "http://baker:8766";
        process.env.DJ_ANALYZE_URL = "http://dj-analyze:8768";
        const full = buildUiConfig({});
        assert.strictEqual(full.visualsEnabled, true);
        assert.strictEqual(full.djAnalyzerEnabled, true);
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
});

test("a cover-art fallback is not handed back for another request for visuals", () => {
    const proxy = (options) => ({ id: "a", itemId: "album:viz2", createdAt: new Date(), options });
    const painted = proxy({ bakedFilePath: "/tmp/a.mp4", visualsSkipped: false });
    const fallback = proxy({ bakedFilePath: "/tmp/a.mp4", visualsSkipped: true });
    assert.strictEqual(findReusableBake([painted], "album:viz2"), painted);
    assert.strictEqual(findReusableBake([fallback], "album:viz2"), null);
});
