/**
 * Hear one join before recording it (#305): the bake's own mixer over just the
 * seconds either side of the handover.
 *
 * ffmpeg seeks within each source over HTTP, so only those seconds are read
 * rather than whole files. Renders run one at a time and are kept briefly, so
 * replaying a join costs nothing.
 */

import { createHash } from "crypto";
import { existsSync } from "fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { rewriteUrlHostToIp } from "../util/ffmpegUrl";
import { crossfadeTrackWavs, stretchedMs, type DjInput, type DjMixPlan } from "./crossfade";
import { waveformFromPcm } from "./joinPicture";

/** Each track alone either side of the overlap. */
export const AUDITION_CONTEXT_MS = 8_000;
const KEEP_FILES = 80;
const RENDER_TIMEOUT_MS = 120_000;

/** The two slices that make join `index` (0 leads into track 2), as their own mix. */
export function joinWindow(mix: DjMixPlan, index: number, contextMs = AUDITION_CONTEXT_MS): DjMixPlan | null {
    const out = mix.inputs[index];
    const into = mix.inputs[index + 1];
    if (!out || !into) return null;
    const overlapMs = mix.overlapsMs[index] ?? 0;
    // Output time back to source time, then never more than the track plays.
    const slice = (input: DjInput) =>
        Math.min(input.durationMs, Math.round((overlapMs + contextMs) * (input.tempoRatio || 1)));
    // The other join's repeats are not part of this one.
    const { head: _head, hardIn: _hardIn, ...outgoing } = out;
    const { tail: _tail, hardOut: _hardOut, ...incoming } = into;
    const tail = slice(out);
    const inputs: DjInput[] = [
        { ...outgoing, startMs: out.startMs + out.durationMs - tail, durationMs: tail },
        { ...incoming, durationMs: slice(into) },
    ];
    const played = inputs.map(stretchedMs);
    return {
        inputs,
        overlapsMs: [overlapMs],
        stillDurationsMs: played,
        totalMs: played[0] + played[1] - overlapMs,
    };
}

export function auditionDir(): string {
    return path.join(tmpdir(), "join-auditions");
}

async function prune(dir: string): Promise<void> {
    const files = await Promise.all(
        (await readdir(dir)).map(async (name) => ({ name, at: (await stat(path.join(dir, name))).mtimeMs })),
    );
    files.sort((a, b) => b.at - a.at);
    await Promise.all(files.slice(KEEP_FILES).map((f) => rm(path.join(dir, f.name), { force: true })));
}

let queue: Promise<unknown> = Promise.resolve();

/** Where an audition's drawn waveforms sit, beside its WAV. */
export function waveformsPath(wavPath: string): string {
    return wavPath.replace(/\.wav$/, ".peaks.json");
}

/** Render (or reuse) the audition and return the WAV's path. */
export function renderAudition(opts: {
    itemIds: [string, string];
    window: DjMixPlan;
    bassSwap: boolean;
    sourceUrl: (itemId: string) => string;
    render?: typeof crossfadeTrackWavs;
}): Promise<string> {
    const name = createHash("sha1")
        // The marker retires renders made before the echo out lost its bass (#404).
        .update(JSON.stringify(["lowcut-echo", opts.itemIds, opts.window, opts.bassSwap]))
        .digest("hex");
    const file = path.join(auditionDir(), `${name}.wav`);
    const run = queue.then(async () => {
        if (existsSync(file)) return file;
        await mkdir(auditionDir(), { recursive: true });
        const part = path.join(auditionDir(), `${name}.part.wav`);
        const taps = opts.itemIds.map((_, i) => path.join(auditionDir(), `${name}.tap${i}.pcm`));
        try {
            await (opts.render ?? crossfadeTrackWavs)({
                trackPaths: await Promise.all(opts.itemIds.map((id) => rewriteUrlHostToIp(opts.sourceUrl(id)))),
                plan: opts.window,
                outputPath: part,
                bassSwap: opts.bassSwap,
                tapPaths: taps,
                signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
            });
            // Before the WAV takes its name, so a cached WAV always has them.
            if (taps.every((tap) => existsSync(tap))) {
                const waveforms = await Promise.all(taps.map(async (tap) => waveformFromPcm(await readFile(tap))));
                await writeFile(waveformsPath(file), JSON.stringify(waveforms));
            }
            await rename(part, file);
        } finally {
            await Promise.all([part, ...taps].map((f) => rm(f, { force: true })));
        }
        await prune(auditionDir());
        return file;
    });
    queue = run.catch(() => undefined);
    return run;
}
