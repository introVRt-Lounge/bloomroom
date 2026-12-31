const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");

const {
    closeTrackIndex,
    ftsQuery,
    indexState,
    indexedGenres,
    openTrackIndex,
    replaceLibraryTracks,
    searchTracks,
    searchTracksPage,
    trackIndexPath,
} = require("../dist/audio/trackIndex");
const { rebuildTrackIndex, indexProgress } = require("../dist/audio/trackIndexBuild");
const { previewStartSeconds, secondsToTicks, WADSWORTH } = require("../dist/audio/trackPreview");

const { displayGenre, mergeGenreNames } = require("../dist/audio/genreName");

const LIB = "lib1";
const ticks = (seconds) => seconds * 10_000_000;

function track(over = {}) {
    return {
        itemId: "t1",
        libraryId: LIB,
        name: "Blue Monday",
        artist: "New Order",
        album: "Power, Corruption & Lies",
        albumId: "a1",
        genres: ["Synth-pop"],
        year: 1983,
        runtimeTicks: ticks(428),
        playCount: 0,
        favorite: false,
        createdAt: "2026-01-01T00:00:00.000Z",
        ...over,
    };
}

before(() => {
    process.env.LISTEN_INDEX_PATH = ":memory:";
    openTrackIndex(":memory:");
    replaceLibraryTracks(LIB, [
        track(),
        track({ itemId: "t2", name: "Love Will Tear Us Apart", artist: "Joy Division", album: "Substance", genres: ["Post-Punk"], year: 1980, playCount: 9 }),
        track({ itemId: "t3", name: "Blue Monday", artist: "New Order", album: "Singles", runtimeTicks: ticks(220), genres: ["Synth-pop"] }),
        track({ itemId: "t4", name: "Atmosphere", artist: "Joy Division", album: "Substance", genres: ["Post-Punk", "Gothic"], year: 1980, favorite: true }),
        track({ itemId: "t5", name: "Bizarre Love Triangle", artist: "New Order", album: "Brotherhood", genres: ["Synth-pop"], year: 1986, playCount: 3 }),
        track({ itemId: "other", libraryId: "lib2", name: "Blue Monday", artist: "Orgy" }),
    ].filter((row) => row.libraryId === LIB));
    replaceLibraryTracks("lib2", [track({ itemId: "other", libraryId: "lib2", name: "Blue Monday", artist: "Orgy" })]);
});

after(() => closeTrackIndex());

describe("typing into the index", () => {
    it("matches on a prefix, so results arrive mid-word", () => {
        const hits = searchTracks({ libraryId: LIB, q: "blu" });
        assert.ok(hits.length > 0, "a three-letter prefix must match");
        assert.equal(hits[0].name, "Blue Monday");
    });

    it("narrows as you keep typing rather than widening", () => {
        const two = searchTracks({ libraryId: LIB, q: "b" }).length;
        const more = searchTracks({ libraryId: LIB, q: "bizarre love" }).length;
        assert.ok(more <= two, "extra tokens must AND, not OR");
        assert.equal(searchTracks({ libraryId: LIB, q: "bizarre love" })[0].name, "Bizarre Love Triangle");
    });

    it("searches artist and album, not only title", () => {
        assert.ok(searchTracks({ libraryId: LIB, q: "joy divis" }).length >= 2);
        assert.ok(searchTracks({ libraryId: LIB, q: "brotherhood" }).some((r) => r.name === "Bizarre Love Triangle"));
    });

    it("stays inside the requested library", () => {
        const hits = searchTracks({ libraryId: LIB, q: "blue monday" });
        assert.equal(hits.some((r) => r.artist === "Orgy"), false);
        assert.equal(searchTracks({ libraryId: "lib2", q: "blue" })[0].artist, "Orgy");
    });

    it("survives punctuation a song title can carry", () => {
        // A stray quote is phrase syntax to FTS5 - unescaped it is a crash, not a search.
        for (const q of ['don"t', "ain't", "rock*", "a:b", "(parens)", "-dash"]) {
            assert.doesNotThrow(() => searchTracks({ libraryId: LIB, q }), `query broke on ${q}`);
        }
    });

    it("builds a prefix query that ANDs its tokens", () => {
        assert.equal(ftsQuery("blue monday"), '"blue"* AND "monday"*');
        assert.equal(ftsQuery("  "), null);
        assert.equal(ftsQuery('he said "no"'), '"he"* AND "said"* AND "no"*');
    });
});

