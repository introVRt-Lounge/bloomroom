const test = require("node:test");
const assert = require("node:assert");

test("client changes need docs or a stated reason", async () => {
    const { docsProblem } = await import("../scripts/ci/docs-touched.mjs");
    const client = ["client/pages/Home.tsx"];
    assert.ok(docsProblem(client));
    assert.equal(docsProblem(["src/index.ts"]), null);
    assert.equal(docsProblem([...client, "docs/guide/watch.md"]), null);
    assert.equal(docsProblem(client, "Fix\r\nNo docs needed: refactor only\r\n"), null);
    assert.equal(docsProblem(client, "", ["no-docs"]), null);
    assert.ok(docsProblem(client, "No docs needed:"));
    assert.ok(docsProblem(client, "<!--\nNo docs needed: template text\n-->"));
});
