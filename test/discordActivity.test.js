const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const WebSocket = require("ws");
const { createActivityServer, SESSION_TTL_MS, CLOSE_SIGN_IN_AGAIN } = require("../dist/discordActivity/server");

const api = {
    exchangeCode: async (code) => (code === "bad" ? null : `token-${code}`),
    userId: async (token) => token.slice("token-".length),
    member: async (token) =>
        token === "token-outsider"
            ? null
            : { name: token.slice("token-".length), canHost: token.startsWith("token-host") },
    isInInstance: async (instanceId, userId) => userId !== "elsewhere",
};

async function start(t, { tape, now, verifyProxy } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "activity-"));
    fs.writeFileSync(path.join(dir, "index.html"), "<p>page</p>");
    fs.writeFileSync(path.join(dir, "tape.mp4"), "0123456789");
    const current = tape === undefined
        ? { id: "t1", title: "Tape", filePath: path.join(dir, "tape.mp4"), tracks: [], totalMs: 10000 }
        : tape;
    const server = createActivityServer({ clientId: "123", api, shelf: () => (current ? [current] : []), staticDir: dir, now, heartbeatMs: 20, verifyProxy });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const sockets = [];
    t.after(() => {
        sockets.forEach((ws) => ws.terminate());
        server.closeAllConnections();
        server.close();
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const signIn = (code, instanceId = "i-1") =>
        fetch(`${base}/api/session`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ code, instanceId }),
        });
    const connect = (session) => {
        const ws = new WebSocket(`${base.replace("http", "ws")}/ws/${session}`);
        sockets.push(ws);
        const inbox = [];
        const waiting = [];
        ws.on("message", (raw) => {
            const message = JSON.parse(String(raw));
            if (waiting.length) waiting.shift()(message);
            else inbox.push(message);
        });
        const next = () => inbox.length ? Promise.resolve(inbox.shift()) : new Promise((r) => waiting.push(r));
        const send = (m) => ws.send(JSON.stringify(m));
        /** Take a tape off the shelf, and leave it paused at the top. */
        const open = async (tapeId = "t1") => {
            send({ type: "tape", tapeId });
            await next();
            send({ type: "pause" });
            return next();
        };
        return { ws, next, send, open };
    };
    return { base, signIn, connect, server };
}

const sessionOf = async (response) => (await response.json()).session;

test("sign-in admits a guild member who is in the instance, and nobody else", async (t) => {
    const { signIn } = await start(t);
    assert.equal((await signIn("member")).status, 200);
    assert.equal((await signIn("bad")).status, 401);
    assert.equal((await signIn("outsider")).status, 403);
    assert.equal((await signIn("elsewhere")).status, 403);
    assert.equal((await signIn("")).status, 400);
});

test("only the listed routes exist", async (t) => {
    const { base } = await start(t);
    for (const route of ["/config", "/libraries", "/v/abc", "/listen/ledger/recent", "/busy", "/healthz", "/i/1"]) {
        assert.equal((await fetch(`${base}${route}`)).status, 404, route);
    }
    assert.deepEqual(await (await fetch(`${base}/api/config`)).json(), { clientId: "123" });
});

test("the tape needs a live session and supports ranges", async (t) => {
    let clock = 1_000_000;
    const { base, signIn } = await start(t, { now: () => clock });
    assert.equal((await fetch(`${base}/media/guessed/t1`)).status, 401);
    const session = await sessionOf(await signIn("member"));
    const part = await fetch(`${base}/media/${session}/t1`, { headers: { range: "bytes=2-4" } });
    assert.equal(part.status, 206);
    assert.equal(await part.text(), "234");
    clock += SESSION_TTL_MS + 1;
    assert.equal((await fetch(`${base}/media/${session}/t1`)).status, 401);
});