describe("duplicate copies", () => {
    it("collapses the same artist and title, keeping the longest copy", () => {
        const hits = searchTracks({ libraryId: LIB, q: "blue monday" });
        const blue = hits.filter((r) => r.name === "Blue Monday");
        assert.equal(blue.length, 1, "two copies must collapse to one row");
        assert.equal(blue[0].itemId, "t1", "the 7:08 copy beats the 3:40 one");
        assert.equal(blue[0].versions, 2, "and the row says how many versions exist");
    });

    it("pages without repeating or losing a song", () => {
        const all = searchTracksPage({ libraryId: LIB, sort: "played" });
        const paged = [];
        for (let offset = 0; offset < all.total; offset += 1) {
            paged.push(...searchTracksPage({ libraryId: LIB, sort: "played", limit: 1, offset }).tracks);
        }
        assert.equal(all.total, 4, "five rows, one of them a second copy");
        assert.deepEqual(paged.map((r) => r.itemId), all.tracks.map((r) => r.itemId));
        assert.equal(searchTracksPage({ libraryId: LIB, offset: all.total }).tracks.length, 0);
    });
});

describe("genre spellings", () => {
    it("merges case and punctuation variants into one facet", () => {
        replaceLibraryTracks("lib5", [
            track({ itemId: "g1", libraryId: "lib5", name: "One", genres: ["House", "house"] }),
            track({ itemId: "g2", libraryId: "lib5", name: "Two", genres: ["house", "hip hop"] }),
            track({ itemId: "g3", libraryId: "lib5", name: "Three", genres: ["HOUSE", "Hip-Hop"] }),
        ]);
        const facet = Object.fromEntries(indexedGenres("lib5").map((g) => [g.genre, g.tracks]));
        assert.deepEqual(facet, { House: 3, "Hip-Hop": 2 });
        // A bookmarked ?genre=house still works.
        assert.equal(searchTracks({ libraryId: "lib5", genre: "house" }).length, 3);
    });

    it("picks a readable spelling", () => {
        const show = (...names) => displayGenre(names.map((name, i) => ({ name, count: names.length - i })));
        assert.equal(show("electronic", "ELECTRONIC", "Electronic"), "Electronic");
        assert.equal(show("drum and bass"), "Drum and Bass");
        assert.equal(show("Children'S Music", "children's music"), "Children's Music");
        assert.equal(show("idm", "IDM"), "IDM");
        assert.equal(show("GABBER", "gabber"), "Gabber");
        assert.deepEqual(mergeGenreNames(["House", "house", "R&B"]), ["House", "R&B"]);
    });
});

describe("facets", () => {
    it("filters by genre exactly, not by substring", () => {
        const punk = searchTracks({ libraryId: LIB, genre: "Post-Punk" });
        assert.equal(punk.length, 2);
        assert.ok(punk.every((r) => r.genres.includes("Post-Punk")));
        assert.equal(searchTracks({ libraryId: LIB, genre: "Punk" }).length, 0);
    });

    it("combines a genre filter with typed text", () => {
        const hits = searchTracks({ libraryId: LIB, q: "atmos", genre: "Gothic" });
        assert.equal(hits.length, 1);
        assert.equal(hits[0].name, "Atmosphere");
        assert.equal(searchTracks({ libraryId: LIB, q: "atmos", genre: "Synth-pop" }).length, 0);
    });

    it("counts tracks per genre so the facet can lead with the useful ones", () => {
        const genres = indexedGenres(LIB);
        const synth = genres.find((g) => g.genre === "Synth-pop");
        assert.equal(synth.tracks, 3);
        assert.ok(genres[0].tracks >= genres[genres.length - 1].tracks, "ordered by count");
    });

    it("sorts by play count and by recency on request", () => {
        assert.equal(searchTracks({ libraryId: LIB, sort: "played" })[0].name, "Love Will Tear Us Apart");
        assert.ok(searchTracks({ libraryId: LIB, sort: "recent" }).length > 0);
    });

    it("carries the signals a mix picker actually filters on", () => {
        const row = searchTracks({ libraryId: LIB, q: "atmosphere" })[0];
        assert.equal(row.favorite, true);
        assert.equal(row.year, 1980);
        assert.deepEqual(row.genres, ["Gothic", "Post-Punk"]);
    });
});

