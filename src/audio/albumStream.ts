/**
 * Download album, track, or Instant Mix audio + a still cover, bake one MP4,
 * mint a file-backed capability.
 */

import { FILE_MISSING, fileMissing } from "./trackFile";
import { extractEmbeddedArt } from "./embeddedArt";
import { createWriteStream } from "fs";
import { mkdir, rm, unlink, writeFile } from "fs/promises";
import path from "path";
import { pipeline } from "stream/promises";
import fetch from "node-fetch";
import { client } from "../jellyfin";
import { audioBakeDir } from "./bakeDir";
import { withJellyfinAuthRetry } from "../jellyfin/authRetry";
import ProxyManager from "../jellyfin/proxy/proxyManager";
import {
  bakeAlbumMp4,
  bakeStillsOverAudioMp4,
  normalizeTrackAudio,
  probeTrackDurationMs,
  type TrackSilence,
  probeTrackLoudness,
  probeTrackSilence,
  withRetries,
  writeFallbackCover,
} from "./albumBake";
import {
  crossfadeTrackWavs,
  planDjMix,
  stripCrossfadeBakeKey,
  targetLufs,
  type DjTrackAnalysis,
} from "./crossfade";
import { stripBeatmatchBakeKey } from "./beatmatch";
import { stripContinuousBakeKey } from "./djStructure";
import { stripKeyShiftBakeKey } from "./camelot";
import { shiftAfter, stripJoinShiftBakeKey } from "./joinShifts";
import { evenOctave } from "./beatOctave";
import { readGrids, writeGrid, writeMeasurement, sourceStamp } from "./djGridStore";
import { arrangeSet } from "./djArrange";
import {
  analyzeTracksDj,
  djAnalyzerConfigured,
  type DjTrackReport,
} from "./djAnalyze";
import {
  describeDjSet,
  describeExemptFit,
} from "./djSetPlan";
import { readSections, type TrackSections } from "./djSections";
import { stripSetOrderBakeKey } from "./djSetOrder";
import {
  setAudioJobTimeline,
  setAudioJobTracks,
  setAudioJobWarning,
  updateAudioJobProgress,
  setAudioJobPreview,
  finishAudioJobPreview,
  type AudioJobProgress,
  type AudioJobRecord,
  type AudioJobResult,
  type AudioJobTrack,
} from "./audioJobs";
import { BakeStageTracker, type BakeStageId } from "./bakeStages";
import { buildMixTimeline, type TimelineDrop } from "./mixTimeline";
import {
  joinProgressTracks,
  preparePercent,
  stagePercent,
  trackAtTime,
} from "./ffmpegProgress";
import {
  isMostlySilent,
  isPerTrackCoverBakeKey,
  mixCoverCandidateIds,
  parseGenreMixBakeKey,
  parseMixBakeKey,
  type MixTrack,
} from "./listenMix";
import { parseCartBakeKey } from "./listenCart";
import { buildAlbumListenMix, buildGenreListenMix } from "./listenMixBuild";
import {
  bakeVisualMp4,
  buildLumibakePlaylist,
  concatTrackWavs,
  stripVisualBakeKey,
  visualBakerConfigured,
} from "./visualBake";
import type { AlbumTrack } from "../jellyfin/albumCatalog";

export { audioBakeDir };

/** The join phase owns 50-99 of the job bar; the crossfade render takes the first slice. */
const CROSSFADE_PERCENT_FLOOR = 50;
const CROSSFADE_PERCENT_CEILING = 72;

export function audioBitrate(): number {
  const n = parseInt(process.env.AUDIO_BITRATE || "192000", 10);
  return Number.isFinite(n) && n > 0 ? n : 192000;
}

async function downloadToFile(
  urlFor: () => string,
  dest: string,
): Promise<void> {
  await withJellyfinAuthRetry(
    async () => {
      const response = await fetch(urlFor(), {
        headers: { "User-Agent": "Jellyfin VRChat Proxy (jellyfin-vrchat)" },
      });
      if (response.status === 401) {
        throw Object.assign(new Error("Jellyfin audio unauthorized"), {
          status: 401,
        });
      }
      if (!response.ok || !response.body) {
        throw new Error(`Download failed (${response.status}) for ${dest}`);
      }
      await pipeline(response.body, createWriteStream(dest));
    },
    () => client.authenticate(),
  );
}