test("listeners in one instance share play, seek and pause; others do not", async (t) => {
    const { signIn, connect } = await start(t);
    const a = connect(await sessionOf(await signIn("a")));
    assert.equal((await a.next()).listeners, 1);
    await a.open();
    const b = connect(await sessionOf(await signIn("b")));
    const joined = await b.next();
    assert.equal(joined.listeners, 2);
    assert.equal(joined.state.paused, true);
    assert.equal(joined.tape.filePath, undefined, "the server path stays private");
    await a.next();

    a.send({ type: "seek", positionSec: 5 });
    assert.equal((await b.next()).state.positionSec, 5);
    await a.next();
    b.send({ type: "play", atServerMs: 1 });
    const playing = (await a.next()).state;
    assert.equal(playing.paused, false);
    assert.ok(playing.atServerMs > 1000, "the server's clock is used");

    const other = connect(await sessionOf(await signIn("c", "i-2")));
    const elsewhere = await other.next();
    assert.equal(elsewhere.listeners, 1);
    assert.equal(elsewhere.state.paused, true);
});

test("a socket without a session is told to sign in again", async (t) => {
    const { connect } = await start(t);
    const { ws } = connect("nope");
    const code = await new Promise((resolve) => ws.on("close", resolve));
    assert.equal(code, CLOSE_SIGN_IN_AGAIN);
});

