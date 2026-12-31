/**
 * The steps of one bake, what each has really done, and when the whole job
 * should finish. Every estimate comes from a measured rate: the running step's
 * own pace, or how long that step took on earlier bakes. When any remaining
 * step has neither, there is no estimate.
 */

import { readFileSync } from "fs";
import { writeFile } from "fs/promises";
import path from "path";

export type BakeStageId = "prepare" | "grids" | "mix" | "paint" | "video";

export type BakeStageState = "done" | "current" | "todo";

export type BakeStage = {
    id: BakeStageId;
    label: string;
    state: BakeStageState;
    /** A real count for this step, when it has one. */
    done?: number;
    total?: number;
    /** "time" counts are milliseconds of audio. */
    unit?: "tracks" | "time";
};

/** Wall seconds per second of audio, per step, plus mix length over source length. */
export type BakeRates = Partial<Record<BakeStageId | "mixShare", number>>;

/** A step's own pace means nothing until it has run this long and this far. */
const LIVE_AFTER_MS = 10_000;
const LIVE_AFTER_SHARE = 0.05;

function ratesPath(): string {
    // Beside the job store, so it survives the container being replaced.
    return path.join(path.dirname(process.env.PROXY_STORE_PATH || "./data/proxies.json"), "bake-rates.json");
}

export function readBakeRates(file = ratesPath()): BakeRates {
    try {
        const parsed = JSON.parse(readFileSync(file, "utf8"));
        return parsed && typeof parsed === "object" ? (parsed as BakeRates) : {};
    } catch {
        return {};
    }
}

type Row = BakeStage & {
    /** Seconds of audio this step works through; null until known. */
    audioSec: number | null;
    startedAt: number | null;
    /** 0..1, when the step can say. */
    share: number | null;
};

export class BakeStageTracker {
    private rows: Row[];
    private learned: BakeRates = {};

    constructor(
        stages: Array<{ id: BakeStageId; label: string; unit?: BakeStage["unit"] }>,
        private sourceSec: number,
        private rates: BakeRates = readBakeRates(),
        private now: () => number = Date.now,
    ) {
        this.rows = stages.map((stage) => ({
            ...stage,
            state: "todo",
            audioSec: stage.id === "prepare" || stage.id === "grids" ? sourceSec : null,
            startedAt: null,
            share: null,
        }));
    }

    private row(id: BakeStageId): Row | undefined {
        return this.rows.find((row) => row.id === id);
    }

    /** How much audio a step will work through, once that is known. */
    size(id: BakeStageId, audioSec: number): void {
        const row = this.row(id);
        if (row) row.audioSec = audioSec;
    }

    /** The finished mix is this long; the steps after planning work through it. */
    mixLength(mixSec: number): void {
        for (const id of ["mix", "paint", "video"] as const) this.size(id, mixSec);
        if (this.sourceSec > 0) this.learned.mixShare = mixSec / this.sourceSec;
    }

    add(id: BakeStageId, label: string, unit: BakeStage["unit"], audioSec: number): void {
        this.rows.push({ id, label, unit, state: "todo", audioSec, startedAt: null, share: null });
    }

    drop(id: BakeStageId): void {
        this.rows = this.rows.filter((row) => row.id !== id);
    }

    start(id: BakeStageId, total?: number): void {
        for (const row of this.rows) {
            if (row.state === "current" && row.id !== id) this.finish(row.id);
        }
        const row = this.row(id);
        if (!row || row.state === "current") return;
        row.state = "current";
        row.startedAt = this.now();
        if (total != null) {
            row.total = total;
            row.done = 0;
        }
    }

    /** `share` is how far the step is by audio, when the count is not a fair measure of it. */
    progress(id: BakeStageId, done: number, total: number, share = total > 0 ? done / total : 0): void {
        const row = this.row(id);
        if (!row) return;
        row.done = done;
        row.total = total;
        row.share = Math.max(0, Math.min(1, share));
    }

    /** A step that failed or was skipped teaches nothing about its pace. */
    finish(id: BakeStageId, { learn = true } = {}): void {
        const row = this.row(id);
        if (!row || row.state !== "current") return;
        row.state = "done";
        if (row.total != null) row.done = row.total;
        const sec = (this.now() - (row.startedAt ?? this.now())) / 1000;
        if (learn && row.audioSec && sec > 1) this.learned[id] = sec / row.audioSec;
    }

    private remainingSec(row: Row): number | null {
        const past = this.rates[row.id];
        const share = this.rates.mixShare;
        const audioSec =
            row.audioSec ?? (share != null && this.sourceSec > 0 ? this.sourceSec * share : null);
        const expected = past != null && audioSec != null ? past * audioSec : null;
        if (row.state !== "current") return expected;
        const elapsedMs = this.now() - (row.startedAt ?? this.now());
        if (row.share != null && row.share >= LIVE_AFTER_SHARE && elapsedMs >= LIVE_AFTER_MS) {
            return ((elapsedMs / 1000) * (1 - row.share)) / row.share;
        }
        if (expected == null) return null;
        // Out-running the history means the history is wrong for this job.
        const left = expected - elapsedMs / 1000;
        return left > 0 ? left : null;
    }

    /** ISO time the job should finish, or undefined when that cannot yet be said. */
    eta(): string | undefined {
        let sec = 0;
        for (const row of this.rows) {
            if (row.state === "done") continue;
            const left = this.remainingSec(row);
            if (left == null) return undefined;
            sec += left;
        }
        return sec > 0 ? new Date(this.now() + sec * 1000).toISOString() : undefined;
    }

    snapshot(): BakeStage[] {
        return this.rows.map(({ id, label, state, done, total, unit }) => ({
            id,
            label,
            state,
            ...(done != null && total != null ? { done, total, unit } : {}),
        }));
    }

    /** Fold what this bake measured into the history, averaging with what was there. */
    async save(file = ratesPath()): Promise<void> {
        const rates = readBakeRates(file);
        for (const [key, value] of Object.entries(this.learned) as Array<[keyof BakeRates, number]>) {
            const past = rates[key];
            rates[key] = past == null ? value : (past + value) / 2;
        }
        await writeFile(file, JSON.stringify(rates), "utf8");
    }
}
