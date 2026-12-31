import { expect, test } from "@playwright/test";
import { installStubs, LIBRARY_ID } from "./stubs";

/** A preview starts quiet, obeys the shared slider and mute, and remembers both (#315). */
test("track previews follow one remembered volume", async ({ page }) => {
    await installStubs(page);
    await page.route("**/music/*/search**", (route) =>
        route.fulfill({
            json: {
                tracks: [{ itemId: "t1", song: "s1", name: "Emerald", artist: "Bedrock", runtimeTicks: 3_000_000_000, versions: 1 }],
                total: 1,
            },
        }),
    );
    // A second of real silence, so the element does not report an error and stop.
    const wav = Buffer.alloc(44 + 8000);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + 8000, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(8000, 28);
    wav.writeUInt16LE(1, 32);
    wav.writeUInt16LE(8, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(8000, 40);
    wav.fill(128, 44);
    await page.route("**/tracks/t1/preview**", (route) => route.fulfill({ contentType: "audio/wav", body: wav }));
    // Record what each audio element is set to at the moment it is played.
    await page.addInitScript(() => {
        const played: Array<{ volume: number; muted: boolean }> = [];
        const elements: HTMLMediaElement[] = [];
        Object.assign(window, { played, elements });
        HTMLMediaElement.prototype.play = function () {
            elements.push(this);
            played.push({ volume: this.volume, muted: this.muted });
            return Promise.resolve();
        };
    });
    await page.goto(`/listen/${LIBRARY_ID}/mix`);
    await expect(page.getByTestId("volume-control")).toContainText("50%");

    await page.getByRole("button", { name: "Audition Emerald" }).click();
    const first = await page.evaluate(() => (window as any).played[0]);
    expect(first).toEqual({ volume: 0.25, muted: false });

    await page.getByRole("button", { name: "Mute playback" }).click();
    expect(await page.evaluate(() => (window as any).elements[0].muted)).toBe(true);

    await page.reload();
    await expect(page.getByTestId("volume-control")).toContainText("Off");
});
