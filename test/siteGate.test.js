const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const express = require("express");

const { isHiddenItem, mountSiteGates, visibleLibraries } = require("../dist/webserver/siteGate");
const { resolveSiteProfile } = require("../dist/webserver/siteProfile");

const FRIENDPLAY = "friendplay.heavygee.dev";
const LOUNGE = "vrchat.introvrtlounge.com";

const MUSIC_AND_REQUESTS = [
    "/music/keys",
    "/music/lib/albums",
    "/music/lib/search",
    "/music/songs",
    "/albums/abc",
    "/albums/jobs/j1",
    "/listen/ledger/recent",
    "/listen/cart/tracks",
    "/tracks/t1/preview",
    "/api/youtube/search",
    "/api/song-requests",
    "/api/track-versions",
    "/api/album-requests",
    "/api/movie-requests",
];
/** What a watch-only host still needs, and links that must keep playing. */
const ALWAYS = ["/libraries", "/items/x/details", "/img/x", "/v/abc", "/api/watch-together/abc", "/w/abc"];

describe("site feature gates", () => {
    let server;
    before(async () => {
        const app = express();
        mountSiteGates(app);
        app.use((_req, res) => res.json({ reached: true }));
        server = app.listen(0);
        await new Promise((resolve) => server.once("listening", resolve));
    });
    after(() => server.close());

    const status = (url, host) =>
        new Promise((resolve, reject) => {
            http.get({ port: server.address().port, path: url, headers: { host } }, (res) => {
                res.resume();
                resolve(res.statusCode);
            }).on("error", reject);
        });

    it("answers no music or request API on FriendPlay", async () => {
        for (const url of MUSIC_AND_REQUESTS) assert.equal(await status(url, FRIENDPLAY), 404, url);
    });

    it("answers them all on the Lounge", async () => {
        for (const url of MUSIC_AND_REQUESTS) assert.equal(await status(url, LOUNGE), 200, url);
    });

    it("leaves watching and made links alone on FriendPlay", async () => {
        for (const url of ALWAYS) assert.equal(await status(url, FRIENDPLAY), 200, url);
    });

    it("leaves music out of FriendPlay's library list and item details", () => {
        const libraries = [{ type: "movies" }, { type: "music" }, { type: "tvshows" }, { type: "playlists" }];
        const friendplay = resolveSiteProfile(FRIENDPLAY);
        assert.deepEqual(visibleLibraries(friendplay, libraries).map((l) => l.type), ["movies", "tvshows"]);
        assert.equal(visibleLibraries(resolveSiteProfile(LOUNGE), libraries).length, 4);
        assert.equal(isHiddenItem(friendplay, "MusicAlbum"), true);
        assert.equal(isHiddenItem(friendplay, "Movie"), false);
    });

    it("is mounted by the server ahead of the routes it covers", () => {
        const source = fs.readFileSync(path.join(__dirname, "../src/webserver/index.ts"), "utf8");
        const mounted = source.indexOf("mountSiteGates(app);");
        assert.ok(mounted > 0);
        for (const first of ["initAlbumRequests(app)", "mountYoutubeRoutes(app)", 'app.get("/music/']) {
            assert.ok(source.indexOf(first, source.indexOf("const app")) > mounted, first);
        }
        assert.match(source, /res\.json\(visibleLibraries\(/);
    });
});