function asMixTrack(
  track: AlbumTrack,
  albumId: string | null = null,
): MixTrack {
  return {
    itemId: track.itemId,
    name: track.name,
    artist: track.artist,
    albumId,
    runtimeTicks: track.runtimeTicks,
  };
}

async function resolveBakeSource(bakeKey: string): Promise<{
  coverItemId: string;
  tracks: MixTrack[];
}> {
  const mix = parseMixBakeKey(bakeKey);
  if (mix) {
    const built = await buildAlbumListenMix(mix.albumId, {
      seed: mix.seed,
      count: mix.count,
    });
    return { coverItemId: mix.albumId, tracks: built.tracks };
  }
  const cart = parseCartBakeKey(bakeKey);
  if (cart) {
    const tracks = await client.getAudioTracksByIds(cart);
    if (!tracks.length)
      throw new Error("The tracks in your mix are no longer in the library");
    return { coverItemId: tracks[0].albumId || tracks[0].itemId, tracks };
  }
  const genreMix = parseGenreMixBakeKey(bakeKey);
  if (genreMix) {
    // bake key encodes libraryId in the genre field as libraryId|genre
    const sep = genreMix.genre.indexOf("|");
    if (sep < 1) throw new Error("Invalid genre mix bake key");
    const libraryId = genreMix.genre.slice(0, sep);
    const genre = genreMix.genre.slice(sep + 1);
    const built = await buildGenreListenMix(libraryId, genre, {
      seed: genreMix.seed,
      count: genreMix.count,
    });
    return { coverItemId: built.coverItemId, tracks: built.tracks };
  }
  if (/^mix[2-4]:/.test(bakeKey) || bakeKey.startsWith("genre1:")) {
    throw new Error("This mix has expired. Open Instant Mix again.");
  }

  const album = await client.getAlbumDetails(bakeKey);
  if (album) {
    if (!album.tracks.length) throw new Error("Album has no tracks");
    return {
      coverItemId: bakeKey,
      tracks: album.tracks.map((track) => asMixTrack(track, bakeKey)),
    };
  }

  const audio = await client.getAudioTrack(bakeKey);
  if (!audio) throw new Error("Track not found");
  return {
    coverItemId: audio.albumId || bakeKey,
    tracks: [asMixTrack(audio.track, audio.albumId)],
  };
}

function trackRows(
  tracks: MixTrack[],
  stages: Array<Pick<AudioJobTrack, "stage" | "percent">>,
): AudioJobTrack[] {
  return tracks.map((track, i) => ({
    itemId: track.itemId,
    name: track.name,
    artist: track.artist,
    stage: stages[i]?.stage || "waiting",
    percent: stages[i]?.percent ?? 0,
  }));
}

