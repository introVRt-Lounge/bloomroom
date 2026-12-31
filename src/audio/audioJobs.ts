import { withoutContributor, type TapeContributor } from "./tapeContributors";
import { randomBytes } from "crypto";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import type { BakeStage } from "./bakeStages";
import type { MixTimeline } from "./mixTimeline";

export type AudioJobStatus = "queued" | "baking" | "ready" | "failed";

export type AudioJobPhase = "queued" | "prepare" | "join" | "ready" | "failed";

export type AudioTrackStage =
    | "waiting"
    | "downloading"
    | "checking"
    | "normalizing"
    | "ready"
    | "skipped"
    | "joining"
    | "done";

export interface AudioJobProgress {
    phase: AudioJobPhase;
    percent: number;
    label: string;
    current?: number;
    total?: number;
    /** Each step of this bake, with its own count where it has one. */
    stages?: BakeStage[];
    /** When the job should finish, from measured rates; absent until that can be said. */
    etaAt?: string;
}

export interface AudioJobResult {
    proxyId: string;
    filePath: string;
    expiresAt?: string;
}

export interface AudioJobTrack {
    itemId: string;
    name: string | null;
    artist: string | null;
    stage?: AudioTrackStage;
    percent?: number;
}

export interface AudioJobRecord {
    jobId: string;
    albumId: string;
    ttlMs: number;
    status: AudioJobStatus;
    createdAt: string;
    updatedAt: string;
    error?: string;
    result?: AudioJobResult;
    tracks?: AudioJobTrack[];
    progress?: AudioJobProgress;
    /**
     * Set when the bake finished but something it was asked for could not be
     * done - visuals being the case that happens. The bake is still a success,
     * so this is not `error`, but the operator asked for a thing they did not
     * get and must be told which.
     */
    warning?: string;
    /** What actually went on tape; absent on jobs baked before #248. */
    timeline?: MixTimeline;
    /** Who asked for this recording, and anyone on the tape it repeats. */
    contributors?: TapeContributor[];
}

type AudioRunner = (job: AudioJobRecord) => Promise<AudioJobResult>;
/** Injected so the job store stays free of ledger imports (and testable). */
type AudioJobRecorder = (job: AudioJobRecord) => Promise<unknown>;

const jobs = new Map<string, AudioJobRecord>();
let storePath: string | null = null;
let runner: AudioRunner | null = null;
let recorder: AudioJobRecorder | null = null;

function stamp(): string {
    const d = new Date();
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    return (
        `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
        `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
    );
}

function newJobId(): string {
    return `${stamp()}-${randomBytes(4).toString("hex")}`;
}

async function persist(): Promise<void> {
    if (!storePath) return;
    const payload = JSON.stringify([...jobs.values()], null, 0);
    await mkdir(path.dirname(storePath), { recursive: true });
    await writeFile(storePath, payload, "utf8");
}

export function configureAudioJobs(opts: {
    storePath?: string;
    runner: AudioRunner;
    recorder?: AudioJobRecorder;
}): void {
    storePath = opts.storePath || null;
    runner = opts.runner;
    recorder = opts.recorder || null;
}

export function resetAudioJobsForTests(): void {
    jobs.clear();
    storePath = null;
    runner = null;
    recorder = null;
}

export async function loadAudioJobs(): Promise<void> {
    if (!storePath) return;
    try {
        const raw = await readFile(storePath, "utf8");
        const rows = JSON.parse(raw) as AudioJobRecord[];
        if (!Array.isArray(rows)) return;
        for (const row of rows) {
            if (!row?.jobId) continue;
            if (row.status === "queued" || row.status === "baking") {
                row.status = "failed";
                row.error = row.error || "The server restarted while this was being made";
                row.updatedAt = new Date().toISOString();
            }
            jobs.set(row.jobId, row);
        }
        await persist();
        console.log(`AudioJobs loaded ${jobs.size} job(s) from disk`);
    } catch (err: unknown) {
        const code = err && typeof err === "object" && "code" in err ? (err as { code?: string }).code : "";
        if (code !== "ENOENT") {
            console.warn("AudioJobs load failed:", err);
        }
    }
}

