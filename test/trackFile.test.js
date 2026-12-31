const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const { fileMissing } = require("../dist/audio/trackFile");

test("only a 404 means the file is gone", async (t) => {
    const server = http.createServer((req, res) => res.writeHead(Number(req.url.slice(1))).end());
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal(await fileMissing(`${base}/404`), true);
    for (const status of [206, 401, 500, 503]) assert.equal(await fileMissing(`${base}/${status}`), false, String(status));
    assert.equal(await fileMissing("http://127.0.0.1:1/x"), false);
});
