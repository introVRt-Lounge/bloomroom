const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { runRetention } = require("../dist/request/retention");
const { MovieRequestStore } = require("../dist/request/requestStore");
const WatchTogetherManager = require("../dist/watchTogether/sessionManager").default;
const WatchTogetherStore = require("../dist/watchTogether/sessionStore").default;

const DAY = 24 * 60 * 60 * 1000;
const ALICE = "111111111111111111";
const BOB = "222222222222222222";

function setup() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "retention-"));
    const store = new MovieRequestStore(path.join(dir, "movies.json"));
    WatchTogetherManager.init(new WatchTogetherStore(path.join(dir, "watch.json")));
    const add = (discordUserId, status = "queued") => {
        const row = store.add({ tmdbId: 1, title: "T", year: null, discordUserId, radarrId: null, status });
        store.addMessage(row.id, `m-${row.id}`);
        return row;
    };
    const watch = (discordId) =>
        WatchTogetherManager.createSession({
            itemId: "i", mediaKind: "proxy", title: "T", ttlMs: DAY, createdByDiscordId: discordId,
        }).session;
    return { dir, store, add, watch, forgetDir: path.join(dir, "forget") };
}

describe("retention", () => {
    it("keeps open requests for 180 days and fulfilled ones for 30", async () => {
        const { store, add, forgetDir } = setup();
        const open = add(ALICE);
        const done = add(ALICE, "notified");
        const deleted = [];
        const run = (days) =>
            runRetention({
                stores: [store], forgetDir, nowMs: Date.now() + days * DAY,
                deleteMessage: async (id) => deleted.push(id),
            });
        await run(29);
        assert.equal(store.all().length, 2);
        await run(31);
        assert.deepEqual(store.all().map((r) => r.id), [open.id]);
        assert.deepEqual(deleted, [`m-${done.id}`]);
        await run(181);
        assert.equal(store.all().length, 0);
    });

    it("removes a Watch Together record a week after it ends", async () => {
        const { watch, forgetDir } = setup();
        const session = watch(ALICE);
        const run = (days) =>
            runRetention({ stores: [], forgetDir, deleteMessage: null, nowMs: Date.now() + days * DAY });
        await run(7);
        assert.ok(WatchTogetherManager.getSession(session.id));
        await run(9);
        assert.equal(WatchTogetherManager.getSession(session.id), undefined);
    });

    it("forgets one member and nobody else", async () => {
        const { store, add, watch, forgetDir } = setup();
        add(ALICE);
        const kept = add(BOB);
        const mine = watch(ALICE);
        const theirs = watch(BOB);
        fs.mkdirSync(forgetDir);
        fs.writeFileSync(path.join(forgetDir, ALICE), "");
        await runRetention({ stores: [store], forgetDir, deleteMessage: async () => {} });
        assert.deepEqual(store.all().map((r) => r.id), [kept.id]);
        assert.equal(WatchTogetherManager.getSession(mine.id), undefined);
        assert.ok(WatchTogetherManager.getSession(theirs.id));
        assert.deepEqual(fs.readdirSync(forgetDir), []);
    });

    it("keeps the record and the note when a message cannot be removed", async () => {
        const { store, add, forgetDir } = setup();
        add(ALICE);
        fs.mkdirSync(forgetDir);
        fs.writeFileSync(path.join(forgetDir, ALICE), "");
        const fail = async () => { throw new Error("Discord is down"); };
        await runRetention({ stores: [store], forgetDir, deleteMessage: fail });
        assert.equal(store.all().length, 1);
        assert.deepEqual(fs.readdirSync(forgetDir), [ALICE]);
    });
});
