// Deleting a tape is for Discord admins only (run after `npx tsc`)
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tape-delete-"));
process.env.LISTEN_LEDGER_PATH = path.join(dir, "ledger.json");

const express = require("express");
const ledger = require("../dist/audio/listenLedger");
const ProxyManager = require("../dist/jellyfin/proxy/proxyManager").default;
const { configureAccessIdentity, resetAccessIdentityForTests } = require("../dist/request/accessIdentity");
const { registerTapeDelete } = require("../dist/webserver/tapeAdmin");

const LOUNGE = "vrchat.introvrtlounge.com";
const ROLES = "roles:1103814778616557638";
const ADMIN = "1157060872150200461";

/** What Cloudflare holds for each token; anything else is refused. */
const identities = {
    admin: { oidc_fields: { [ROLES]: ["111111111111111111", ADMIN] } },
    member: { oidc_fields: { [ROLES]: ["111111111111111111"] } },
};

let server;
let base;
test.before(async () => {
    configureAccessIdentity({ fetchIdentity: async (token) => identities[token] ?? null });
    const app = express();
    registerTapeDelete(app);
    await new Promise((done) => (server = app.listen(0, done)));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
    server.close();
    resetAccessIdentityForTests();
    fs.rmSync(dir, { recursive: true, force: true });
});

async function tape(id, proxyId) {
    const file = path.join(dir, `${id}.mp4`);
    fs.writeFileSync(file, "x");
    const proxy = proxyId ? { id: proxyId } : ProxyManager.createProxy(id, { bakedFilePath: file });
    await ledger.recordTape({
        jobId: id,
        albumId: `cart:${id}`,
        status: "ready",
        tracks: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        result: { proxyId: proxy.id, expiresAt: "2099-01-01T00:00:00.000Z" },
    });
    return { proxyId: proxy.id, file };
}

const remove = (id, token, host = LOUNGE) =>
    fetch(`${base}/listen/ledger/${id}`, {
        method: "DELETE",
        headers: { "x-forwarded-host": host, ...(token ? { "cf-access-jwt-assertion": token } : {}) },
    });

test("only an admin deletes, and never from a friend host", async () => {
    const { proxyId, file } = await tape("keep");
    // A token that merely claims the role, which Cloudflare does not know.
    const forged = `x.${Buffer.from(JSON.stringify({ custom: { [ROLES]: [ADMIN] } })).toString("base64url")}.x`;
    for (const [token, host] of [[null], ["member"], [forged], ["admin", "friendplay.heavygee.dev"]]) {
        assert.equal((await remove("keep", token, host)).status, 403, `${token} ${host ?? LOUNGE}`);
    }
    assert.ok(ledger.findTapeById("keep"));
    assert.ok(ProxyManager.getProxy(proxyId));
    assert.ok(fs.existsSync(file));
});

test("deleting takes the tape, its link, its shelf place and its recording", async () => {
    const { proxyId, file } = await tape("gone");
    await ledger.shareInDiscord("gone", true);
    assert.equal((await remove("gone", "admin")).status, 200);
    assert.equal(ledger.findTapeById("gone"), undefined);
    assert.ok(!fs.readFileSync(process.env.LISTEN_LEDGER_PATH, "utf8").includes("cart:gone"));
    assert.equal(ProxyManager.getProxy(proxyId), undefined);
    assert.ok(!fs.existsSync(file));
    assert.equal((await remove("gone", "admin")).status, 404);
});

test("a recording another tape still plays is left alone", async () => {
    const first = await tape("first");
    await tape("second", first.proxyId);
    assert.equal((await remove("second", "admin")).status, 200);
    assert.ok(ProxyManager.getProxy(first.proxyId));
    assert.ok(fs.existsSync(first.file));
});
