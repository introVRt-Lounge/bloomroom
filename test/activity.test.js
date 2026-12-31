const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

const { createActivity, IDLE_MS } = require("../dist/webserver/activity");

const nothing = { bakes: 0, watchers: 0 };

function request(activity, path, { method = "GET", status = 200 } = {}) {
    const res = Object.assign(new EventEmitter(), { statusCode: status });
    activity.track({ method, path }, res, () => {});
    return () => res.emit("close");
}

describe("when may the app be restarted (#302)", () => {
    it("is idle at boot, busy during a request and for a while after", () => {
        let clock = 0;
        const activity = createActivity(() => clock);
        assert.equal(activity.busyReason(nothing), null);
        const done = request(activity, "/listen/cart/mixbuddy", { method: "POST" });
        assert.match(activity.busyReason(nothing), /in progress/);
        done();
        assert.match(activity.busyReason(nothing), /used 0 s ago/);
        clock = IDLE_MS;
        assert.equal(activity.busyReason(nothing), null);
    });

    it("ignores health checks, background polls and refused requests", () => {
        const activity = createActivity(() => 0);
        for (const path of ["/", "/healthz", "/busy", "/config", "/assets/index.js", "/api/album-requests"]) {
            request(activity, path)();
        }
        request(activity, "/wp-login.php", { status: 404 })();
        assert.equal(activity.busyReason(nothing), null);
    });

    it("counts someone sending an album request", () => {
        const activity = createActivity(() => 0);
        request(activity, "/api/album-requests", { method: "POST" })();
        assert.notEqual(activity.busyReason(nothing), null);
    });

    it("is busy while a bake runs or a watch party is connected", () => {
        const activity = createActivity(() => 0);
        assert.match(activity.busyReason({ bakes: 1, watchers: 0 }), /bake/);
        assert.match(activity.busyReason({ bakes: 0, watchers: 2 }), /watch-together/);
    });
});
