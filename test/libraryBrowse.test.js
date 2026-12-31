const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");

process.env.LISTEN_INDEX_PATH = ":memory:";

const index = require("../dist/audio/trackIndex");
const browse = require("../dist/audio/libraryBrowse");

let next = 0;
const track = (over = {}) => ({
    itemId: `t${(next += 1)}`,
    libraryId: "lib",
    name: `Song ${next}`,
    artist: "Bedrock",
    albumArtist: "Bedrock",
    album: "Beats",
    albumId: `folder-${next}`,
    genres: ["Trance"],
    year: 2000,
    runtimeTicks: 100,
    playCount: 0,
    favorite: false,
    createdAt: null,
    trackNo: 1,
    discNo: 1,
    releaseId: null,
    ...over,
});
const load = (tracks) => index.replaceLibraryTracks("lib", tracks);
const numbers = (...list) => list.map((trackNo) => ({ trackNo, discNo: 1, releaseId: null }));

describe("Listen browsing", () => {
    beforeEach(() => index.closeTrackIndex());
    after(() => index.closeTrackIndex());

    it("places a file's genre under the genre tree's top level", () => {
        assert.deepEqual(browse.genreRoots("Trance"), ["electronic"]);
        assert.deepEqual(browse.genreRoots("Rock/Pop").sort(), ["pop", "rock"]);
        assert.deepEqual(browse.genreRoots("genre"), []);
    });

    it("keeps unplaced and untagged tracks reachable", () => {
        load([track({ genres: ["Unknown"] }), track({ artist: "Nobody", albumArtist: "Nobody", genres: [] })]);
        assert.deepEqual(browse.browseGenres("lib").map((g) => g.id), ["other", "untagged"]);
    });

    it("lists an artist under each genre a tenth of their tracks carry", () => {
        const house = Array.from({ length: 18 }, () => track({ genres: ["House"] }));
        load([...house, track({ genres: ["Jazz"] }), track({ genres: ["Country"] }), track({ genres: ["Country"] }), track({ genres: ["Country"] })]);
        const genres = browse.browseArtist("lib", "bedrock").genres.map((g) => g.id);
        assert.deepEqual(genres, ["electronic", "country"]);
    });

    it("shows an album split across folders once", () => {
        load([track({ trackNo: 1 }), track({ trackNo: 2, album: "beats " })]);
        const [album, ...rest] = browse.browseArtist("lib", "bedrock").albums;
        assert.equal(rest.length, 0);
        assert.equal(album.tracks, 2);
        assert.equal(album.partial, null);
    });

    it("shows the same track filed twice as one line", () => {
        load([track({ name: "Emerald" }), track({ name: "Emerald", runtimeTicks: 200 })]);
        assert.equal(browse.browseAlbum("lib", "bedrock", "beats").list.length, 1);
    });

    it("claims a part album only where the numbers prove a gap", () => {
        assert.deepEqual(browse.missingFromAlbum(numbers(2, 5)), { have: 2, atLeast: 5 });
        assert.equal(browse.missingFromAlbum(numbers(1, 2, 3)), null);
        assert.equal(browse.missingFromAlbum(numbers(5, null)), null);
        assert.equal(
            browse.missingFromAlbum([
                { trackNo: 1, discNo: 1, releaseId: "a" },
                { trackNo: 9, discNo: 1, releaseId: "b" },
            ]),
            null,
        );
    });

    it("reads a second disc that carries on numbering as complete", () => {
        const discs = [1, 2, 3, 4].map((trackNo) => ({ trackNo, discNo: trackNo > 2 ? 2 : 1 }));
        assert.equal(browse.missingFromAlbum(discs), null);
    });

    it("files various-artist albums as compilations and links the players to them", () => {
        load([
            track(),
            track({ album: "Anthems", albumArtist: "Various Artists" }),
            track({ album: "Anthems", albumArtist: "Various Artists", artist: "Guest", trackNo: 2 }),
        ]);
        assert.deepEqual(browse.browseGenre("lib", "electronic").artists.map((a) => a.key), ["bedrock"]);
        assert.equal(browse.browseGenre("lib", "electronic").compilations, 1);
        assert.equal(browse.browseArtist("lib", "bedrock").appearsOn[0].name, "Anthems");
        assert.equal(browse.browseArtist("lib", "guest").name, "Guest");
    });

    it("sorts and letters artists without their leading article", () => {
        load(
            ["The Orb", "Underworld", "Air"].map((name) => track({ artist: name, albumArtist: name })),
        );
        const view = browse.browseGenre("lib", "electronic", "", "O");
        assert.deepEqual(view.letters, ["A", "O", "U"]);
        assert.deepEqual(view.artists.map((a) => a.name), ["The Orb"]);
    });

    it("narrows a genre by the files' own genre", () => {
        load([track({ genres: ["House"] }), track({ artist: "Tiesto", albumArtist: "Tiesto" })]);
        const view = browse.browseGenre("lib", "electronic", "house");
        assert.deepEqual(view.artists.map((a) => a.name), ["Bedrock"]);
        assert.deepEqual(view.subgenres.map((s) => s.id).sort(), ["house", "trance"]);
    });

    it("finds artists and albums by every word typed, and follows a rebuild", () => {
        load([track()]);
        assert.equal(browse.browseSearch("lib", "bed beats").albums.length, 1);
        load([track({ album: "Other" })]);
        assert.equal(browse.browseSearch("lib", "beats").albums.length, 0);
    });
});