test("a malformed request says nothing about the server", async (t) => {
    const { base } = await start(t);
    const bad = await fetch(`${base}/api/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
    });
    assert.equal(bad.status, 400);
    assert.equal(await bad.text(), "");
    assert.equal(await (await fetch(`${base}/media/%`)).text(), "");
});

test("a bad frame from a stranger does not take the process down", async (t) => {
    const { base } = await start(t);
    const net = require("net");
    const { port } = new URL(base);
    await new Promise((resolve) => {
        const socket = net.connect(Number(port), "127.0.0.1", () => {
            socket.write(
                "GET /ws/x HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
                    "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
            );
        });
        socket.once("data", () => socket.write(Buffer.from([0x81, 0x01, 0x61]))); // unmasked
        socket.on("close", resolve);
        socket.on("error", resolve);
        setTimeout(() => socket.destroy(), 200);
    });
    assert.equal((await fetch(`${base}/api/config`)).status, 200);
});

test("a stranger's failed sign-ins do not lock members out", async (t) => {
    const { base, signIn } = await start(t);
    const attempt = () =>
        fetch(`${base}/api/session`, {
            method: "POST",
            headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" },
            body: JSON.stringify({ code: "bad", instanceId: "i-1" }),
        });
    let last;
    for (let i = 0; i < 25; i += 1) last = await attempt();
    assert.equal(last.status, 429);
    assert.equal((await signIn("member")).status, 200);
});

test("a dropped listener comes back to the same place, and playback counts as busy", async (t) => {
    const { signIn, connect, server } = await start(t);
    const session = await sessionOf(await signIn("a"));
    const first = connect(session);
    await first.next();
    first.send({ type: "seek", positionSec: 7 });
    await first.next();
    first.send({ type: "play" });
    await first.next();
    assert.equal(server.playingListeners(), 1);
    await new Promise((resolve) => { first.ws.on("close", resolve); first.ws.close(); });
    const again = await connect(session).next();
    assert.equal(again.state.paused, true);
    assert.ok(again.state.positionSec >= 7 && again.state.positionSec < 8);
});

test("a replaced tape is announced and starts from the top", async (t) => {
    let clock = 1_000_000;
    const tape = { id: "t1", title: "One", filePath: "/nonexistent", tracks: [], totalMs: 1000 };
    const { base, signIn, connect } = await start(t, { tape, now: () => clock });
    const session = await sessionOf(await signIn("a"));
    const a = connect(session);
    await a.next();
    await a.open();
    a.send({ type: "seek", positionSec: 5 });
    await a.next();
    Object.assign(tape, { id: "t2", title: "Two" });
    clock += 3000;
    const next = await a.next();
    assert.equal(next.tape, null, "the one that was playing has left the shelf");
    assert.equal(next.state.positionSec, 0);
    assert.equal((await fetch(`${base}/media/${session}/t1`)).status, 404);
});

test("a request signed by Discord's proxy is not crowded out by strangers", async (t) => {
    const crypto = require("crypto");
    const { proxyVerifier, callerKey } = require("../dist/discordActivity/signInLimits");
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const hex = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
    const { base } = await start(t, { verifyProxy: proxyVerifier(hex, "123") });
    const post = (code, headers) =>
        fetch(`${base}/api/session`, {
            method: "POST",
            headers: { "content-type": "application/json", ...headers },
            body: JSON.stringify({ code, instanceId: "i-1" }),
        });
    const seconds = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(JSON.stringify({
        application_id: "123", user_id: "member", created_at: seconds, expires_at: seconds + 60,
    }));
    const signed = {
        "x-signature-ed25519": crypto.sign(null, payload, privateKey).toString("base64"),
        "x-signature-timestamp": String(seconds),
        "x-discord-proxy-payload": payload.toString("base64"),
    };
    let last;
    for (let i = 0; i < 70; i += 1) last = await post("bad", { "cf-connecting-ip": `203.0.113.${i}` });
    assert.equal(last.status, 429);
    assert.equal((await post("member", { "cf-connecting-ip": "198.51.100.1" })).status, 429);
    assert.equal((await post("member", signed)).status, 200);
    const forged = { ...signed, "x-signature-ed25519": Buffer.alloc(64).toString("base64") };
    assert.equal((await post("member", forged)).status, 429);
    assert.equal(callerKey("2001:db8:1:2:aaaa::1"), callerKey("2001:db8:1:2::ffff"));
});

test("the shelf lists what may be played, and only the host changes a playing tape", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shelf-"));
    fs.writeFileSync(path.join(dir, "a.mp4"), "a");
    const tape = (id) => ({ id, title: id, filePath: path.join(dir, "a.mp4"), tracks: [], totalMs: 60_000 });
    let clock = 1_000_000;
    const server = createActivityServer({ clientId: "1", api, shelf: () => [tape("one"), tape("two")], staticDir: dir, now: () => clock });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    t.after(() => {
        server.closeAllConnections();
        server.close();
        fs.rmSync(dir, { recursive: true, force: true });
    });
    assert.equal((await fetch(`${base}/api/tapes/guess`)).status, 401);
    const signIn = async (code) =>
        (await (await fetch(`${base}/api/session`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ code, instanceId: "i" }),
        })).json()).session;
    const session = await signIn("a");
    const list = await (await fetch(`${base}/api/tapes/${session}`)).text();
    assert.deepEqual(JSON.parse(list).tapes.map((x) => x.id), ["one", "two"]);
    assert.ok(!list.includes("filePath") && !list.includes(dir));
    assert.equal((await fetch(`${base}/media/${session}/three`)).status, 404);

    const ws = new WebSocket(`${base.replace("http", "ws")}/ws/${session}`);
    const inbox = [];
    ws.on("message", (raw) => inbox.push(JSON.parse(String(raw))));
    t.after(() => ws.terminate());
    const next = async () => {
        while (!inbox.length) await new Promise((r) => setTimeout(r, 5));
        return inbox.shift();
    };
    assert.equal((await next()).tape, null, "the Activity opens on the shelf");
    ws.send(JSON.stringify({ type: "tape", tapeId: "one" }));
    let room = await next();
    assert.deepEqual([room.tape.id, room.state.paused, room.canChange], ["one", false, true]);
    // No host here (there is no shared mix), so anyone may change it.
    ws.send(JSON.stringify({ type: "tape", tapeId: "two" }));
    assert.equal((await next()).tape.id, "two");
    ws.send(JSON.stringify({ type: "tape", tapeId: "nope" }));
    assert.match((await next()).text, /no longer on the shelf/);
});
