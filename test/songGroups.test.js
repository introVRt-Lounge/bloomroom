const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");

process.env.LISTEN_INDEX_PATH = ":memory:";
const { songKeys, songTitle } = require("../dist/audio/songGroups");
const index = require("../dist/audio/trackIndex");
const songs = require("../dist/audio/songs");
const { saveRecordingWorks } = require("../dist/audio/songStore");
const { workOfRecording, resolveNext } = require("../dist/audio/workResolver");
const { sameSong } = require("../dist/audio/djSetOrder");

const LIB = "lib1";
const ticks = (seconds) => seconds * 10_000_000;
const work = (workId, originalId = null) => ({ workId, originalId });
const track = (itemId, name, over = {}) => ({
    itemId,
    libraryId: LIB,
    name,
    artist: "Delerium",
    artistMbid: "delerium",
    album: `album ${itemId}`,
    albumId: `a-${itemId}`,
    genres: [],
    year: 2000,
    runtimeTicks: ticks(300),
    playCount: 0,
    favorite: false,
    createdAt: null,
    recordingId: `rec-${itemId}`,
    releaseId: null,
    ...over,
});

describe("which tracks are one song", () => {
    it("groups recordings of one work whatever they are called, but not a cover", () => {
        const keys = songKeys(
            [
                track("orig", "Silence"),
                track("y2009", "Silence 2009"),
                track("cover", "Silence", { artist: "Someone Else", artistMbid: "other" }),
            ],
            new Map(["orig", "y2009", "cover"].map((id) => [`rec-${id}`, work("w1")])),
        );
        assert.equal(keys.get("orig"), keys.get("y2009"));
        assert.notEqual(keys.get("orig"), keys.get("cover"));
    });

    it("matches a track with no work on artist and title without the mix name", () => {
        const keys = songKeys(
            [
                track("orig", "Silence"),
                track("loose", "Silence (Airscape remix)", { recordingId: null, artistMbid: null }),
                track("other", "Silence Till I Come", { recordingId: null }),
            ],
            new Map([["rec-orig", work("w1")]]),
        );
        assert.equal(keys.get("loose"), keys.get("orig"));
        assert.notEqual(keys.get("other"), keys.get("orig"));
        assert.equal(songTitle("Symphony (Part 2)"), "Symphony (Part 2)");
    });

    it("follows a remix to the work of the recording it remixes", () => {
        const keys = songKeys(
            [track("orig", "Silence"), track("mix", "Quiet")],
            new Map([
                ["rec-orig", work("w1")],
                ["rec-mix", work(null, "rec-orig")],
            ]),
        );
        assert.equal(keys.get("mix"), keys.get("orig"));
    });

    it("reads MusicBrainz relations: one work, and only the forward remix link", () => {
        const found = workOfRecording({
            relations: [
                { type: "performance", work: { id: "w1" } },
                { type: "remix", direction: "backward", recording: { id: "a-remix-of-this" } },
            ],
        });
        assert.deepEqual(found, { workId: "w1", originalId: null });
        const medley = [{ type: "performance", work: { id: "w1" } }, { type: "performance", work: { id: "w2" } }];
        assert.equal(workOfRecording({ relations: medley }).workId, null);
    });

    it("answers a whole release with one lookup, then asks for a stray recording", async () => {
        const asked = [];
        const lookup = async (url) => {
            asked.push(url);
            if (url.includes("/release/")) return { media: [{ tracks: [{ recording: { id: "a", relations: [] } }] }] };
            return null;
        };
        const tried = new Set();
        assert.ok((await resolveNext({ recordingId: "b", releaseId: "r" }, tried, lookup)).has("a"));
        const second = await resolveNext({ recordingId: "b", releaseId: "r" }, tried, lookup);
        assert.deepEqual(second.get("b"), { workId: null, originalId: null });
        assert.equal(asked.length, 2);
    });
});

describe("versions in the index", () => {
    before(() => {
        index.openTrackIndex(":memory:");
        saveRecordingWorks(new Map(["orig", "tiesto", "airscape"].map((id) => [`rec-${id}`, work("w1")])));
        index.replaceLibraryTracks(LIB, [
            track("orig", "Silence", { runtimeTicks: ticks(393) }),
            track("tiesto", "Silence (Tiësto mix)", { runtimeTicks: ticks(386), album: "Euphoria" }),
            track("airscape", "Silence (Airscape remix)", { runtimeTicks: ticks(519) }),
            track("karma", "Karma"),
        ]);
    });
    after(() => index.closeTrackIndex());

    const silence = (q = "silence") => index.searchTracks({ libraryId: LIB, q })[0];

    it("lists one row per song, the longest version until there is a favourite", () => {
        assert.equal(index.searchTracks({ libraryId: LIB }).length, 2);
        assert.equal(silence().itemId, "airscape");
        assert.equal(silence().versions, 3);
    });

    it("shows the favourite, and says which version matched instead", () => {
        assert.ok(songs.setFavourite("orig"));
        assert.ok(songs.setFavourite("tiesto"), "a later choice replaces the earlier one");
        assert.equal(silence().itemId, "tiesto");
        assert.equal(silence().songFavourite, true);
        const found = silence("airscape");
        assert.equal(found.itemId, "tiesto");
        assert.deepEqual(found.matched, ["airscape"]);
        assert.deepEqual(
            songs.versionsOfSong("orig").filter((v) => v.songFavourite).map((v) => v.itemId),
            ["tiesto"],
        );
    });

    it("finds a song when only another version passes a filter", () => {
        const [row] = index.searchTracks({ libraryId: LIB, only: { signature: "x", ids: () => ["orig"] } });
        assert.equal(row.itemId, "tiesto");
        assert.deepEqual(row.matched, ["orig"]);
    });

    it("gives the station's picks the favourite, one per song", () => {
        const picked = songs.favouriteVersions([
            { itemId: "airscape", name: "a", artist: "Delerium", runtimeTicks: 1 },
            { itemId: "orig", name: "o", artist: "Delerium", runtimeTicks: 1 },
            { itemId: "karma", name: "k", artist: "Delerium", runtimeTicks: 1 },
        ]);
        assert.deepEqual(picked.map((t) => t.itemId), ["tiesto", "karma"]);
        assert.deepEqual(songs.oneVersionEach(["orig", "tiesto", "karma", "unknown"]), ["orig", "karma", "unknown"]);
        assert.ok(sameSong({ name: "x", song: "w" }, { name: "y", song: "w" }));
    });

    it("lets the operator split a track off and join it back", () => {
        songs.splitFromSong("airscape");
        assert.equal(silence("silence").versions, 2);
        assert.ok(songs.joinSongs("airscape", "tiesto"));
        assert.equal(silence().versions, 3);
        songs.undoCorrection("airscape");
        assert.equal(silence().versions, 3, "back to what MusicBrainz says");
    });

    it("keeps the favourite when the file moves and gets a new id", () => {
        index.replaceLibraryTracks(LIB, [
            track("orig", "Silence"),
            track("tiesto-moved", "Silence (Tiësto mix)", { recordingId: "rec-tiesto" }),
        ]);
        assert.equal(silence().itemId, "tiesto-moved");
    });
});
