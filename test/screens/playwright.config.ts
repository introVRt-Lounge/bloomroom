import { defineConfig, devices } from "@playwright/test";

/**
 * The how-to pictures are the snapshots: docs/public/screens. A UI change that
 * alters one fails CI until the pictures are regenerated (npm run screens:update).
 *
 * Tolerance: a pixel counts as different past 0.2 (pixelmatch's default colour
 * distance), and up to 20 such pixels per picture are let through for
 * antialiasing. Rendering is pinned by running in the Playwright container.
 */
const PORT = 4311;
const record = process.env.RECORD_URL;

export default defineConfig({
    testDir: ".",
    testMatch: /screens\.spec\.ts$/,
    // Pictures share state, one after another: never split or retried midway.
    retries: 0,
    outputDir: "../../test-results/screens",
    snapshotPathTemplate: "../../docs/public/screens/{arg}{ext}",
    timeout: record ? 60 * 60_000 : 180_000,
    expect: {
        timeout: record ? 120_000 : 30_000,
        toHaveScreenshot: { maxDiffPixels: 20, threshold: 0.2, animations: "disabled", caret: "hide", scale: "css" },
    },
    reporter: process.env.CI
        ? [["list"], ["html", { open: "never", outputFolder: "../../playwright-report/screens" }]]
        : [["list"]],
    use: {
        // A selector that matches nothing fails in minutes, not after the hour a live bake may take.
        actionTimeout: 60_000,
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        baseURL: "http://bloomroom.example",
        colorScheme: "dark",
        locale: "en-US",
        timezoneId: "UTC",
        contextOptions: { reducedMotion: "reduce" },
        launchOptions: {
            args: [
                // One address in the pictures, wherever the server really is.
                `--host-resolver-rules=MAP bloomroom.example ${record ? new URL(record).host : `127.0.0.1:${PORT}`}`,
                "--font-render-hinting=none",
            ],
        },
    },
    webServer: record
        ? undefined
        : {
              command: `node test/e2e/serve.mjs dist/client ${PORT}`,
              cwd: "../..",
              url: `http://127.0.0.1:${PORT}/index.html`,
              reuseExistingServer: false,
          },
});
