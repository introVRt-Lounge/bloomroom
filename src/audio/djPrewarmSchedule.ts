/**
 * Keep the beat-grid store current without anyone remembering to.
 *
 * Clearing the backlog was a one-off that needed a borrowed GPU. Keeping it
 * clear must not be: every album imported after that pass is invisible to
 * beatmatching until a pre-warm runs, so without a schedule the backlog
 * silently rebuilds until it needs another borrowed GPU.
 *
 * This belongs in the app rather than a host timer. A systemd unit on one
 * machine is tooling for that machine; a station that keeps its own library
 * analysed is a property of the product, and travels with it.
 *
 * Cheap by construction: the pre-warm skips any track that already has a grid,
 * so a night with no new music costs one index refresh and returns.
 */

const HOUR_MS = 60 * 60 * 1000;

/** Default 04:30 local: after a media server's nightly scan, clear of listening. */
const DEFAULT_HOUR = 4;
const DEFAULT_MINUTE = 30;

export type PrewarmScheduleConfig = {
    enabled: boolean;
    hour: number;
    minute: number;
    genres: string[];
};

/** The genres a DJ actually beatmatches. Analysing a whole library is days of CPU. */
export const DEFAULT_PREWARM_GENRES = [
    "house", "tech house", "deep house", "progressive house", "acid house",
    "french house", "techno", "trance", "hard trance", "drum and bass",
    "breakbeat", "eurodance", "electro", "nu-disco", "garage",
];

function parseHhMm(raw: string): { hour: number; minute: number } | null {
    const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) return null;
    return { hour, minute };
}

export function prewarmScheduleConfig(
    env: NodeJS.ProcessEnv = process.env,
): PrewarmScheduleConfig {
    // Off unless asked for: a station that starts analysing a library the
    // moment it boots would be a rude surprise on someone else's hardware.
    const enabled = /^(1|true|yes|on)$/i.test((env.DJ_PREWARM_SCHEDULE || "").trim());
    const at = parseHhMm(env.DJ_PREWARM_AT || "") ?? { hour: DEFAULT_HOUR, minute: DEFAULT_MINUTE };
    const raw = (env.DJ_PREWARM_GENRES || "").split(",").map((g) => g.trim()).filter(Boolean);
    return {
        enabled,
        hour: at.hour,
        minute: at.minute,
        // An explicit empty string means "the whole library", which is a choice
        // someone can make; an unset variable means the dance default.
        genres: env.DJ_PREWARM_GENRES === "" ? [] : raw.length ? raw : DEFAULT_PREWARM_GENRES,
    };
}

/** Milliseconds from `now` until the next occurrence of hour:minute local time. */
export function msUntilNext(hour: number, minute: number, now: Date = new Date()): number {
    const next = new Date(now);
    next.setHours(hour, minute, 0, 0);
    if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
    return next.getTime() - now.getTime();
}

export type PrewarmRunner = (libraryId: string, genres: string[]) => Promise<void>;

/**
 * Run `runner` once per day at the configured time.
 *
 * Returns a stop function. The timer is unref'd so it never holds the process
 * open on its own - a scheduled pass is housekeeping, not a reason to live.
 */
export function startPrewarmSchedule(
    libraryIds: () => string[],
    runner: PrewarmRunner,
    config: PrewarmScheduleConfig = prewarmScheduleConfig(),
): () => void {
    if (!config.enabled) return () => undefined;

    let timer: NodeJS.Timeout | null = null;
    let stopped = false;

    const arm = (delayMs: number): void => {
        if (stopped) return;
        timer = setTimeout(async () => {
            for (const libraryId of libraryIds()) {
                try {
                    await runner(libraryId, config.genres);
                } catch (err) {
                    // One library failing must not cancel the schedule; the
                    // next night is the retry.
                    console.warn(`Scheduled pre-warm failed for ${libraryId}:`, err);
                }
            }
            // Re-arm from the clock rather than adding 24h, so the run time
            // does not drift across daylight-saving changes.
            arm(msUntilNext(config.hour, config.minute));
        }, Math.min(delayMs, HOUR_MS));
        timer.unref?.();

        // setTimeout is capped at ~24.8 days and drifts over long waits, so a
        // delay longer than an hour is re-checked rather than trusted.
        if (delayMs > HOUR_MS) {
            const remaining = delayMs - HOUR_MS;
            clearTimeout(timer);
            timer = setTimeout(() => arm(remaining), HOUR_MS);
            timer.unref?.();
        }
    };

    arm(msUntilNext(config.hour, config.minute));
    console.log(
        `DJ pre-warm scheduled daily at ${String(config.hour).padStart(2, "0")}:` +
            `${String(config.minute).padStart(2, "0")}` +
            `${config.genres.length ? ` (${config.genres.length} genres)` : " (whole library)"}`,
    );
    return () => {
        stopped = true;
        if (timer) clearTimeout(timer);
    };
}