describe("rebuilding", () => {
    it("swaps the library in one transaction and records what it holds", () => {
        const state = indexState(LIB);
        assert.equal(state.status, "ready");
        assert.equal(state.trackCount, 5);
        assert.ok(state.builtAt);
    });

    it("replaces rather than accumulates, so deletions actually disappear", () => {
        replaceLibraryTracks("lib3", [track({ itemId: "x1", libraryId: "lib3", name: "Gone Soon" })]);
        assert.equal(searchTracks({ libraryId: "lib3", q: "gone" }).length, 1);
        replaceLibraryTracks("lib3", []);
        assert.equal(searchTracks({ libraryId: "lib3", q: "gone" }).length, 0);
        assert.equal(indexState("lib3").trackCount, 0);
    });

    it("pages through the source and reports progress", async () => {
        const pager = async (libraryId, onPage) => {
            onPage([{ ...track({ itemId: "p1", name: "Paged One" }), libraryId: undefined }], 0);
            onPage([{ ...track({ itemId: "p2", name: "Paged Two" }), libraryId: undefined }], 1);
            return 2;
        };
        const progress = await rebuildTrackIndex("lib4", pager);
        assert.equal(progress.running, false);
        assert.equal(indexState("lib4").trackCount, 2);
        assert.equal(searchTracks({ libraryId: "lib4", q: "paged" }).length, 2);
    });

    it("leaves a usable index behind when a rebuild fails", async () => {
        const before = indexState(LIB).trackCount;
        await assert.rejects(
            rebuildTrackIndex(LIB, async () => {
                throw new Error("Jellyfin went away");
            }),
        );
        assert.equal(indexState(LIB).trackCount, before, "the previous index must survive");
        assert.equal(indexState(LIB).status, "ready");
        assert.ok(searchTracks({ libraryId: LIB, q: "blue" }).length > 0);
    });
});

describe("preview start", () => {
    it("starts at the Wadsworth point, not at the intro", () => {
        assert.equal(WADSWORTH, 0.3);
        assert.equal(previewStartSeconds(ticks(300)), 90);
        assert.equal(previewStartSeconds(null), 0);
    });

    it("honours a scrub position and keeps it inside the track", () => {
        assert.equal(previewStartSeconds(ticks(300), "120"), 120);
        assert.equal(previewStartSeconds(ticks(300), "0"), 0);
        assert.equal(previewStartSeconds(ticks(300), "900"), 299);
        assert.equal(previewStartSeconds(ticks(300), "-5"), 0);
        assert.equal(previewStartSeconds(ticks(300), "nope"), 90);
    });

    it("asks Jellyfin to seek in whole ticks", () => {
        assert.equal(secondsToTicks(180), 1_800_000_000);
        assert.equal(Number.isInteger(secondsToTicks(12.345678912)), true);
    });
});


const fs = require("node:fs");
const path = require("node:path");
const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

