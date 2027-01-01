const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shelf-ledger-"));
process.env.LISTEN_LEDGER_PATH = path.join(dir, "ledger.json");
const ledger = require("../dist/audio/listenLedger");

const job = (jobId, updatedAt = "2026-01-01T00:00:00.000Z") => ({
    jobId,
    albumId: "cart:same-tracks",
    status: "ready",
    tracks: [],
    createdAt: updatedAt,
    updatedAt,
    result: { proxyId: `proxy-${jobId}`, expiresAt: "2099-01-01T00:00:00.000Z" },
});

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("a shared tape survives history, moves to a re-recording and leaves with its link", async () => {
    await ledger.recordTape(job("a"));
    await ledger.nameTape("a", "discord");
    ledger.adoptNamedTape("discord");
    assert.ok(ledger.findTapeById("a").inDiscordAt, "the tape that was playing stays");
    assert.equal(ledger.pruneEntries(ledger.listTapes(10), 0).length, 1);

    await ledger.shareInDiscord("a", false);
    ledger.adoptNamedTape("discord");
    assert.equal(ledger.findTapeById("a").inDiscordAt, null, "carried over once, not every start");

    await ledger.shareInDiscord("a", true, { t1: "Ash" });
    await ledger.recordTape(job("b", "2026-01-02T00:00:00.000Z"));
    assert.ok(ledger.findTapeById("b").inDiscordAt);
    assert.deepEqual(ledger.findTapeById("b").addedBy, { t1: "Ash" });
    assert.equal(ledger.findTapeById("a").inDiscordAt, null);

    await ledger.markRevoked("proxy-b");
    assert.equal(ledger.findTapeById("b").inDiscordAt, null);
    assert.equal(await ledger.shareInDiscord("missing", true), null);
});

test("who added what stays on the server, and goes when that person asks to be forgotten", async () => {
    const contributors = [{ name: "Ash", discordUserId: "1", role: "recorded", at: "2026-01-01T00:00:00.000Z" }];
    await ledger.recordTape({ ...job("c", "2026-01-03T00:00:00.000Z"), albumId: "cart:others", contributors });
    await ledger.shareInDiscord("c", true, { t1: "1", t2: "2" });
    const listed = ledger.listTapes(10).find((entry) => entry.id === "c");
    assert.equal(listed.addedBy, undefined);
    assert.ok(!JSON.stringify(listed.contributors).includes("discordUserId"));
    await ledger.forgetTapeContributor("1");
    assert.deepEqual(ledger.findTapeById("c").addedBy, { t2: "2" });
    assert.equal(ledger.findTapeById("c").contributors, undefined);
});
