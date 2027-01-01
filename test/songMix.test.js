const test = require("node:test");
const assert = require("node:assert");
const { buildSongMix, songMixPool, titleKey } = require("../dist/audio/songMix");

const row = (itemId, over = {}) => ({
    itemId,
    name: `Song ${itemId}`,
    artist: `Artist ${itemId}`,
    albumId: null,
    year: 2000,
    runtimeTicks: 240 * 10_000_000,
    genres: ["House"],
    artistMbid: null,
    song: itemId,
    favorite: false,
    ...over,
});

// Each track plays three minutes; the incoming id says how its join is judged.
const plan = async (ids) => ({
    totalMs: ids.length * 180_000,
    tracks: ids.map((itemId) => ({ itemId })),
    joins: ids.slice(1).map((id) => ({ verdict: id.startsWith("bad") ? "clash" : "smooth" })),
});

const deps = (rows, over = {}) => ({
    rows,
    facts: new Map(rows.map((r) => [r.itemId, { bpm: 124, key: "A minor" }])),
    similar: [],
    favourites: new Map(),
    plan,
    ...over,
});

const ids = (mix) => mix.tracks.map((t) => t.itemId);
const many = (n) => Array.from({ length: n }, (_, i) => row(`t${i}`));

test("the seed opens the mix and it stops near half an hour", async () => {
    const mix = await buildSongMix("seed", deps([row("seed"), ...many(30)]));
    assert.strictEqual(mix.tracks[0].itemId, "seed");
    assert.strictEqual(mix.totalMs, 30 * 60_000);
    assert.strictEqual(mix.reachedTarget, true);
});

test("no song appears twice, whatever the version is called", async () => {
    const rows = [
        row("seed", { name: "Dreamer", song: "dreamer" }),
        row("edit", { name: "Dreamer (Radio Edit)" }),
        row("grouped", { song: "dreamer" }),
        row("a", { name: "Other" }),
        row("b", { name: "Other - 2011 Remaster" }),
    ];
    const got = ids(await buildSongMix("seed", deps(rows)));
    assert.deepStrictEqual(got.slice(0, 1), ["seed"]);
    assert.strictEqual(got.length, 2);
    assert.strictEqual(titleKey("Other - 2011 Remaster"), "other");
});

test("one artist is not the whole mix, and an unreachable tempo stays out", async () => {
    const rows = [
        row("seed", { artist: "Solo" }),
        ...["s1", "s2", "s3"].map((id) => row(id, { artist: "Solo" })),
        row("fast"),
    ];
    const over = deps(rows);
    over.facts.set("fast", { bpm: 171, key: "A minor" });
    const got = ids(await buildSongMix("seed", over));
    assert.strictEqual(got.length, 2);
    assert.ok(!got.includes("fast"));
});

test("a risky join is passed over while there is a better one", async () => {
    const rows = [row("seed"), row("bad1", { favorite: true }), row("good")];
    const mix = await buildSongMix("seed", deps(rows));
    assert.strictEqual(mix.tracks[1].itemId, "good");
});

test("a seed with no genre, year or analysis still gets a mix", async () => {
    const bare = row("seed", { genres: [], year: null });
    const over = deps([bare, ...many(20)]);
    over.facts.delete("seed");
    const mix = await buildSongMix("seed", over);
    assert.ok(mix.tracks.length >= 10);
});

test("Christmas records stay out unless the seed is one", async () => {
    const rows = [row("seed"), row("xmas", { genres: ["House", "Christmas Music"] }), row("good")];
    assert.ok(!ids(await buildSongMix("seed", deps(rows))).includes("xmas"));
    assert.ok(ids(await buildSongMix("xmas", deps(rows))).includes("seed"));
});

test("with enough of the seed's genre, other genres stay out", async () => {
    const other = row("rock", { genres: ["Rock"], artistMbid: "m1" });
    const house = Array.from({ length: 60 }, (_, i) => row(`t${i}`));
    const similar = [{ mbid: "m1", name: "Artist rock", score: 1 }];
    const pool = songMixPool(row("seed"), deps([row("seed"), other, ...house], { similar }));
    assert.ok(!pool.some((entry) => entry.row.itemId === "rock"));
});

test("a long track that would overshoot is passed over for a short one", async () => {
    const rows = [row("seed"), ...many(8), row("long", { favorite: true }), row("short")];
    const uneven = async (list) => ({
        ...(await plan(list)),
        totalMs: list.reduce((sum, id) => sum + (id === "long" ? 900_000 : 180_000), 0),
    });
    const mix = await buildSongMix("seed", deps(rows, { plan: uneven, targetMs: 9 * 60_000 }));
    assert.strictEqual(mix.totalMs, 9 * 60_000);
    assert.ok(!ids(mix).includes("long"));
});

test("a seed the index does not hold makes nothing", async () => {
    assert.strictEqual(await buildSongMix("gone", deps(many(3))), null);
});
