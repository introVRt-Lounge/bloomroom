const test = require("node:test");
const assert = require("node:assert/strict");

// The analyser module builds a Jellyfin client on import; nothing here calls it.
process.env.JELLYFIN_HOST = "http://127.0.0.1:1";
process.env.JELLYFIN_DEVICE_ID = "jellyfin-vrchat-test";
process.env.DJ_GRID_STORE_PATH = ":memory:";
process.env.LISTEN_INDEX_PATH = ":memory:";

const { listenToCart } = require("../dist/audio/mixBuddyListen");

const beats = Array.from({ length: 64 }, (_, i) => i * 0.5);
const report = {
    beats, barPositions: beats.map((_, i) => (i % 4) + 1), beatsPerBar: 4,
    medianBpm: 120, key: "A minor", beatLoudness: beats.map(() => 1), durationSec: 32,
};
const id = (n) => `${n}`.repeat(32);

test("reports each real step, stores the result, and says why one failed", async () => {
    const events = [];
    const run = () =>
        listenToCart([id(1), id(2), id(3)], {
            lookup: async () => [
                { itemId: id(1), name: "one", artist: null, runtimeTicks: 1 },
                { itemId: id(2), name: "two", artist: null, runtimeTicks: 2 },
            ],
            emit: (e) => events.push(e),
            hosts: async () => ["http://ring"],
            analyse: async (_base, itemId, onListening) => {
                onListening();
                return itemId === id(1) ? report : null;
            },
        });
    const stages = (itemId) => events.filter((e) => e.itemId === itemId).map((e) => e.stage);

    await run();
    assert.deepEqual(stages(id(1)), ["waiting", "fetching", "listening", "heard"]);
    assert.deepEqual(stages(id(2)), ["waiting", "fetching", "listening", "failed"]);
    assert.deepEqual(stages(id(3)), ["failed"]);

    events.length = 0;
    await run();
    assert.deepEqual(stages(id(1)), ["known"]);
});
