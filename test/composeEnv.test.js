// Every setting the app reads must reach the container from the shipped compose
// files, or setting it in .env silently does nothing (#403).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");

// Set by the image or the runtime, or wrong to take from a host's .env.
const NOT_PASSED = new Set([
    "NODE_ENV",
    "JELLYFIN_IN_CONTAINER",
    "JELLYFIN_ALLOW_PROD_DEVICE",
    "WEBSERVER_PORT", // the port mapping and healthcheck expect 4000
    "LUMIBAKE_BIN", // the image has no GPU baker; use LUMIBAKE_BAKE_URLS
]);

function sources(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return sources(full);
        return full.endsWith(".ts") ? [full] : [];
    });
}

const read = new Set();
for (const file of sources(path.join(root, "src"))) {
    for (const match of fs.readFileSync(file, "utf8").matchAll(/\benv(?:\.|\(["'])([A-Z][A-Z0-9_]+)/g)) {
        read.add(match[1]);
    }
}

// Only the app service, which is the first one in each file.
function appEnvironment(file) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    const block = text.split(/^ {4}environment:\n/m)[1].split(/^ {4}\S/m)[0];
    return new Set([...block.matchAll(/^ {6}- ([A-Z][A-Z0-9_]+)/gm)].map((m) => m[1]));
}

for (const file of ["docker-compose.yml", "docker/docker-compose.prod.yml", "docker/docker-compose.local.yml"]) {
    test(`${file} passes every setting the app reads`, () => {
        const passed = appEnvironment(file);
        const missing = [...read].filter((name) => !NOT_PASSED.has(name) && !passed.has(name)).sort();
        assert.deepStrictEqual(missing, []);
    });
}
