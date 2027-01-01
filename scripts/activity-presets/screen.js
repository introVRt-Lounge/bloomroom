// Draw every converted preset and record how it behaves. Resumes where it stopped.
const fs = require("fs");
const http = require("http");
const path = require("path");
const { chromium } = require("../../node_modules/@playwright/test");

const [dir, out, shard = "0", shards = "1"] = process.argv.slice(2);
const names = JSON.parse(fs.readFileSync(path.join(dir, "names.json")));
const files = {
    "/screen.html": path.join(__dirname, "screen.html"),
    "/butterchurn.min.js": path.join(__dirname, "node_modules/butterchurn/dist/butterchurn.min.js"),
};
// The Activity's own rule: no JavaScript eval, WebAssembly only.
const policy = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'";

(async () => {
    const server = http.createServer((req, res) => {
        const file = files[req.url];
        if (!file) return res.writeHead(404).end();
        res.writeHead(200, { "content-type": file.endsWith(".js") ? "text/javascript" : "text/html", "content-security-policy": policy });
        fs.createReadStream(file).pipe(res);
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=gl-egl", "--ignore-gpu-blocklist"] });
    let page;
    const fresh = async () => {
        await page?.close().catch(() => {});
        page = await browser.newPage();
        await page.goto(`http://127.0.0.1:${server.address().port}/screen.html`);
        await page.waitForFunction(() => window.ready);
    };
    const run = async (fn, preset) => {
        try {
            return await Promise.race([
                page.evaluate(([f, p]) => window[f](p), [fn, preset]),
                new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 15000)),
            ]);
        } catch (e) {
            await fresh();
            return { failed: String(e.message).slice(0, 120) };
        }
    };
    const seen = new Set(
        fs.existsSync(out) ? fs.readFileSync(out, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).i) : [],
    );
    await fresh();
    let count = 0;
    for (let i = Number(shard); i < names.length; i += Number(shards)) {
        const file = path.join(dir, `${i}.json`);
        if (seen.has(i) || !fs.existsSync(file)) continue;
        if (++count % 25 === 0) await fresh();
        const preset = JSON.parse(fs.readFileSync(file));
        const result = await run("screen_", preset);
        if (!result.failed && !result.badShader) {
            // A fresh page: a preset must not inherit the last one's picture.
            await fresh();
            const lit = await run("lit_", preset);
            result.lit = typeof lit === "number" ? lit : 0;
        }
        fs.appendFileSync(out, JSON.stringify({ i, ...result }) + "\n");
    }
    await browser.close();
    server.close();
})();
