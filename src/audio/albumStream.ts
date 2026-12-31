/**
 * Download album, track, or Instant Mix audio + a still cover, bake one MP4,
 * mint a file-backed capability.
 */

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
  probeTrackLoudness,
  probeTrackSilence,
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
import { planKeyShifts, stripKeyShiftBakeKey, transposeKey } from "./camelot";
import { readGrids, writeGrid, sourceStamp } from "./djGridStore";
import {
  analyzeTracksDj,
  djAnalyzerConfigured,
  TRANSITION_BEATS,
  type DjTrackReport,
} from "./djAnalyze";
import {
  describeDjSet,
  describeExemptFit,
  describeUnfitReason,
  planDjSet,
  planUntilFit,
} from "./djSetPlan";
import { readSections, type TrackSections } from "./djSections";
import {
  chooseSetOrder,
  describeSetOrder,
  selectIncompatibleTracks,
  stripSetOrderBakeKey,
  type OrderableTrack,
} from "./djSetOrder";
import {
  setAudioJobTimeline,
  setAudioJobTracks,
  setAudioJobWarning,
  updateAudioJobProgress,
  type AudioJobRecord,
  type AudioJobResult,
  type AudioJobTrack,
} from "./audioJobs";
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
      throw new Error("Mix cart tracks are no longer in the library");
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
    throw new Error("This mix bake expired. Open Instant Mix again.");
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
  const shifting = stripKeyShiftBakeKey(visual.bakeKey);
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
  const stages: Array<Pick<AudioJobTrack, "stage" | "percent">> =
    source.tracks.map(() => ({
      stage: "waiting",
      percent: 0,
    }));
  await setAudioJobTracks(job.jobId, trackRows(source.tracks, stages));
  await updateAudioJobProgress(job.jobId, {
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
    ): Promise<void> => {
      for (const itemId of itemIds) {
        if (await tryFetchCover(itemId, dest)) return;
      }
      await writeFallbackCover(dest);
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
    for (let i = 0; i < total; i++) {
      const track = source.tracks[i];
      const raw = path.join(workDir, `raw-${String(i + 1).padStart(3, "0")}`);
      const dest = path.join(
        workDir,
        `track-${String(i + 1).padStart(3, "0")}.wav`,
      );
      stages[i] = { stage: "downloading", percent: 10 };
      await updateAudioJobProgress(
        job.jobId,
        {
          phase: "prepare",
          percent: preparePercent(i, total),
          label: `Downloading track ${i + 1} of ${total}: ${track.name || "Untitled"}`,
          current: i + 1,
          total,
        },
        trackRows(source.tracks, stages),
      );
      await downloadToFile(() => client.buildStaticAudioUrl(track.itemId), raw);
      stages[i] = { stage: "checking", percent: 40 };
      await updateAudioJobProgress(
        job.jobId,
        {
          phase: "prepare",
          percent: preparePercent(i + 0.4, total),
          label: `Checking track ${i + 1} of ${total}: ${track.name || "Untitled"}`,
          current: i + 1,
          total,
        },
        trackRows(source.tracks, stages),
      );
      const silence = await probeTrackSilence(raw);
      if (isMostlySilent(silence)) {
        stages[i] = { stage: "skipped", percent: 100 };
        drop(track, "mostly silent");
        await updateAudioJobProgress(
          job.jobId,
          {
            phase: "prepare",
            percent: preparePercent(i + 1, total),
            label: `Skipped silent track ${i + 1} of ${total}`,
            current: i + 1,
            total,
          },
          trackRows(source.tracks, stages),
        );
        continue;
      }
      stages[i] = { stage: "normalizing", percent: 70 };
      await updateAudioJobProgress(
        job.jobId,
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
          await fetchCover(candidates, trackCover);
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
      analysis.push({
        durationMs,
        headSilenceMs: Math.round(silence.headSilenceSec * 1000),
        tailSilenceMs: Math.round(silence.tailSilenceSec * 1000),
        integratedLufs: loudness?.integratedLufs ?? null,
        truePeakDb: loudness?.truePeakDb ?? null,
      });
      await updateAudioJobProgress(
        job.jobId,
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
      throw new Error("Every mix track was silent or unreadable");
    await setAudioJobTracks(
      job.jobId,
      joinProgressTracks(source.tracks, keptSourceIndexes, {
        trackIndex: 0,
        trackPercent: 0,
      }),
    );

    const outputPath = path.join(bakeRoot, `${job.jobId}.mp4`);
    if (wantsAnalysis && trackPaths.length) {
      // One pass for the set, spread across the ring. Serially against a
      // single host, a twenty track mix is about twenty minutes before
      // the bake starts.
      await updateAudioJobProgress(job.jobId, {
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
        // A miss must not be worse than a cold start. The ring being
        // down with 19 of 20 grids in hand used to fail the whole
        // bake, while 20 of 20 succeeded - exactly backwards. The
        // planner already degrades on a null report, so let it.
        try {
          const fresh = await analyzeTracksDj(
            pending.map((slot) => trackPaths[slot]),
            {
              onDone: (done, count) => {
                void updateAudioJobProgress(job.jobId, {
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
            analysed[slot] = report;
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

    // Arrange the running order before planning the joins: the analysis knows
    // which pairs mix, so a clashing selection gets rearranged rather than
    // played as handed and flagged afterwards. Reusable because dropping an
    // unfit track (#242) can put two tracks that were never meant to be
    // adjacent next to each other - same-artist, same-song, or just a worse
    // pair than the ones the drop removed - so the survivors need the same
    // pass run again, not just a gap closed over.
    const reorderForBestFit = async (): Promise<void> => {
      if (
        !(
          continuous.continuous &&
          !running.keepOrder &&
          reports.length === analysis.length &&
          analysis.length > 2
        )
      ) {
        return;
      }
      const orderable: OrderableTrack[] = analysis.map((row, i) => {
        // Order by the median interval, not by a fitted grid.
        //
        // A least-squares fit over the whole track is the right tool for
        // beat matching and the wrong one here. Beat trackers drop beats
        // through breakdowns and quiet passages; every dropped beat puts a
        // discontinuity in the index-to-time mapping, which tilts the slope
        // and reports the tempo LOW. Measured over 7,758 analysed tracks:
        // 791 of them - 10.2% - come out more than 5% under, the worst by
        // 45 BPM, and a mid-track window does not rescue it because the gaps
        // are spread through the track rather than sitting at the edges.
        //
        // The median interval is immune: a dropped beat is one long interval
        // among hundreds. On the 3,093 tracks where the fit IS trustworthy
        // the two agree to 1.26 BPM at the median and 3.3 at p99, and
        // tempoScore compares ratios with a tolerance, so that is noise.
        //
        // This does not contradict the fitting done for joins. There the
        // requirement is telling 137.886 from 135.778 well enough that a
        // 32-beat transition does not flam, which the 10 ms grid defeats -
        // so djSetPlan fits locally around each cue and rejects the join
        // when residualRmsMs says the fit cannot be trusted. Ordering has no
        // such precision requirement and no such guard.
        return {
          bpm: reports[i]?.medianBpm ?? null,
          key: reports[i]?.key ?? null,
          loudnessLufs: row.integratedLufs ?? null,
          artist: kept[i]?.artist ?? null,
          name: kept[i]?.name ?? null,
        };
      });
      const chosen = chooseSetOrder(orderable);
      console.log(
        `DJ order job=${job.jobId} ${describeSetOrder(orderable, chosen)}`,
      );
      if (chosen.changed) {
        const take = <T>(rows: T[]): T[] => chosen.order.map((at) => rows[at]);
        const reordered = {
          kept: take(kept),
          keptSourceIndexes: take(keptSourceIndexes),
          trackPaths: take(trackPaths),
          durationsMs: take(durationsMs),
          analysis: take(analysis),
          reports: take(reports),
          // Covers only exist on the per-track and visual paths.
          imagePaths:
            imagePaths.length === analysis.length
              ? take(imagePaths)
              : imagePaths,
        };
        kept.splice(0, kept.length, ...reordered.kept);
        keptSourceIndexes.splice(
          0,
          keptSourceIndexes.length,
          ...reordered.keptSourceIndexes,
        );
        trackPaths.splice(0, trackPaths.length, ...reordered.trackPaths);
        durationsMs.splice(0, durationsMs.length, ...reordered.durationsMs);
        analysis.splice(0, analysis.length, ...reordered.analysis);
        reports.splice(0, reports.length, ...reordered.reports);
        imagePaths.splice(0, imagePaths.length, ...reordered.imagePaths);
        await setAudioJobTracks(
          job.jobId,
          joinProgressTracks(source.tracks, keptSourceIndexes, {
            trackIndex: 0,
            trackPercent: 0,
          }),
        );
      }
    };
    // A track whose tempo cannot bridge to a single other candidate is not
    // something ordering can fix by placing it better (#242): the real case
    // that found this was six housemates at 120-130.435 BPM and one at
    // 142.857, scoring a flat 0 against every one of them. Checked before the
    // first reorder, so chooseSetOrder never has to make the best of a track
    // that was never going to fit anywhere in this pool.
    if (continuous.continuous && reports.length === analysis.length && analysis.length > 2) {
      const dropAt = selectIncompatibleTracks(
        reports.map((report) => ({ bpm: report?.medianBpm ?? null })),
      );
      if (dropAt.length) {
        const dropSet = new Set(dropAt);
        dropAt.forEach((i) => {
          const reason = `tempo (${reports[i]?.medianBpm ?? "?"} BPM) does not bridge to any other track in the pool`;
          console.log(`DJ drop job=${job.jobId} track="${kept[i]?.name || "?"}" ${reason}`);
          drop(kept[i], reason);
          stages[keptSourceIndexes[i]] = { stage: "skipped", percent: 100 };
        });
        const surviveIndexes = kept.map((_, i) => i).filter((i) => !dropSet.has(i));
        const take = <T>(rows: T[]): T[] => surviveIndexes.map((at) => rows[at]);
        kept.splice(0, kept.length, ...take(kept));
        keptSourceIndexes.splice(0, keptSourceIndexes.length, ...take(keptSourceIndexes));
        trackPaths.splice(0, trackPaths.length, ...take(trackPaths));
        durationsMs.splice(0, durationsMs.length, ...take(durationsMs));
        analysis.splice(0, analysis.length, ...take(analysis));
        reports.splice(0, reports.length, ...take(reports));
        if (imagePaths.length === surviveIndexes.length + dropAt.length) {
          imagePaths.splice(0, imagePaths.length, ...take(imagePaths));
        }
        await setAudioJobTracks(
          job.jobId,
          joinProgressTracks(source.tracks, keptSourceIndexes, {
            trackIndex: 0,
            trackPercent: 0,
          }),
        );
      }
    }
    await reorderForBestFit();
    const planSet = () =>
      wantsAnalysis && reports.length === analysis.length && analysis.length > 1
        ? planDjSet(reports, {
            transitionBeats: TRANSITION_BEATS,
            cues: continuous.continuous,
          })
        : null;
    let set = !continuous.continuous
      ? planSet()
      : await planUntilFit(planSet, async (dropAt, unfit) => {
          const dropSet = new Set(dropAt);
          dropAt.forEach((i) => {
            const reason = describeUnfitReason(unfit.rows[i], i === unfit.rows.length - 1, i === 0);
            console.log(`DJ drop job=${job.jobId} track="${kept[i]?.name || "?"}" ${reason}`);
            drop(kept[i], reason);
            stages[keptSourceIndexes[i]] = { stage: "skipped", percent: 100 };
          });
          const surviveIndexes = kept.map((_, i) => i).filter((i) => !dropSet.has(i));
          const take = <T>(rows: T[]): T[] => surviveIndexes.map((at) => rows[at]);
          kept.splice(0, kept.length, ...take(kept));
          keptSourceIndexes.splice(0, keptSourceIndexes.length, ...take(keptSourceIndexes));
          trackPaths.splice(0, trackPaths.length, ...take(trackPaths));
          durationsMs.splice(0, durationsMs.length, ...take(durationsMs));
          analysis.splice(0, analysis.length, ...take(analysis));
          reports.splice(0, reports.length, ...take(reports));
          if (imagePaths.length === surviveIndexes.length + dropAt.length) {
            imagePaths.splice(0, imagePaths.length, ...take(imagePaths));
          }
          await setAudioJobTracks(
            job.jobId,
            joinProgressTracks(source.tracks, keptSourceIndexes, {
              trackIndex: 0,
              trackPercent: 0,
            }),
          );
          // The survivors may now sit next to a track they were never ordered
          // against - the ones that used to separate them are gone.
          await reorderForBestFit();
        });
    // After the order and the drops are settled: a shift only ever answers the
    // neighbour a track ends up with.
    let shifted = 0;
    if (set && shifting.keyShift) {
      planKeyShifts(reports.map((report) => report?.key)).forEach((shift, i) => {
        const report = reports[i];
        if (!shift || !report) return;
        const key = transposeKey(report.key, shift);
        console.log(`DJ key shift job=${job.jobId} track="${kept[i]?.name || "?"}" ${report.key} -> ${key}`);
        analysis[i].keyShift = shift;
        reports[i] = { ...report, key };
        shifted += 1;
      });
      // Joins judge keys, so plan again on the keys as they will sound.
      if (shifted) set = planSet();
    }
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
          })
        : null;
    /** Crossfaded sets compress the timeline, so screen time per track shrinks. */
    const timelineMs = plan ? plan.stillDurationsMs : durationsMs;
    await setAudioJobTimeline(
      job.jobId,
      buildMixTimeline({ tracks: kept, plan, durationsMs, rows: set?.rows, dropped }),
    );

    let lastJoinUpdate = 0;
    let joinWrite = Promise.resolve();
    const reportJoin = (
      info: { percent: number; trackIndex: number; trackPercent: number },
      verb: string,
    ) => {
      const now = Date.now();
      if (now - lastJoinUpdate < 400 && info.percent < 99) return;
      lastJoinUpdate = now;
      const current = kept[info.trackIndex];
      const sourceIndex = keptSourceIndexes[info.trackIndex] ?? info.trackIndex;
      joinWrite = joinWrite
        .then(() =>
          updateAudioJobProgress(
            job.jobId,
            {
              phase: "join",
              percent: info.percent,
              label: `${verb} track ${sourceIndex + 1} of ${source.tracks.length}: ${current?.name || "Untitled"} · ${info.trackPercent}%`,
              current: sourceIndex + 1,
              total: source.tracks.length,
            },
            joinProgressTracks(source.tracks, keptSourceIndexes, info),
          ),
        )
        .then(() => undefined);
    };

    let mixedAudioPath: string | null = null;
    if (plan) {
      await updateAudioJobProgress(job.jobId, {
        phase: "join",
        percent: CROSSFADE_PERCENT_FLOOR,
        label:
          (set && continuous.continuous
            ? `Mixing ${kept.length} tracks into one continuous set`
            : set
              ? `Beatmatching and crossfading ${kept.length} tracks into one set`
              : `Crossfading ${kept.length} tracks into one set`) +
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
          );
        },
      });
      await joinWrite;
      // The mixed WAV replaces the per-track WAVs; a 100 track set would
      // otherwise hold both copies on disk at once.
      await Promise.all(
        trackPaths.map((trackPath) => unlink(trackPath).catch(() => undefined)),
      );
    }

    if (visual.visualize) {
      await updateAudioJobProgress(job.jobId, {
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
      await updateAudioJobProgress(job.jobId, {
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
        });
      } catch (err) {
        // The visual bakers run on separate GPU hosts that are not always
        // awake. By this point the audio is mixed and a long render is
        // sitting right there, so throwing it away because the decoration
        // failed is the wrong trade. Fall through to the cover-art render
        // and say plainly what was dropped.
        painted = false;
        // A half-written MP4 must not be what the next render appends to.
        await unlink(outputPath).catch(() => undefined);
        const detail = err instanceof Error ? err.message : String(err);
        console.warn(
          `Visuals skipped for job=${job.jobId}; baking cover art instead: ${detail}`,
        );
        await setAudioJobWarning(
          job.jobId,
          `Visuals were skipped - no visual baker answered. The mix is complete with cover art instead. (${detail})`,
        );
      }
      if (painted) {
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
        onProgress: (info) => reportJoin(info, "Baking"),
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
        onProgress: (info) => reportJoin(info, "Joining"),
      });
    }
    await joinWrite;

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
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function deleteBakedFile(filePath: string): Promise<void> {
  await unlink(filePath).catch(() => undefined);
}
