const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { trackArtistName, mapAlbumTrack } = require("../dist/jellyfin/albumCatalog");
const { sameArtist } = require("../dist/audio/djSetOrder");
const { repairEntryArtists } = require("../dist/audio/listenLedger");

describe("track artist (#279)", () => {
    it("takes the track's own artist over the album artist", () => {
        const track = mapAlbumTrack({ Id: "t", AlbumArtist: "Various Artists", Artists: ["Tomcraft"] });
        assert.equal(track.artist, "Tomcraft");
        assert.equal(trackArtistName({ Artists: ["A", "B"] }), "A, B");
    });

    it("falls back to a real album artist, never to Various Artists", () => {
        assert.equal(trackArtistName({ AlbumArtist: "Enya", Artists: [] }), "Enya");
        assert.equal(trackArtistName({ AlbumArtist: "Various Artists" }), null);
        assert.equal(trackArtistName({ AlbumArtist: "Various Artists", Artists: ["Various Artists"] }), null);
    });

    it("counts a collaboration for each artist in the same-artist rule", () => {
        assert.equal(sameArtist({ artist: "Tomcraft, Moby" }, { artist: "moby" }), true);
        assert.equal(sameArtist({ artist: "Tomcraft" }, { artist: "Moby" }), false);
        assert.equal(sameArtist({ artist: null }, { artist: null }), false);
    });

    it("corrects a tape recorded with the album artist", () => {
        const bad = { itemId: "t", name: "Loneliness", artist: "Various Artists" };
        const entry = { kind: "cart", label: "old", requested: [bad], recorded: [bad], skipped: [] };
        const fixed = repairEntryArtists(entry, () => "Tomcraft");
        assert.equal(fixed.recorded[0].artist, "Tomcraft");
        assert.equal(fixed.label, "Mix cart: Tomcraft - Loneliness");
        assert.equal(repairEntryArtists(fixed, () => "Tomcraft"), null);
    });
});
