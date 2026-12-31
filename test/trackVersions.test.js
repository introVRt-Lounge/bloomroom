const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
    baseTitle,
    primaryArtist,
    recordingQuery,
    sameSong,
    versionsFromRecordings,
    lengthMatches,
    fetchState,
} = require("../dist/request/trackVersions");

const current = { title: "Silence (radio edit)", artist: "Delerium feat. Sarah McLachlan", seconds: 386 };

const release = (id, group, extra = {}) => ({
    id,
    "track-count": extra.tracks || 4,
    date: extra.date || "2000-01-01",
    "artist-credit": extra.credit,
    "release-group": {
        id: group,
        title: extra.title || group,
        "primary-type": extra.type || "Single",
        "secondary-types": extra.secondary || [],
    },
});

const recording = (id, seconds, releases, title = "Silence", note = "Tiësto remix") => ({
    id,
    title,
    disambiguation: note,
    length: seconds * 1000,
    "artist-credit": [{ name: "Delerium", artist: { id: "d" } }],
    releases,
});

describe("track version matching", () => {
    it("strips edit labels and guests from a library title", () => {
        assert.equal(baseTitle("Silence (DJ Tiësto's remix) [edit]"), "Silence");
        assert.equal(baseTitle("Silence - Radio Edit"), "Silence");
        assert.equal(primaryArtist("Delerium feat. Sarah McLachlan"), "Delerium");
        assert.equal(primaryArtist("Above & Beyond"), "Above & Beyond");
        assert.ok(sameSong(current, { title: "Silence", artist: "Delerium" }));
        assert.ok(!sameSong(current, { title: "Silence", artist: "Portishead" }));
    });

    it("asks only for recordings clearly longer than the held copy", () => {
        assert.equal(
            recordingQuery(current.artist, current.title, current.seconds),
            'recording:"Silence" AND artist:"Delerium" AND dur:[416000 TO *]',
        );
    });

    it("leaves out DJ mixes, various-artist releases, short cuts and other songs", () => {
        const rows = versionsFromRecordings(
            [
                recording("dj", 700, [release("r1", "g1", { secondary: ["DJ-mix"] })]),
                recording("va", 700, [
                    release("r2", "g2", {
                        credit: [{ name: "Various Artists", artist: { id: "89ad4ac3-39f7-470e-963a-56509c546377" } }],
                    }),
                ]),
                recording("noted", 700, [release("r5", "g5")], "Silence", "part of “Ray’s House” DJ\u2010mix"),
                recording("short", 390, [release("r3", "g3")]),
                recording("other", 700, [release("r4", "g4")], "Silence II"),
            ],
            current,
        );
        assert.deepEqual(rows, []);
    });

    it("offers one row per version, preferring the single and its smallest edition", () => {
        const rows = versionsFromRecordings(
            [
                recording("a", 694, [release("lp", "album", { type: "Album" })]),
                recording("b", 695, [
                    release("big", "single", { tracks: 9 }),
                    release("small", "single", { tracks: 2 }),
                ]),
                recording("c", 500, [release("x", "other")], "Silence", "Sanctuary mix"),
            ],
            current,
        );
        assert.deepEqual(rows.map((r) => r.id), ["b:single", "c:other"]);
        assert.deepEqual(rows[0].releaseIds, ["small", "big"]);
    });

    it("tolerates encoder padding but not a different cut", () => {
        assert.ok(lengthMatches(697, 694));
        assert.ok(!lengthMatches(386, 694));
    });
});

describe("track fetch status", () => {
    const row = { lidarrId: 7, track: { title: "Silence", artist: "Delerium", seconds: 694, searchCommandId: 1 } };
    const lidarr = (over = {}) => ({
        queueSnapshot: async () => [],
        searchRunning: async () => false,
        getById: async () => ({ ready: false }),
        ...over,
    });
    const state = async (l, copies = []) => (await fetchState(row, l, async () => copies)).state;

    it("says plainly when nothing was found, and checks the arrived length", async () => {
        assert.equal(await state(lidarr()), "not_found");
        assert.equal(await state(lidarr({ searchRunning: async () => true })), "searching");
        assert.equal(
            await state(lidarr({ queueSnapshot: async () => [{ albumId: 7, eta: "5 min" }] })),
            "downloading",
        );
        const ready = lidarr({ getById: async () => ({ ready: true }) });
        assert.equal(await state(ready, [{ seconds: 386 }]), "imported");
        assert.equal(await state(ready, [{ seconds: 696 }]), "arrived");
    });
});

describe("finding a song the library lacks (#319)", () => {
    const { songQuery, songsFromRecordings } = require("../dist/request/trackVersions");

    it("asks for every typed word in the title or the artist", () => {
        assert.equal(
            songQuery('silence - delerium'),
            '(recording:"silence" OR artist:"silence") AND (recording:"delerium" OR artist:"delerium")' +
                " AND status:official AND NOT secondarytype:live",
        );
        assert.doesNotMatch(songQuery("silence live"), /secondarytype/);
        assert.equal(songQuery(" - "), "");
    });

    it("offers releases of that song and leaves DJ mixes out", () => {
        const found = songsFromRecordings(
            [
                recording("r1", 400, [release("a", "Mixed Up", { type: "Album", secondary: ["DJ-mix"] })]),
                recording("r2", 390, [
                    release("b", "Big Album", { type: "Album" }),
                    release("c", "The Single", { type: "Single" }),
                ]),
                recording("r3", 200, [release("d", "Other")], "Another Tune", ""),
            ],
            "silence delerium",
        );
        assert.deepEqual(found.map((v) => [v.releaseTitle, v.artist]), [["The Single", "Delerium"]]);
    });

    it("does not treat an artist's name as a song", () => {
        assert.deepEqual(songsFromRecordings([recording("r", 390, [release("a", "g")])], "delerium"), []);
    });
});