export async function runAlbumBakeJob(
  job: AudioJobRecord,
): Promise<AudioJobResult> {
  const visual = stripVisualBakeKey(job.albumId);
  if (visual.visualize && !visualBakerConfigured()) {
    throw new Error("Visualization baker is not configured");
  }
  const joinShifting = stripJoinShiftBakeKey(visual.bakeKey);
  const shifting = stripKeyShiftBakeKey(joinShifting.bakeKey);
  const running = stripSetOrderBakeKey(shifting.bakeKey);
  const continuous = stripContinuousBakeKey(running.bakeKey);
  const beat = stripBeatmatchBakeKey(continuous.bakeKey);
  const fade = stripCrossfadeBakeKey(beat.bakeKey);
  const wantsAnalysis =
    (beat.beatmatch || continuous.continuous) && fade.crossfadeMs > 0;
  if (wantsAnalysis && !djAnalyzerConfigured()) {
    throw new Error("DJ analyser is not configured");
  }
  const source = await resolveBakeSource(fade.bakeKey);
  const cartIds = parseCartBakeKey(fade.bakeKey) ?? [];
  const cartShifts = joinShifting.pairs.flatMap(([from, to]) =>
    cartIds[from] && cartIds[to] ? [{ from: cartIds[from], to: cartIds[to] }] : [],
  );
  const stages: Array<Pick<AudioJobTrack, "stage" | "percent">> =
    source.tracks.map(() => ({
      stage: "waiting",
      percent: 0,
    }));
  await setAudioJobTracks(job.jobId, trackRows(source.tracks, stages));
  const runtimeSec = (track: MixTrack) => (track.runtimeTicks || 0) / 10_000_000;
  const mixes = fade.crossfadeMs > 0 && source.tracks.length > 1;
  const bake = new BakeStageTracker(
    [
      { id: "prepare" as const, label: "Fetch and check tracks", unit: "tracks" as const },
      ...(wantsAnalysis ? [{ id: "grids" as const, label: "Read beat grids", unit: "tracks" as const }] : []),
      ...(mixes ? [{ id: "mix" as const, label: "Mix into one", unit: "tracks" as const }] : []),
      visual.visualize
        ? { id: "paint" as const, label: "Paint MilkDrop visuals", unit: "time" as const }
        : { id: "video" as const, label: "Build the video", unit: "time" as const },
    ],
    source.tracks.reduce((sum, track) => sum + runtimeSec(track), 0),
  );
  const note = (progress: AudioJobProgress, tracks?: AudioJobTrack[]) =>
    updateAudioJobProgress(job.jobId, { ...progress, stages: bake.snapshot(), etaAt: bake.eta() }, tracks);
  const saveRates = async () => {
    // Losing a measurement costs an estimate later, never a bake.
    await bake.save().catch((err) => console.warn("Could not save bake rates:", err instanceof Error ? err.message : err));
  };
  bake.start("prepare", source.tracks.length);
  await note({
    phase: "prepare",
    percent: 1,
    label: visual.visualize ? "Preparing tracks" : "Fetching cover art",
    current: 0,
    total: source.tracks.length,
  });

  const bakeRoot = audioBakeDir();
  const workDir = path.join(bakeRoot, job.jobId);
  await mkdir(workDir, { recursive: true });

  try {
    const coverPath = path.join(workDir, "cover.jpg");
    const perTrackCovers =
      !visual.visualize && isPerTrackCoverBakeKey(fade.bakeKey);
    const tryFetchCover = async (
      itemId: string,
      dest: string,
    ): Promise<boolean> => {
      const image = await client.getItemImage(itemId, "Primary", {
        maxWidth: 720,
        maxHeight: 720,
      });
      if (image.ok && image.body) {
        await pipeline(image.body, createWriteStream(dest));
        return true;
      }
      return false;
    };
    const fetchCover = async (
      itemIds: string[],
      dest: string,
      ownFile?: string,
    ): Promise<void> => {
      for (const itemId of itemIds) {
        if (await tryFetchCover(itemId, dest)) return;
      }
      const embedded = ownFile ? await extractEmbeddedArt(ownFile, 720) : null;
      if (embedded) await writeFile(dest, embedded);
      else await writeFallbackCover(dest);
    };
    if (visual.visualize) {
      await writeFallbackCover(coverPath);
    } else if (!perTrackCovers) {
      await fetchCover([source.coverItemId], coverPath);
    } else {
      await writeFallbackCover(coverPath);
    }

    const kept: MixTrack[] = [];
    const dropped: TimelineDrop[] = [];
    const drop = (track: MixTrack, reason: string) =>
      dropped.push({ itemId: track.itemId, name: track.name, artist: track.artist, reason });
    const keptSourceIndexes: number[] = [];
    const trackPaths: string[] = [];
    const imagePaths: string[] = [];
    const coverCache = new Map<string, string>();
    const durationsMs: number[] = [];
    const analysis: DjTrackAnalysis[] = [];
    const reports: Array<(DjTrackReport & { sections?: TrackSections | null }) | null> = [];
    const total = source.tracks.length;
    const sourceSec = source.tracks.reduce((sum, track) => sum + runtimeSec(track), 0);
    let readSec = 0;
    const prepared = (i: number) => {
      readSec += runtimeSec(source.tracks[i]);
      bake.progress("prepare", i + 1, total, sourceSec > 0 ? readSec / sourceSec : (i + 1) / total);
    };
    for (let i = 0; i < total; i++) {
      const track = source.tracks[i];
      const raw = path.join(workDir, `raw-${String(i + 1).padStart(3, "0")}`);
      const dest = path.join(
        workDir,
        `track-${String(i + 1).padStart(3, "0")}.wav`,
      );
      stages[i] = { stage: "downloading", percent: 10 };
      await note(
        {
          phase: "prepare",
          percent: preparePercent(i, total),
          label: `Downloading track ${i + 1} of ${total}: ${track.name || "Untitled"}`,
          current: i + 1,
          total,
        },
        trackRows(source.tracks, stages),
      );
      const leaveOut = async (reason: string) => {
        console.warn(`Left out job=${job.jobId} track="${track.name || "?"}" item=${track.itemId}: ${reason}`);
        stages[i] = { stage: "skipped", percent: 100 };
        drop(track, reason);
        prepared(i);
        await note(
          {
            phase: "prepare",
            percent: preparePercent(i + 1, total),
            label: `Left out track ${i + 1} of ${total}: ${reason}`,
            current: i + 1,
            total,
          },
          trackRows(source.tracks, stages),
        );
      };
      let silence: TrackSilence;
      try {
        // Download and read together: a bad copy is only cured by a new one.
        silence = await withRetries(async () => {
          await downloadToFile(() => client.buildStaticAudioUrl(track.itemId), raw);
          stages[i] = { stage: "checking", percent: 40 };
          await note(
            {
              phase: "prepare",
              percent: preparePercent(i + 0.4, total),
              label: `Checking track ${i + 1} of ${total}: ${track.name || "Untitled"}`,
              current: i + 1,
              total,
            },
            trackRows(source.tracks, stages),
          );
          return probeTrackSilence(raw);
        });
      } catch (err) {
        await leaveOut(
          (await fileMissing(client.buildStaticAudioUrl(track.itemId)))
            ? FILE_MISSING
            : `could not be loaded after 3 tries (${err instanceof Error ? err.message : err})`.replace(` for ${raw}`, ""),
        );
        continue;
      }
      if (isMostlySilent(silence)) {
        await leaveOut("mostly silent");
        continue;
      }
      stages[i] = { stage: "normalizing", percent: 70 };
      await note(
        {
          phase: "prepare",
          percent: preparePercent(i + 0.7, total),
          label: `Normalizing track ${i + 1} of ${total}: ${track.name || "Untitled"}`,
          current: i + 1,
          total,
        },
        trackRows(source.tracks, stages),
      );
      await normalizeTrackAudio(raw, dest);
      const durationMs =
        (await probeTrackDurationMs(dest)) ||
        Math.round((silence.durationSec || 1) * 1000);
      if (perTrackCovers || visual.visualize) {
        const candidates = mixCoverCandidateIds(track);
        const cacheKey = candidates.join("|") || track.itemId;
        let trackCover = coverCache.get(cacheKey);
        if (!trackCover) {
          trackCover = path.join(workDir, `cover-${track.itemId}.jpg`);
          await fetchCover(candidates, trackCover, raw);
          coverCache.set(cacheKey, trackCover);
        }
        imagePaths.push(trackCover);
      }
      stages[i] = { stage: "ready", percent: 100 };
      kept.push(track);
      keptSourceIndexes.push(i);
      trackPaths.push(dest);
      durationsMs.push(durationMs);
      const loudness =
        fade.crossfadeMs > 0 ? await probeTrackLoudness(dest) : null;
      try {
        writeMeasurement(track.itemId, sourceStamp(track), {
          headSilenceMs: Math.round(silence.headSilenceSec * 1000),
          tailSilenceMs: Math.round(silence.tailSilenceSec * 1000),
          integratedLufs: loudness?.integratedLufs ?? null,
          truePeakDb: loudness?.truePeakDb ?? null,
        });
      } catch (err) {
        // A store write must never cost us a bake.
        console.warn(`Could not store the loudness of ${track.itemId}:`, err instanceof Error ? err.message : err);
      }
      analysis.push({
        durationMs,
        headSilenceMs: Math.round(silence.headSilenceSec * 1000),
        tailSilenceMs: Math.round(silence.tailSilenceSec * 1000),
        integratedLufs: loudness?.integratedLufs ?? null,
        truePeakDb: loudness?.truePeakDb ?? null,
      });
      prepared(i);
      await note(
        {
          phase: "prepare",
          percent: preparePercent(i + 1, total),
          label: `Prepared track ${i + 1} of ${total}: ${track.name || "Untitled"}`,
          current: i + 1,
          total,
        },
        trackRows(source.tracks, stages),
      );
    }
    if (!trackPaths.length)
      throw new Error(`No track could be used. ${dropped[0]?.name || "The first"}: ${dropped[0]?.reason}`);
    await setAudioJobTracks(
      job.jobId,
      joinProgressTracks(source.tracks, keptSourceIndexes, {
        trackIndex: 0,
        trackPercent: 0,
      }),
    );

    const outputPath = path.join(bakeRoot, `${job.jobId}.mp4`);
    bake.finish("prepare");
    if (wantsAnalysis && trackPaths.length) {
      // One pass for the set, spread across the ring. Serially against a
      // single host, a twenty track mix is about twenty minutes before
      // the bake starts.
      bake.start("grids");
      await note({
        phase: "prepare",
        percent: 48,
        label: `Reading beat grids for ${trackPaths.length} tracks`,
        current: 0,
        total: trackPaths.length,
      });
      // Grids already in the store cost nothing. A pre-warmed library
      // therefore starts rendering immediately, and only new tracks pay
      // the ~9 s per minute of audio that analysis costs.
      const keptTracks = keptSourceIndexes.map((index) => source.tracks[index]);
      const stored = readGrids(keptTracks);
      const pending: number[] = [];
      const analysed: Array<DjTrackReport | null> = keptTracks.map(
        (track, slot) => {
          const hit = stored.get(track.itemId);
          if (hit) return hit;
          pending.push(slot);
          return null;
        },
      );
      if (stored.size) {
        console.log(
          `DJ grids: ${stored.size} of ${keptTracks.length} already analysed; ${pending.length} to go`,
        );
      }
      if (pending.length) {
        bake.size("grids", pending.reduce((sum, slot) => sum + durationsMs[slot] / 1000, 0));
        bake.progress("grids", 0, pending.length);
        // A miss must not be worse than a cold start. The ring being
        // down with 19 of 20 grids in hand used to fail the whole
        // bake, while 20 of 20 succeeded - exactly backwards. The
        // planner already degrades on a null report, so let it.
        try {
          const fresh = await analyzeTracksDj(
            pending.map((slot) => trackPaths[slot]),
            {
              onDone: (done, count) => {
                bake.progress("grids", done, count);
                void note({
                  phase: "prepare",
                  percent: 48 + Math.round((done / count) * 2),
                  label: `Read ${done} of ${count} beat grids`,
                  current: done,
                  total: count,
                });
              },
            },
          );
          fresh.forEach((report, n) => {
            const slot = pending[n];
            analysed[slot] = report && evenOctave(report);
            if (report) {
              const track = keptTracks[slot];
              try {
                writeGrid(track.itemId, sourceStamp(track), report);
              } catch (err) {
                // A store write must never cost us a finished analysis.
                console.warn(
                  `Could not store the beat grid for ${track.itemId}:`,
                  err instanceof Error ? err.message : err,
                );
              }
            }
          });
        } catch (err) {
          console.warn(
            `Analysis failed for ${pending.length} of ${keptTracks.length} tracks; ` +
              `mixing with the ${stored.size} grids already stored:`,
            err instanceof Error ? err.message : err,
          );
        }
      }
      reports.splice(0, reports.length, ...analysed);
      // Nothing to analyse is not a step, and its pace would be a fiction.
      if (pending.length) bake.finish("grids");
      else bake.drop("grids");
    }

    // Section records travel on the report, so every reorder and drop below
    // keeps them beside their own track. Missing ones fall back to cuePoints.
    if (continuous.continuous && reports.length === kept.length) {
      reports.forEach((report, i) => {
        if (!report) return;
        const track = kept[i];
        reports[i] = { ...report, sections: readSections(track.itemId, sourceStamp(track)) };
      });
    }

    // Drop what cannot mix, arrange the rest and plan the joins. The review
    // screen and Mix Buddy run the same function, so they describe this bake.
    const arranged = arrangeSet(
      kept.map((track, i) => ({
        report: reports.length === kept.length ? reports[i] : null,
        loudnessLufs: analysis[i].integratedLufs ?? null,
        artist: track.artist,
        name: track.name,
        id: track.itemId,
        shiftAfter: shiftAfter(cartShifts, track.itemId),
      })),
      {
        continuous: continuous.continuous,
        keepOrder: running.keepOrder,
        beatmatch: wantsAnalysis,
        keyShift: shifting.keyShift,
        // Picked track by track, so every one goes on the tape (#377).
        keepAll: parseCartBakeKey(fade.bakeKey) != null,
      },
    );
    for (const note of arranged.notes) console.log(`DJ order job=${job.jobId} ${note}`);
    for (const { index, reason } of arranged.dropped) {
      console.log(`DJ drop job=${job.jobId} track="${kept[index]?.name || "?"}" ${reason}`);
      drop(kept[index], reason);
      stages[keptSourceIndexes[index]] = { stage: "skipped", percent: 100 };
    }
    if (arranged.order.some((at, i) => at !== i) || arranged.dropped.length) {
      const take = <T>(rows: T[]): T[] => arranged.order.map((at) => rows[at]);
      // Covers only exist on the per-track and visual paths.
      if (imagePaths.length === kept.length) imagePaths.splice(0, imagePaths.length, ...take(imagePaths));
      if (reports.length === kept.length) reports.splice(0, reports.length, ...take(reports));
      kept.splice(0, kept.length, ...take(kept));
      keptSourceIndexes.splice(0, keptSourceIndexes.length, ...take(keptSourceIndexes));
      trackPaths.splice(0, trackPaths.length, ...take(trackPaths));
      durationsMs.splice(0, durationsMs.length, ...take(durationsMs));
      analysis.splice(0, analysis.length, ...take(analysis));
      await setAudioJobTracks(
        job.jobId,
        joinProgressTracks(source.tracks, keptSourceIndexes, {
          trackIndex: 0,
          trackPercent: 0,
        }),
      );
    }
    let shifted = 0;
    arranged.shifts.forEach((shift, i) => {
      if (!shift) return;
      console.log(`DJ key shift job=${job.jobId} track="${kept[i]?.name || "?"}" ${shift > 0 ? "+" : ""}${shift} semitone`);
      analysis[i].keyShift = shift;
      shifted += 1;
    });
    const set = arranged.set;
    if (set) {
      set.rows.forEach((row, i) => {
        if (!row.track) return;
        analysis[i].tempoRatio = row.track.tempoRatio;
        if (continuous.continuous && row.cues && row.track.playMs > 0) {
          analysis[i].cueInMs = row.track.cueInMs;
          analysis[i].playMs = row.track.playMs;
        }
      });
      const exempt = continuous.continuous ? describeExemptFit(set) : null;
      if (exempt) console.log(`DJ set job=${job.jobId} ${exempt}`);
      console.log(
        `DJ set job=${job.jobId} fit<=${set.worstFitResidualMs}ms ${describeDjSet(set)}`,
      );
    }
    const plan =
      fade.crossfadeMs > 0 && trackPaths.length > 1
        ? planDjMix({
            tracks: analysis,
            requestedOverlapMs: fade.crossfadeMs,
            target: targetLufs(),
            overlapsMs:
              set && continuous.continuous
                ? set.joins.map((join) =>
                    join.overlapMs > 0 ? join.overlapMs : fade.crossfadeMs,
                  )
                : undefined,
            moves:
              set && continuous.continuous
                ? set.joins.map((join) => join.move)
                : undefined,
          })
        : null;
    /** Crossfaded sets compress the timeline, so screen time per track shrinks. */
    const timelineMs = plan ? plan.stillDurationsMs : durationsMs;
    const mixMs = plan ? plan.totalMs : durationsMs.reduce((sum, ms) => sum + ms, 0);
    bake.mixLength(mixMs / 1000);
    if (!plan) bake.drop("mix");
    await setAudioJobTimeline(
      job.jobId,
      buildMixTimeline({ tracks: kept, plan, durationsMs, rows: set?.rows, dropped }),
    );

    let lastJoinUpdate = 0;
    let joinWrite = Promise.resolve();
    const reportJoin = (
      info: { percent: number; trackIndex: number; trackPercent: number },
      verb: string,
      stage: BakeStageId,
      doneMs: number,
    ) => {
      const share = mixMs > 0 ? doneMs / mixMs : 0;
      if (stage === "mix") bake.progress(stage, info.trackIndex, kept.length, share);
      else bake.progress(stage, Math.round(doneMs), Math.round(mixMs), share);
      const now = Date.now();
      if (now - lastJoinUpdate < 400 && info.percent < 99) return;
      lastJoinUpdate = now;
      const current = kept[info.trackIndex];
      joinWrite = joinWrite
        .then(() =>
          note(
            {
              phase: "join",
              percent: info.percent,
              // Played position out of what is in the mix, so it only counts up.
              label: `${verb} track ${info.trackIndex + 1} of ${kept.length}: ${current?.name || "Untitled"} · ${info.trackPercent}%`,
              current: info.trackIndex + 1,
              total: kept.length,
            },
            joinProgressTracks(source.tracks, keptSourceIndexes, info),
          ),
        )
        .then(() => undefined);
    };

    let mixedAudioPath: string | null = null;
    if (plan) {
      bake.start("mix", kept.length);
      await note({
        phase: "join",
        percent: CROSSFADE_PERCENT_FLOOR,
        label:
          (set && continuous.continuous
            ? `Mixing ${kept.length} tracks into one continuous mix`
            : set
              ? `Beatmatching and crossfading ${kept.length} tracks into one mix`
              : `Crossfading ${kept.length} tracks into one mix`) +
          (shifted ? `, ${shifted} shifted a semitone to match keys` : ""),
        current: kept.length,
        total: source.tracks.length,
      });
      mixedAudioPath = path.join(workDir, "dj-mix.wav");
      await crossfadeTrackWavs({
        trackPaths,
        plan,
        outputPath: mixedAudioPath,
        // The low end changes hands at the middle of each transition,
        // which only means something when the joins are phrase-aligned.
        bassSwap: continuous.continuous,
        onProgress: ({ outTimeMs }) => {
          const at = trackAtTime(timelineMs, outTimeMs);
          reportJoin(
            {
              percent: stagePercent(
                outTimeMs,
                plan.totalMs,
                CROSSFADE_PERCENT_FLOOR,
                CROSSFADE_PERCENT_CEILING,
              ),
              trackIndex: at.index,
              trackPercent: at.trackPercent,
            },
            "Crossfading",
            "mix",
            outTimeMs,
          );
        },
      });
      await joinWrite;
      bake.finish("mix");
      // The mixed WAV replaces the per-track WAVs; a 100 track set would
      // otherwise hold both copies on disk at once.
      await Promise.all(
        trackPaths.map((trackPath) => unlink(trackPath).catch(() => undefined)),
      );
    }

    if (visual.visualize) {
      bake.start("paint");
      await note({
        phase: "join",
        percent: plan ? CROSSFADE_PERCENT_CEILING : 70,
        label: "Joining audio for MilkDrop visuals",
        current: kept.length,
        total: source.tracks.length,
      });
      const joinedWav = mixedAudioPath || path.join(workDir, "visual-mix.wav");
      const playlistPath = path.join(workDir, "visual-playlist.txt");
      if (!mixedAudioPath)
        await concatTrackWavs(trackPaths, joinedWav, workDir);
      await writeFile(
        playlistPath,
        buildLumibakePlaylist(
          kept.map((track, i) => ({
            artist: track.artist,
            name: track.name,
            album: null,
            art: imagePaths[i] ? path.basename(imagePaths[i]) : null,
          })),
          timelineMs,
        ),
        "utf8",
      );
      await note({
        phase: "join",
        percent: 80,
        label: "Painting MilkDrop visuals",
        current: kept.length,
        total: source.tracks.length,
      });
      let painted = true;
      try {
        await bakeVisualMp4({
          audioPath: joinedWav,
          playlistPath,
          outputPath,
          onFrame: (jpeg) => setAudioJobPreview(job.jobId, jpeg),
          onProgress: (paintedMs) => {
            const done = Math.min(paintedMs, mixMs);
            bake.progress("paint", Math.round(done), Math.round(mixMs));
            void note({
              phase: "join",
              percent: 80,
              label: "Painting MilkDrop visuals",
              current: kept.length,
              total: kept.length,
            });
          },
        });
      } catch (err) {
        // The visual bakers run on separate GPU hosts that are not always
        // awake. By this point the audio is mixed and a long render is
        // sitting right there, so throwing it away because the decoration
        // failed is the wrong trade. Fall through to the cover-art render
        // and say plainly what was dropped.
        painted = false;
        bake.finish("paint", { learn: false });
        bake.add("video", "Build the video with cover art instead", "time", mixMs / 1000);
        // A half-written MP4 must not be what the next render appends to.
        await unlink(outputPath).catch(() => undefined);
        const detail = err instanceof Error ? err.message : String(err);
        console.warn(
          `Visuals skipped for job=${job.jobId}; baking cover art instead: ${detail}`,
        );
        await setAudioJobWarning(
          job.jobId,
          `Visuals were skipped: the visual renderer did not answer. This recording has cover art instead. Record it again once the renderer is back. (${detail})`,
        );
      } finally {
        finishAudioJobPreview(job.jobId, painted);
      }
      if (painted) {
        bake.finish("paint");
        await saveRates();
        const proxy = ProxyManager.createProxy(
          job.albumId,
          { bakedFilePath: outputPath },
          job.ttlMs,
        );
        return {
          proxyId: proxy.id,
          filePath: outputPath,
          expiresAt: proxy.expiresAt(ProxyManager.PROXY_TIMEOUT).toISOString(),
        };
      }
    }
    bake.start("video");
    if (plan && mixedAudioPath) {
      await bakeStillsOverAudioMp4({
        imagePath: coverPath,
        imagePaths: perTrackCovers ? imagePaths : undefined,
        audioPath: mixedAudioPath,
        stillDurationsMs: timelineMs,
        outputPath,
        audioBitrate: audioBitrate(),
        workDir,
        percentFrom: CROSSFADE_PERCENT_CEILING,
        percentTo: 99,
        onProgress: (info) => reportJoin(info, "Recording", "video", info.outTimeMs),
      });
    } else {
      await bakeAlbumMp4({
        imagePath: coverPath,
        imagePaths: perTrackCovers ? imagePaths : undefined,
        trackPaths,
        outputPath,
        audioBitrate: audioBitrate(),
        workDir,
        durationsMs,
        onProgress: (info) => reportJoin(info, "Joining", "video", info.outTimeMs),
      });
    }
    await joinWrite;
    bake.finish("video");
    await saveRates();

    const proxy = ProxyManager.createProxy(
      job.albumId,
      { bakedFilePath: outputPath, visualsSkipped: visual.visualize },
      job.ttlMs,
    );
    return {
      proxyId: proxy.id,
      filePath: outputPath,
      expiresAt: proxy.expiresAt(ProxyManager.PROXY_TIMEOUT).toISOString(),
    };
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function deleteBakedFile(filePath: string): Promise<void> {
  await unlink(filePath).catch(() => undefined);
}
