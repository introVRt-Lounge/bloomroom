const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert");

const { addContributor, creditLine, publicContributors, withoutContributor, discordPicture } = require("../dist/audio/tapeContributors");
const { ledgerEntryFromJob } = require("../dist/audio/listenLedger");
const {
    configureAccessIdentity,
    contributorFromRequest,
    resetAccessIdentityForTests,
} = require("../dist/request/accessIdentity");

const ID = "123456789012345678";
const request = (claims) => {
    const body = Buffer.from(JSON.stringify(claims)).toString("base64url");
    return { header: (name) => (name === "cf-access-jwt-assertion" ? `x.${body}.y` : undefined) };
};

const SAM = { name: "Sam", discordUserId: ID, picture: "https://cdn.discordapp.com/avatars/1/a.png?size=64" };
const ALEX = { name: "Alex", discordUserId: "223456789012345678" };

describe("tape contributors", () => {
    afterEach(() => resetAccessIdentityForTests());

    it("never replaces the maker when a tape is recorded again", () => {
        const first = addContributor(undefined, SAM, false);
        const second = addContributor(first, ALEX, true);
        assert.deepEqual(second.map((c) => [c.name, c.role]), [["Sam", "recorded"], ["Alex", "recorded-again"]]);
        assert.equal(creditLine(second), "by Sam, recorded again by Alex");
        assert.equal(creditLine(addContributor(first, SAM, true)), "by Sam");
        assert.equal(creditLine(addContributor(first, null, true)), "by Sam");
    });

    it("does not call someone the maker of a tape that had none", () => {
        assert.equal(creditLine(addContributor(undefined, ALEX, true)), "recorded again by Alex");
        assert.equal(creditLine(undefined), null);
        assert.equal(addContributor(undefined, null, false), undefined);
    });

    it("keeps the Discord ID on the server, and drops a person who asks", () => {
        const both = addContributor(addContributor(undefined, SAM, false), ALEX, true);
        assert.ok(publicContributors(both).every((c) => !("discordUserId" in c)));
        assert.deepEqual(withoutContributor(both, ID).map((c) => c.name), ["Alex"]);
        assert.equal(withoutContributor(addContributor(undefined, SAM, false), ID), undefined);
    });

    it("only takes pictures Discord serves", () => {
        assert.equal(discordPicture(SAM.picture), SAM.picture);
        for (const url of ["https://evil.example/a.png", "http://cdn.discordapp.com/a.png", 'https://cdn.discordapp.com/a.png"x', 7]) {
            assert.equal(discordPicture(url), undefined);
        }
    });

    it("carries from the recording job into the history", () => {
        const contributors = addContributor(undefined, SAM, false);
        const entry = ledgerEntryFromJob({
            jobId: "j", albumId: "cart:a", status: "ready", createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z", ttlMs: 1, contributors,
        });
        assert.deepEqual(entry.contributors, contributors);
    });

    it("takes the display name and picture from the claims, never an email", async () => {
        configureAccessIdentity({ fetchIdentity: async () => null });
        const who = (claims) => contributorFromRequest(request({ custom: { id: ID, ...claims } }));
        assert.deepEqual(await who({ name: "Sam  the DJ", preferred_username: "sam_1", picture: SAM.picture }), {
            name: "Sam the DJ", discordUserId: ID, picture: SAM.picture,
        });
        assert.equal((await who({ global_name: "Sammy", name: "other" })).name, "Sammy");
        assert.equal((await who({ name: "sam@example.com", preferred_username: "sam_1" })).name, "sam_1");
        assert.equal(await who({ name: "sam@example.com" }), null);
        assert.equal(await contributorFromRequest({ header: () => undefined }), null);
    });

    it("asks Access when the token was trimmed", async () => {
        configureAccessIdentity({
            fetchIdentity: async () => ({ name: "Sam", oidc_fields: { id: ID, picture: SAM.picture } }),
        });
        assert.deepEqual(await contributorFromRequest(request({ custom: { id: ID } })), SAM);
    });
});
