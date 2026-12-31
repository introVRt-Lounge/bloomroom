/**
 * Analyse the cart tracks that have no analysis, reporting each real step
 * (#288). The result is stored where the bake looks, so this is the bake's own
 * first stage done early.
 */

import { analyzeConcurrency, healthyAnalyzers, type DjTrackReport } from "./djAnalyze";
import { hasGrid, sourceStamp, writeGrid } from "./djGridStore";
import { analyseOne, DamagedTrackError, MissingTrackError } from "./djPrewarm";
import { cartRows, type LibraryLookup } from "./mixBuddyService";

export type ListenStage = "known" | "waiting" | "fetching" | "listening" | "heard" | "failed";

export type ListenEvent = { itemId: string; stage: ListenStage; detail?: string };

type Analyse = (base: string, itemId: string, onListening: () => void) => Promise<DjTrackReport | null>;

/** Shared, so reopening the dialog joins an analysis instead of repeating it. */
const inFlight = new Map<string, Promise<string | null>>();

/** Null on success, otherwise why not, in plain words. */
async function hear(
    itemId: string,
    stamp: string,
    hosts: string[],
    analyse: Analyse,
    onListening: () => void,
): Promise<string | null> {
    for (const base of hosts) {
        try {
            const report = await analyse(base, itemId, onListening);
            if (report) {
                writeGrid(itemId, stamp, report);
                return null;
            }
        } catch (error) {
            console.warn(`Mix buddy could not analyse ${itemId} on ${base}:`, error instanceof Error ? error.message : error);
            if (error instanceof MissingTrackError) return "the file could not be fetched from the library";
            if (error instanceof DamagedTrackError) return "the file is damaged and cannot be decoded";
        }
    }
    return "the listening service could not read it";
}

export async function listenToCart(
    trackIds: string[],
    opts: {
        lookup: LibraryLookup;
        emit: (event: ListenEvent) => void;
        shouldStop?: () => boolean;
        analyse?: Analyse;
        hosts?: () => Promise<string[]>;
    },
): Promise<void> {
    const rows = await cartRows(trackIds, opts.lookup);
    const pending: Array<{ itemId: string; stamp: string }> = [];
    for (const itemId of trackIds) {
        const row = rows.get(itemId);
        if (!row) {
            opts.emit({ itemId, stage: "failed", detail: "it is no longer in the library" });
            continue;
        }
        const stamp = sourceStamp({ runtimeTicks: row.runtimeTicks });
        if (hasGrid(itemId, stamp)) opts.emit({ itemId, stage: "known" });
        else {
            opts.emit({ itemId, stage: "waiting" });
            pending.push({ itemId, stamp });
        }
    }
    if (!pending.length) return;

    const hosts = await (opts.hosts ?? healthyAnalyzers)();
    if (!hosts.length) {
        for (const { itemId } of pending) {
            opts.emit({ itemId, stage: "failed", detail: "the listening service is not available" });
        }
        return;
    }

    let next = 0;
    const worker = async (slot: number): Promise<void> => {
        while (next < pending.length && !opts.shouldStop?.()) {
            const { itemId, stamp } = pending[next++];
            opts.emit({ itemId, stage: "fetching" });
            const onListening = () => opts.emit({ itemId, stage: "listening" });
            let job = inFlight.get(itemId);
            if (job) onListening();
            else {
                // Each worker starts on its own host so the ring fills evenly.
                const ring = hosts.map((_, i) => hosts[(slot + i) % hosts.length]);
                job = hear(itemId, stamp, ring, opts.analyse ?? analyseOne, onListening).finally(() =>
                    inFlight.delete(itemId),
                );
                inFlight.set(itemId, job);
            }
            const failure = await job.catch(() => "the analysis could not be saved");
            opts.emit(failure ? { itemId, stage: "failed", detail: failure } : { itemId, stage: "heard" });
        }
    };
    const workers = Math.min(analyzeConcurrency(hosts.length), pending.length, 4);
    await Promise.all(Array.from({ length: workers }, (_, slot) => worker(slot)));
}
