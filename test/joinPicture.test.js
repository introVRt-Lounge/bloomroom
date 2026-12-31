const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { ffmpegBinary } = require("../dist/audio/albumBake");
const { crossfadeTrackWavs, planDjMix } = require("../dist/audio/crossfade");
const { joinPicture, waveformFromPcm } = require("../dist/audio/joinPicture");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "join-picture-"));
const tone = (name, hz) => {
    const file = path.join(dir, name);
    execFileSync(ffmpegBinary(), ["-v", "error", "-f", "lavfi", "-i", `sine=frequency=${hz}:duration=20`, "-ac", "2", file]);
    return file;
};

/** RMS of the mono mix over 100 ms around `ms`. */
function rms(pcm, ms) {
    let sum = 0;
    let n = 0;
    for (let f = Math.round((ms - 50) * 44.1); f < Math.round((ms + 50) * 44.1); f += 1) {
        sum += pcm.readInt16LE(f * 4) ** 2;
        n += 1;
    }
    return Math.sqrt(sum / n);
}

/** What the picture says this deck contributes at `ms`, 0 to 1. */
function drawn(deck, key, ms) {
    const step = (deck.waveform.samples_per_pixel / deck.waveform.sample_rate) * 1000;
    return deck[key][Math.floor((ms - deck.offsetMs) / step)] ?? 0;
}

describe("join picture", () => {
    for (const bassSwap of [false, true]) {
        it(`draws the gains the mixer applies (bass swap ${bassSwap ? "on" : "off"})`, async () => {
            // With a swap, two bass tones; without, two mid tones.
            const hz = bassSwap ? 60 : 1000;
            const window = planDjMix({
                tracks: [{ durationMs: 20000 }, { durationMs: 20000 }],
                requestedOverlapMs: 8000,
            });
            const out = path.join(dir, `mix-${bassSwap}.wav`);
            const taps = [0, 1].map((i) => path.join(dir, `tap-${bassSwap}-${i}.pcm`));
            const silent = path.join(dir, "silent.wav");
            execFileSync(ffmpegBinary(), ["-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc", "-t", "20", silent]);
            const sound = tone(`tone-${hz}.wav`, hz);

            // One deck at a time against silence, so its own envelope is measurable.
            for (const i of [0, 1]) {
                await crossfadeTrackWavs({
                    trackPaths: i === 0 ? [sound, silent] : [silent, sound],
                    plan: window,
                    outputPath: out,
                    bassSwap,
                    tapPaths: taps,
                });
                const pcm = fs.readFileSync(out).subarray(78);
                const waveforms = taps.map((tap) => waveformFromPcm(fs.readFileSync(tap)));
                const picture = joinPicture({
                    window,
                    bassSwap,
                    waveforms,
                    index: 0,
                    reports: [{ beats: [13, 13.5], barPositions: [1, 2] }, null],
                    preview: {
                        joins: [{ startMs: 12000, fromBpm: 120, toBpm: 120 }],
                        tracks: [0, 1].map(() => ({ name: "t", artist: null, camelot: null, sections: [] })),
                    },
                });
                const deck = picture.decks[i];
                const alone = i === 0 ? 4000 : 26000;
                const full = rms(pcm, alone);
                const key = bassSwap ? "bass" : "level";
                for (const ms of [13000, 14000, 15000, 16500, 17000, 18000, 19000]) {
                    const heard = rms(pcm, ms) / full;
                    assert.ok(
                        Math.abs(heard - drawn(deck, key, ms)) < 0.08,
                        `deck ${i} at ${ms} ms: heard ${heard.toFixed(2)}, drawn ${drawn(deck, key, ms)}`,
                    );
                }
                assert.equal(picture.durationMs, 32000);
                assert.deepEqual(picture.overlap, { startMs: 12000, endMs: 20000 });
                assert.equal(picture.bassSwapMs, bassSwap ? 16000 : null);
                assert.deepEqual(picture.decks[0].beatsMs, [13000, 13500]);
                assert.deepEqual(picture.decks[0].downbeatsMs, [13000]);
                // The tone lands in its own band.
                const peak = (band) => Math.max(...deck.waveform.data.filter((_, n) => n % 6 === band * 2 + 1));
                const own = bassSwap ? 0 : 1;
                assert.ok(peak(own) > 4 * Math.max(1, peak(own === 0 ? 2 : 0)));
            }
        });
    }
});
