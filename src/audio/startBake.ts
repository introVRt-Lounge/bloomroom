/**
 * Hand back the bake that already exists for these options, or start one.
 * Shared by the web app and the Discord Activity (#422).
 */
import ProxyManager from "../jellyfin/proxy/proxyManager";
import { audioJobPublicView, createAudioJob, startAudioJob } from "./audioJobs";
import { composeBakeKey, findReusableBake, type RenderProfile } from "./bakeReuse";
import { djAnalyzerConfigured } from "./djAnalyze";
import type { TapeContributor } from "./tapeContributors";
import { visualBakerConfigured } from "./visualBake";

export const NOT_NOW = "Recording is resting.";

export type StartedBake =
    | { kind: "refused"; error: string }
    | { kind: "reused"; bakeKey: string; proxyId: string; expiresAt: string }
    | { kind: "started"; bakeKey: string; job: ReturnType<typeof audioJobPublicView> };

export function startBake(
    cartKey: string,
    ttlMs: number,
    label: string,
    profile: RenderProfile,
    /** False hands back an existing bake only, and refuses rather than encode. */
    mayEncode = true,
    /** Who is asking, kept with the tape if this records a new one. */
    contributors?: TapeContributor[],
): StartedBake {
    if (profile.visualize && !visualBakerConfigured()) {
        return { kind: "refused", error: "Visualization baker is not configured" };
    }
    if ((profile.beatmatch || profile.continuous) && !djAnalyzerConfigured()) {
        return { kind: "refused", error: "DJ analyser is not configured, so tempo matching is unavailable." };
    }
    const bakeKey = composeBakeKey(cartKey, profile);
    const reused = findReusableBake(ProxyManager.getProxies(), bakeKey);
    if (reused) {
        return {
            kind: "reused",
            bakeKey,
            proxyId: reused.id,
            expiresAt: reused.expiresAt(ProxyManager.PROXY_TIMEOUT).toISOString(),
        };
    }
    if (!mayEncode) return { kind: "refused", error: NOT_NOW };
    const job = createAudioJob({ albumId: bakeKey, ttlMs, contributors });
    console.log(`${label} bake accepted job=${job.jobId} key=${bakeKey}`);
    startAudioJob(job.jobId);
    return { kind: "started", bakeKey, job: audioJobPublicView(job) };
}
