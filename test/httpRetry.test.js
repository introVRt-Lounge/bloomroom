const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
    fetchJsonWithRetry,
    isRetryableStatus,
} = require("../dist/httpRetry");

function jsonResponse(status, body) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
    };
}

describe("HTTP retry for Jellyfin-not-ready catalog loads", () => {
    it("treats 502, 503, and 504 as retryable", () => {
        assert.equal(isRetryableStatus(502), true);
        assert.equal(isRetryableStatus(503), true);
        assert.equal(isRetryableStatus(504), true);
        assert.equal(isRetryableStatus(404), false);
        assert.equal(isRetryableStatus(401), false);
        assert.equal(isRetryableStatus(200), false);
    });

    it("returns JSON after transient 503s", async () => {
        let calls = 0;
        const fetchImpl = async () => {
            calls += 1;
            if (calls < 3) return jsonResponse(503, { error: "starting" });
            return jsonResponse(200, [{ name: "Music" }]);
        };
        const data = await fetchJsonWithRetry("/libraries", {
            fetchImpl,
            delayMs: 1,
            attempts: 5,
        });
        assert.equal(calls, 3);
        assert.equal(data[0].name, "Music");
    });

    it("retries a thrown network error then succeeds", async () => {
        let calls = 0;
        const fetchImpl = async () => {
            calls += 1;
            if (calls === 1) throw new Error("Failed to fetch");
            return jsonResponse(200, { ok: true });
        };
        const data = await fetchJsonWithRetry("/libraries", {
            fetchImpl,
            delayMs: 1,
            attempts: 3,
        });
        assert.equal(calls, 2);
        assert.equal(data.ok, true);
    });

    it("does not retry 404", async () => {
        let calls = 0;
        const fetchImpl = async () => {
            calls += 1;
            return jsonResponse(404, { error: "missing" });
        };
        await assert.rejects(
            () =>
                fetchJsonWithRetry("/libraries", {
                    fetchImpl,
                    delayMs: 1,
                    attempts: 5,
                }),
            /404/,
        );
        assert.equal(calls, 1);
    });

    it("gives up after the retry window", async () => {
        let calls = 0;
        const fetchImpl = async () => {
            calls += 1;
            return jsonResponse(503, { error: "starting" });
        };
        await assert.rejects(
            () =>
                fetchJsonWithRetry("/libraries", {
                    fetchImpl,
                    delayMs: 1,
                    attempts: 3,
                }),
            /503/,
        );
        assert.equal(calls, 3);
    });
});

describe("apiFetch says why, and waits out a restart (#302)", () => {
    const { apiFetch, failureReason } = require("../dist/httpRetry");
    const json = (status, body) =>
        new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const routeDown = () =>
        new Response("404 page not found\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });

    /** Answers in turn; the last one repeats. */
    function server(...answers) {
        const calls = [];
        const fetchImpl = async (url, init) => {
            calls.push({ url, init });
            const answer = answers[Math.min(calls.length, answers.length) - 1];
            if (answer instanceof Error) throw answer;
            return typeof answer === "function" ? answer() : answer;
        };
        return { calls, options: { fetchImpl, delayMs: 0, attempts: 4 } };
    }

    const reason = (promise) => promise.then(() => assert.fail("resolved"), failureReason);

    it("retries a POST the app never saw: no route, or not ready", async () => {
        const notReady = () =>
            new Response(JSON.stringify({ error: "not ready" }), {
                status: 503,
                headers: { "content-type": "application/json", "retry-after": "2" },
            });
        const s = server(routeDown, notReady, () => json(200, { ok: 1 }));
        const response = await apiFetch("/x", { method: "POST" }, s.options);
        assert.deepEqual(await response.json(), { ok: 1 });
        assert.equal(s.calls.length, 3);
    });

    it("does not send a POST twice when the first may have landed", async () => {
        const s = server(new TypeError("Failed to fetch"));
        assert.match(await reason(apiFetch("/x", { method: "POST" }, s.options)), /Could not reach/);
        assert.equal(s.calls.length, 1);
    });

    it("retries a repeatable request through a dropped connection", async () => {
        const s = server(new TypeError("Failed to fetch"), () => json(200, {}));
        await apiFetch("/x", { method: "POST" }, { ...s.options, repeatable: true });
        assert.equal(s.calls.length, 2);
    });

    it("gives up with words when the app stays down", async () => {
        const s = server(routeDown);
        assert.match(await reason(apiFetch("/x", {}, s.options)), /restarting or offline/);
        assert.equal(s.calls.length, 4);
    });

    it("passes on the server's own message, without retrying", async () => {
        const s = server(() => json(500, { error: "The library database was busy." }));
        assert.equal(await reason(apiFetch("/x", {}, s.options)), "The library database was busy.");
        assert.equal(s.calls.length, 1);
    });

    it("does not wait on a 503 that will not clear", async () => {
        const s = server(() => json(503, { error: "DJ analyser is not configured." }));
        assert.equal(await reason(apiFetch("/x", {}, s.options)), "DJ analyser is not configured.");
        assert.equal(s.calls.length, 1);
    });

    it("keeps an app 404 as an error, not a restart", async () => {
        const s = server(() => json(404, { error: "Track not found" }));
        assert.equal(await reason(apiFetch("/x", {}, s.options)), "Track not found");
    });

    it("names a timeout and a sign-out", async () => {
        const slow = server(() => new Response("<html>", { status: 524 }));
        assert.match(await reason(apiFetch("/x", { method: "POST" }, slow.options)), /took too long/);
        const access = server({ type: "opaqueredirect", ok: false, status: 0 });
        assert.match(await reason(apiFetch("/x", {}, access.options)), /signed out/);
        assert.equal(access.calls[0].init.redirect, "manual");
    });
});