export function getAudioJob(jobId: string): AudioJobRecord | undefined {
    return jobs.get(jobId);
}

export async function setAudioJobTracks(jobId: string, tracks: AudioJobTrack[]): Promise<void> {
    await updateJob(jobId, { tracks });
}

export async function setAudioJobTimeline(jobId: string, timeline: MixTimeline): Promise<void> {
    await updateJob(jobId, { timeline });
}

/** Record that the bake succeeded without something the operator asked for. */
export async function setAudioJobWarning(jobId: string, warning: string): Promise<void> {
    await updateJob(jobId, { warning });
}

/** The recording jobs hold the same names as the tapes made from them. */
export async function forgetJobContributor(discordUserId: string): Promise<void> {
    let touched = false;
    for (const job of jobs.values()) {
        if (!job.contributors?.some((c) => c.discordUserId === discordUserId)) continue;
        job.contributors = withoutContributor(job.contributors, discordUserId);
        touched = true;
    }
    if (touched) await persist();
}

export function createAudioJob(opts: {
    albumId: string;
    ttlMs: number;
    contributors?: TapeContributor[];
}): AudioJobRecord {
    const now = new Date().toISOString();
    const job: AudioJobRecord = {
        jobId: newJobId(),
        albumId: opts.albumId,
        ttlMs: opts.ttlMs,
        contributors: opts.contributors,
        status: "queued",
        createdAt: now,
        updatedAt: now,
        progress: {
            phase: "queued",
            percent: 0,
            label: "Queued",
        },
    };
    jobs.set(job.jobId, job);
    void persist();
    return job;
}

async function updateJob(
    jobId: string,
    patch: Partial<AudioJobRecord>,
): Promise<AudioJobRecord | undefined> {
    const cur = jobs.get(jobId);
    if (!cur) return undefined;
    const next = {
        ...cur,
        ...patch,
        updatedAt: new Date().toISOString(),
    };
    jobs.set(jobId, next);
    await persist();
    return next;
}

/** Bakes this process is working on now; a restart would lose them. */
const running = new Set<string>();

export function runningAudioJobs(): number {
    return running.size;
}

export function startAudioJob(jobId: string): void {
    if (!runner) {
        void updateJob(jobId, {
            status: "failed",
            error: "Recording is not set up on this server",
        });
        return;
    }
    const job = jobs.get(jobId);
    if (!job) return;

    running.add(jobId);
    void (async () => {
        try {
            await updateJob(jobId, {
                status: "baking",
                error: undefined,
                progress: {
                    phase: "prepare",
                    percent: 1,
                    label: "Starting",
                },
            });
            const result = await runner!(job);
            const latest = jobs.get(jobId);
            const tracks = (latest?.tracks || []).map((track) =>
                track.stage === "skipped"
                    ? track
                    : { ...track, stage: "done" as const, percent: 100 },
            );
            await updateJob(jobId, {
                status: "ready",
                result,
                error: undefined,
                tracks,
                progress: {
                    phase: "ready",
                    percent: 100,
                    label: "Ready",
                },
            });
            console.log(`Album bake ready job=${jobId} proxy=${result.proxyId}`);
            await recordFinishedJob(jobId);
        } catch (err) {
            const message = err instanceof Error ? err.message : "Could not make the link";
            console.error(`Album bake failed job=${jobId}:`, err);
            await updateJob(jobId, {
                status: "failed",
                error: message,
                progress: {
                    phase: "failed",
                    percent: 0,
                    label: message,
                },
            });
            await recordFinishedJob(jobId);
        }
    })().finally(() => running.delete(jobId));
}

/**
 * History is recorded here rather than at the route, so every bake path -
 * album, track, radio, genre, mix cart - lands in the ledger without each
 * caller remembering to.
 */
