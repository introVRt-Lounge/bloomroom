const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert");

const { addContributor, creditLine } = require("../dist/audio/tapeContributors");
const { ledgerEntryFromJob } = require("../dist/audio/listenLedger");
const {
    configureAccessIdentity,
    displayNameFromRequest,
    resetAccessIdentityForTests,
} = require("../dist/request/accessIdentity");

const ID = "123456789012345678";
const request = (claims) => {
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return { header: (name) => (name === "cf-access-jwt-assertion" ? `x.${body}.y` : undefined) };
};

describe("tape contributors", () => {
    afterEach(() => resetAccessIdentityForTests());

    it("never replaces the maker when a tape is recorded again", () => {
        const first = addContributor(undefined, "Sam", false);
        const second = addContributor(first, "Alex", true);
        assert.deepEqual(second.map((c) => [c.name, c.role]), [["Sam", "recorded"], ["Alex", "recorded-again"]]);
        assert.equal(creditLine(second), "by Sam, recorded again by Alex");
        assert.equal(creditLine(addContributor(first, "Sam", true)), "by Sam");
        assert.equal(creditLine(addContributor(first, null, true)), "by Sam");
    });

    it("does not call someone the maker of a tape that had none", () => {
        assert.equal(creditLine(addContributor(undefined, "Alex", true)), "recorded again by Alex");
        assert.equal(creditLine(undefined), null);
        assert.equal(addContributor(undefined, null, false), undefined);
    });

    it("carries from the recording job into the history", () => {
        const contributors = addContributor(undefined, "Sam", false);
        const entry = ledgerEntryFromJob({
            jobId: "j", albumId: "cart:a", status: "ready", createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z", ttlMs: 1, contributors,
        });
        assert.deepEqual(entry.contributors, contributors);
    });

    it("takes the Discord display name, then the username, never an email", async () => {
        configureAccessIdentity({ fetchIdentity: async () => null });
        const name = (claims) => displayNameFromRequest(request({ custom: { id: ID, ...claims } }));
        assert.equal(await name({ global_name: "Sam  the DJ", preferred_username: "sam_1" }), "Sam the DJ");
        assert.equal(await name({ preferred_username: "sam_1" }), "sam_1");
        assert.equal(await name({ global_name: "sam@example.com" }), null);
        assert.equal(await displayNameFromRequest(request({ custom: { id: ID }, email: "sam@example.com" })), null);
        assert.equal(await displayNameFromRequest({ header: () => undefined }), null);
    });

    it("asks Access for the name when the token was trimmed", async () => {
        configureAccessIdentity({
            fetchIdentity: async () => ({ oidc_fields: { id: ID, global_name: "Sam" } }),
        });
        assert.equal(await displayNameFromRequest(request({ custom: { id: ID } })), "Sam");
    });
});
