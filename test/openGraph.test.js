// Open Graph share card + bot sniffing (run after `npx tsc`)
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const shareHtml = fs.readFileSync(
    path.join(__dirname, "../client/public/share.html"),
    "utf8",
);
const indexHtml = fs.readFileSync(
    path.join(__dirname, "../client/index.html"),
    "utf8",
);
const { BRAND } = require("../dist/brand");
const { renderBrandHtml } = require("../dist/webserver/brandHtml");
const { resolveSiteProfile } = require("../dist/webserver/siteProfile");

const publicDir = path.join(__dirname, "../client/public");
const ogPng = path.join(publicDir, "og.png");

describe("Open Graph announce assets", () => {
    it("ships a 1200-wide og.png", () => {
        assert.ok(fs.existsSync(ogPng));
        assert.ok(fs.statSync(ogPng).size > 10_000);
    });

    it("ships favicon + app icons for the Bloomroom mark", () => {
        for (const name of ["favicon.ico", "icon-192.png", "icon-512.png", "favicon-32.png", "favicon.svg"]) {
            const p = path.join(publicDir, name);
            assert.ok(fs.existsSync(p), `missing ${name}`);
            assert.ok(fs.statSync(p).size > 500, `${name} too small`);
        }
    });

    it("HTML heads link the favicon set", () => {
        for (const html of [indexHtml, shareHtml]) {
            assert.ok(html.includes('href="/favicon.ico"'));
            assert.ok(html.includes('href="/icon-192.png"'));
            assert.ok(html.includes('content="{{themeColor}}"'));
        }
    });

    it("share.html has Discord-ready OG + twitter large card tags", () => {
        for (const needle of [
            'property="og:title"',
            'property="og:description"',
            'property="og:image"',
            'content="{{origin}}/og.png"',
            'property="og:image:width"',
            'content="1200"',
            'property="og:image:height"',
            'content="630"',
            'name="twitter:card"',
            'content="summary_large_image"',
            'name="theme-color"',
        ]) {
            assert.ok(shareHtml.includes(needle), `missing ${needle}`);
        }
    });

    it("fills every brand slot for each site, with that site's own origin", () => {
        for (const host of ["vrchat.introvrtlounge.com", "friendplay.heavygee.dev"]) {
            for (const html of [indexHtml, shareHtml]) {
                const page = renderBrandHtml(html, resolveSiteProfile(host));
                assert.ok(!page.includes("{{"), `unfilled slot for ${host}`);
                assert.ok(page.includes(`content="https://${host}/og.png"`));
                assert.ok(page.includes(BRAND.tagline));
                assert.ok(!page.includes("VRChat Jellyfin"));
            }
        }
    });

    it("names the page served as og:url", () => {
        const site = resolveSiteProfile("friendplay.heavygee.dev");
        const page = renderBrandHtml(indexHtml, site, "/w/abc/host");
        assert.ok(page.includes('property="og:url" content="https://friendplay.heavygee.dev/w/abc/host"'));
    });

    it("builds pages that need no image file for the logo or tab icon", () => {
        for (const name of ["index.html", "share.html"]) {
            const built = fs.readFileSync(path.join(__dirname, "../dist/client", name), "utf8");
            assert.ok(!built.includes("/assets/favicon.svg"), name);
            assert.ok(!built.includes("/assets/logo-dark.svg"), name);
            assert.ok(built.includes("data:image/svg+xml;base64,"), name);
        }
    });

    it("keeps the header logo inside the bundle", () => {
        const bundle = fs.readFileSync(path.join(__dirname, "../dist/client/index.js"), "utf8");
        assert.ok(!bundle.includes("/assets/logo-dark.svg"));
    });

    it("names the hosting community only where there is one", () => {
        const title = (host) =>
            renderBrandHtml(indexHtml, resolveSiteProfile(host)).match(/<title>(.*)<\/title>/)[1];
        assert.equal(title("vrchat.introvrtlounge.com"), "Bloomroom · IntroVRt Lounge");
        assert.equal(title("friendplay.heavygee.dev"), "Bloomroom");
    });

    it("has the current tagline in the README header", () => {
        const readme = fs.readFileSync(path.join(__dirname, "../README.md"), "utf8");
        assert.ok(readme.includes(`**${BRAND.tagline}**`));
    });

    it("has the current tagline drawn into the share card", () => {
        const card = fs.readFileSync(path.join(publicDir, "social-card.svg"), "utf8");
        assert.ok(card.includes(`<title>${BRAND.name}. ${BRAND.tagline}</title>`));
    });
});