async function recordFinishedJob(jobId: string): Promise<void> {
    const finished = jobs.get(jobId);
    if (!finished || !recorder) return;
    try {
        await recorder(finished);
    } catch (err) {
        console.warn(`Listen ledger record failed job=${jobId}:`, err);
    }
}

export async function updateAudioJobProgress(
    jobId: string,
    progress: AudioJobProgress,
    tracks?: AudioJobTrack[],
): Promise<AudioJobRecord | undefined> {
    const cur = jobs.get(jobId);
    if (!cur) return undefined;
    if (cur.status === "ready" || cur.status === "failed") return cur;
    return updateJob(jobId, tracks ? { progress, tracks } : { progress });
}

/** The newest frame of each render in flight. */
const previews = new Map<string, { jpeg: Buffer; seq: number }>();

/**
 * Frames kept from a render so they can be looked through afterwards (#342),
 * spread evenly over it: when full, every other one goes and the spacing
 * doubles. Memory only, and only for the last few renders.
 */
type Strip = { frames: Map<number, Buffer>; every: number };
const strips = new Map<string, Strip>();
const STRIPS_KEPT = 4;

/** At least two frames a track once thinned, within 48 to 160 (a few MB). */
export function stripCapacity(trackCount: number): number {
    return Math.min(160, Math.max(48, 4 * trackCount));
}

function keepFrame(jobId: string, seq: number, jpeg: Buffer): void {
    let strip = strips.get(jobId);
    if (!strip) {
        strip = { frames: new Map(), every: 1 };
        strips.set(jobId, strip);
        for (const old of [...strips.keys()].slice(0, -STRIPS_KEPT)) strips.delete(old);
    }
    if ((seq - 1) % strip.every !== 0) return;
    strip.frames.set(seq, jpeg);
    if (strip.frames.size > stripCapacity(jobs.get(jobId)?.tracks?.length ?? 0)) {
        strip.every *= 2;
        for (const kept of [...strip.frames.keys()]) {
            if ((kept - 1) % strip.every !== 0) strip.frames.delete(kept);
        }
    }
}

export function setAudioJobPreview(jobId: string, jpeg: Buffer): void {
    const cur = previews.get(jobId);
    if (cur?.jpeg.equals(jpeg)) return;
    const seq = (cur?.seq ?? 0) + 1;
    previews.set(jobId, { jpeg, seq });
    keepFrame(jobId, seq, jpeg);
}

export function getAudioJobPreview(jobId: string): Buffer | undefined {
    return previews.get(jobId)?.jpeg;
}

export function getAudioJobFrame(jobId: string, seq: number): Buffer | undefined {
    return strips.get(jobId)?.frames.get(seq);
}

/** The render is over. A strip is only kept for a video that was painted. */
export function finishAudioJobPreview(jobId: string, painted: boolean): void {
    const last = previews.get(jobId);
    if (!painted) strips.delete(jobId);
    else if (last) strips.get(jobId)?.frames.set(last.seq, last.jpeg);
    previews.delete(jobId);
}

export function audioJobPublicView(job: AudioJobRecord) {
    return {
        jobId: job.jobId,
        albumId: job.albumId,
        status: job.status,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        error: job.error,
        warning: job.warning,
        proxyId: job.result?.proxyId,
        expiresAt: job.result?.expiresAt,
        statusUrl: `/albums/jobs/${job.jobId}`,
        tracks: job.tracks || [],
        previewSeq: previews.get(job.jobId)?.seq,
        frames: [...(strips.get(job.jobId)?.frames.keys() ?? [])],
        timeline: job.timeline,
        progress: job.progress || {
            phase: job.status === "ready" ? "ready" : job.status === "failed" ? "failed" : "queued",
            percent: job.status === "ready" ? 100 : 0,
            label: job.status === "ready" ? "Ready" : job.status === "failed" ? job.error || "Failed" : "Queued",
        },
    };
}
