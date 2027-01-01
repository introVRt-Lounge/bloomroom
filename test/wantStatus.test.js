const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { albumWant, movieWant } = require("../dist/request/wantStatus");
const { queueEtaLabel } = require("../dist/request/lidarrQueue");

const album = { id: 7, ready: false, monitored: true, artistMonitored: true, trackFiles: 0, tracks: 7 };
const lidarr = (over, extra = {}) => ({
    getById: async () => (over === null ? null : { ...album, ...over }),
    getByForeignAlbumId: async () => null,
    queueSnapshot: async () => [],
    readyTwin: async () => false,
    ...extra,
});
const row = { lidarrId: 7, foreignAlbumId: "x" };
const track = { ...row, track: { title: "Song", artist: "Band", seconds: 400 } };

describe("where an album request stands", () => {
    it("is gone once the album is removed or unmonitored", async () => {
        assert.deepEqual(await albumWant(row, lidarr(null)), { state: "gone" });
        assert.deepEqual(await albumWant(row, lidarr({ monitored: false })), { state: "gone" });
    });

    it("never says queued without a queue entry", async () => {
        assert.equal((await albumWant(row, lidarr({}))).eta, "wanted, not found yet");
        assert.equal((await albumWant(row, lidarr({ trackFiles: 3 }))).eta, "3 of 7 tracks in");
    });

    it("reports the download", async () => {
        const busy = lidarr({ monitored: false }, { queueSnapshot: async () => [{ albumId: 7, eta: "5m left" }] });
        assert.equal((await albumWant(row, busy)).eta, "5m left");
        assert.equal(queueEtaLabel({ trackedDownloadState: "importBlocked" }), "downloaded, waiting to import");
    });

    it("is ready when it arrived on another release", async () => {
        assert.equal((await albumWant(row, lidarr({}, { readyTwin: async () => true }))).state, "ready");
        assert.equal((await albumWant(track, lidarr({}), async () => true)).state, "ready");
    });

    it("gives no verdict when Lidarr does not answer", async () => {
        const down = lidarr({}, { getById: async () => Promise.reject(new Error("timeout")) });
        await assert.rejects(albumWant(row, down));
    });
});

describe("where a movie request stands", () => {
    const radarr = (movie) => ({ getByTmdbId: async () => movie, queueSnapshot: async () => [] });

    it("follows Radarr", async () => {
        assert.equal((await movieWant({ tmdbId: 1 }, radarr(null))).state, "gone");
        assert.equal((await movieWant({ tmdbId: 1 }, radarr({ id: 2, monitored: false }))).state, "gone");
        assert.equal((await movieWant({ tmdbId: 1 }, radarr({ id: 2, released: false }))).eta, "not released yet");
    });
});
