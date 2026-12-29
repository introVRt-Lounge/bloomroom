// Genre scoping for the pre-warm pass (run after `npx tsc`).
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");

// djPrewarm imports the Jellyfin client singleton at module load, and that
// refuses to construct without a server URL and a non-production device id.
// Scoping is pure SQL over the local index and never touches Jellyfin, but the
// import still has to succeed.
process.env.JELLYFIN_HOST = process.env.JELLYFIN_HOST || "http://jellyfin.invalid:8096";
process.env.JELLYFIN_DEVICE_ID = "jellyfin-vrchat-unit-test";

const {
    closeTrackIndex,
    openTrackIndex,
    replaceLibraryTracks,
} = require("../dist/audio/trackIndex");
const { libraryTracksForPrewarm } = require("../dist/audio/djPrewarm");

const LIB = "lib-scope";
const ticks = (s) => s * 10_000_000;
const track = (over) => ({
    itemId: "x", libraryId: LIB, name: "n", artist: "a", album: "al", albumId: "alb",
    genres: [], year: 2000, runtimeTicks: ticks(300), playCount: 0, favorite: false,
    createdAt: "2026-01-01T00:00:00.000Z", ...over,
});

before(() => {
    process.env.LISTEN_INDEX_PATH = ":memory:";
    openTrackIndex(":memory:");
    replaceLibraryTracks(LIB, [
        track({ itemId: "t1", name: "Deep One", genres: ["Deep House", "electronic"] }),
        track({ itemId: "t2", name: "Trancer", genres: ["trance"] }),
        track({ itemId: "t3", name: "Crooner", genres: ["Vocal Jazz"] }),
        track({ itemId: "t4", name: "No Tags", genres: [] }),
    ]);
});
after(() => closeTrackIndex());

describe("pre-warm genre scoping", () => {
    it("analyses the whole library when no genres are given", () => {
        assert.equal(libraryTracksForPrewarm(LIB).length, 4);
        assert.equal(libraryTracksForPrewarm(LIB, []).length, 4);
    });

    it("keeps only tracks carrying one of the wanted genres", () => {
        const rows = libraryTracksForPrewarm(LIB, ["trance", "deep house"]);
        assert.deepEqual(rows.map((r) => r.itemId).sort(), ["t1", "t2"]);
    });

    it("matches case-insensitively, because tags arrive both ways", () => {
        // Post-MusicBrainz tags are lowercase; older Lidarr-era ones are Title
        // Case, and both are live in the library at once.
        assert.equal(libraryTracksForPrewarm(LIB, ["DEEP HOUSE"])[0].itemId, "t1");
        assert.equal(libraryTracksForPrewarm(LIB, ["  Trance  "])[0].itemId, "t2");
    });

    it("counts a multi-genre track once, not once per matching genre", () => {
        const rows = libraryTracksForPrewarm(LIB, ["deep house", "electronic"]);
        assert.equal(rows.length, 1, "t1 has both genres and must appear once");
    });

    it("never returns a genreless track when scoping", () => {
        assert.equal(libraryTracksForPrewarm(LIB, ["deep house"]).some((r) => r.itemId === "t4"), false);
    });
});