describe("build-a-mix surface", () => {
    const page = read("client/pages/BuildMixPage.tsx");
    const row = require("fs").readFileSync(require("path").join(__dirname, "../client/components/SongRow.tsx"), "utf8");
    const server = read("src/webserver/index.ts");

    it("searches the local index, not Jellyfin, so typing is cheap", () => {
        assert.match(server, /app\.get\("\/music\/:libraryId\/search"/);
        assert.match(page, /\/music\/\$\{libraryId\}\/search\?/);
    });

    it("gives 828 genres a text box instead of a dropdown", () => {
        const picker = read("client/components/GenrePicker.tsx");
        assert.match(picker, /Autocomplete/);
        assert.match(picker, /\/index\/genres/);
        // Genre radio and the Build a mix filter offer the same genres from the same picker.
        assert.match(page, /<GenrePicker/);
        assert.match(read("client/components/GenreRadio.tsx"), /<GenrePicker/);
        assert.match(server, /app\.get\("\/music\/:libraryId\/index\/genres"/);
    });

    it("drives from the keyboard: arrows move, Enter adds, Ctrl+Enter auditions", () => {
        assert.match(page, /ArrowDown/);
        assert.match(page, /ArrowUp/);
        assert.match(page, /e\.ctrlKey \|\| e\.metaKey/);
        assert.match(page, /searchRef\.current\?\.focus\(\)/);
    });

    it("keeps the shortlist in the URL so Back returns to it", () => {
        assert.match(page, /useSearchParams/);
        assert.match(page, /\{ replace: true \}/);
    });

    it("auditions from the Wadsworth point", () => {
        assert.match(server, /app\.get\("\/tracks\/:trackId\/preview"/);
        assert.match(page, /\/tracks\/\$\{row\.itemId\}\/preview\?at=/);
        assert.match(server, /previewStartSeconds\(audio\.track\.runtimeTicks, req\.query\.at\)/);
    });

    it("shows the signals a picker uses, and the duplicate count", () => {
        assert.match(row, /row\.playCount/);
        assert.match(row, /row\.favorite/);
        assert.match(row, /\{count\} versions/);
        assert.match(row, /shown\.slice\(0, 2\)/);
    });

    it("treats target length as an input, not a readout", () => {
        assert.match(page, /slot-budget/);
        assert.match(page, /left, \{fits\} of these fit/);
    });

    it("serves the deep route on a hard refresh", () => {
        const { isSpaClientPath } = require("../dist/webserver/spaFallback");
        assert.equal(isSpaClientPath("/listen/abc123/mix"), true);
        assert.equal(isSpaClientPath("/music/abc123/search"), false);
        assert.match(server, /app\.get\("\/listen\/:libraryId\/mix", requireSiteFeature\("listen"\)/);
    });
});


describe("ledger rows written before the rename", () => {
    const { migrateLedgerEntry } = require("../dist/audio/listenLedger");

    /**
     * The rename changed the type and the API but not the JSON on disk, so every
     * stored row arrived without `recorded` - and the shelf read its length,
     * which threw during render and blanked the whole Listen page.
     */
    it("maps the old pressed fields onto the new names", () => {
        const legacy = {
            id: "20261223T001546Z-4a50f9db",
            bakeKey: "cart1:abc",
            kind: "cart",
            label: "Mix cart",
            requested: [{ itemId: "t1", name: "A", artist: "X" }],
            pressed: [{ itemId: "t1", name: "A", artist: "X" }],
            skipped: [],
            visualize: false,
            crossfadeMs: 0,
            proxyId: "cap1",
            pressedAt: "2026-12-23T00:15:46.000Z",
            expiresAt: null,
            status: "live",
        };
        const row = migrateLedgerEntry(legacy);
        assert.ok(Array.isArray(row.recorded), "recorded must exist after migration");
        assert.equal(row.recorded.length, 1);
        assert.equal(row.recordedAt, "2026-12-23T00:15:46.000Z");
    });

    it("never leaves the array fields undefined, whatever the row holds", () => {
        const row = migrateLedgerEntry({ id: "x" });
        assert.deepEqual(row.requested, []);
        assert.deepEqual(row.recorded, []);
        assert.deepEqual(row.skipped, []);
        assert.equal(typeof row.recordedAt, "string");
    });

    it("leaves an already-migrated row alone", () => {
        const row = migrateLedgerEntry({
            id: "y",
            recorded: [{ itemId: "t9", name: "B", artist: "Y" }],
            recordedAt: "2026-12-25T00:00:00.000Z",
        });
        assert.equal(row.recorded.length, 1);
        assert.equal(row.recordedAt, "2026-12-25T00:00:00.000Z");
    });

    it("drops junk rather than admitting a row with no id", () => {
        assert.equal(migrateLedgerEntry(null), null);
        assert.equal(migrateLedgerEntry("nope"), null);
        assert.equal(migrateLedgerEntry({ noId: true }), null);
    });
});

describe("the client is type-checked", () => {
    /**
     * The root tsconfig only includes "src", and vite strips types without
     * checking them - so `tape.pressed` on a type without that property
     * compiled, bundled, shipped, and blanked the page at render.
     */
    it("has a client tsconfig covering client/", () => {
        const cfg = read("tsconfig.client.json");
        assert.match(cfg, /"include":\s*\[\s*"client"/);
        assert.match(cfg, /"noEmit":\s*true/);
        assert.match(cfg, /"strict":\s*true/);
    });

    it("runs that check in build and test, not just on request", () => {
        const pkg = JSON.parse(read("package.json"));
        assert.match(pkg.scripts["typecheck:client"], /tsconfig\.client\.json/);
        assert.match(pkg.scripts.test, /typecheck:client/);
        assert.match(pkg.scripts.build, /typecheck:client/);
    });
});

describe("the migration actually finishes", () => {
    const { migrateLedgerEntry } = require("../dist/audio/listenLedger");

    it("drops the legacy keys instead of carrying them forward", () => {
        // persist() writes the migrated object straight back, so keeping the old
        // keys would re-save the old shape on every load - forever.
        const row = migrateLedgerEntry({
            id: "z",
            pressed: [{ itemId: "t1", name: "A", artist: "X" }],
            pressedAt: "2026-12-23T00:00:00.000Z",
        });
        assert.equal("pressed" in row, false, "legacy pressed must not survive");
        assert.equal("pressedAt" in row, false, "legacy pressedAt must not survive");
        assert.equal(row.recorded.length, 1, "but its data must");
        assert.equal(row.recordedAt, "2026-12-23T00:00:00.000Z");
    });
});

describe("index version (#279)", () => {
    it("is outdated until marked current", () => {
        const index = require("../dist/audio/trackIndex");
        index.closeTrackIndex();
        index.openTrackIndex(":memory:");
        assert.equal(index.trackIndexOutdated(), true);
        index.markTrackIndexCurrent();
        assert.equal(index.trackIndexOutdated(), false);
        index.closeTrackIndex();
    });
});
