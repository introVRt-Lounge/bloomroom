/**
 * Persistent beat grids, so a library is analysed once rather than once per bake.
 *
 * Analysis costs about 9 seconds of wall clock per minute of audio. A twenty
 * track mix is two hours of audio, so a first bake spent the best part of
 * twenty minutes before it rendered anything. The analyser's own cache could
 * not help: it is keyed on the normalised WAV bytes, so every bake had to
 * download, decode and normalise a track before it could discover the answer
 * already existed.
 *
 * DJ software settled this long ago - analyse once, keep the result, and mixing
 * becomes a lookup. Nothing off the shelf does headless batch analysis into a
 * reusable store (Mixxx's analysis is GUI-only, rekordbox's store is encrypted),
 * but the storage conventions are settled, so this follows Mixxx's shape: a
 * SQLite table keyed by track identity, carrying the grid, the key and the
 * version of the analyser that produced it.
 *
 * Keyed by Jellyfin item id, not by prepared bytes, so a lookup needs no
 * download. Jellyfin does not hand us a cheap content hash, so the staleness
 * check is the track's runtime: replacing a file with a different length
 * invalidates its grid, replacing it with an identical-length one does not.
 * Removing a name from ACCEPTED_ANALYZERS discards that analyser's grids.
 */

import { evenOctave } from "./beatOctave";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "fs";
import path from "path";
import { ACCEPTED_ANALYZERS, type DjTrackReport } from "./djAnalyze";

/**
 * The analyser this repo ships. To discard grids from an old one, take it out
 * of ACCEPTED_ANALYZERS.
 */
export const ANALYZER_VERSION = ACCEPTED_ANALYZERS[0];
const ACCEPTED_SQL = `analyzerVersion IN (${ACCEPTED_ANALYZERS.map(() => "?").join(",")})`;

export type StoredGrid = DjTrackReport & {
    itemId: string;
    analyzerVersion: string;
    analyzedAt: string;
};

export function djGridStorePath(): string {
    const configured = (process.env.DJ_GRID_STORE_PATH || "").trim();
    if (configured) return configured;
    const store = process.env.PROXY_STORE_PATH || "./data/proxies.json";
    return path.join(path.dirname(store), "dj-grids.db");
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS grids (
    itemId          TEXT PRIMARY KEY,
    sourceStamp     TEXT NOT NULL,
    analyzerVersion TEXT NOT NULL,
    analyzedAt      TEXT NOT NULL,
    durationSec     REAL,
    beatsPerBar     INTEGER NOT NULL,
    medianBpm       REAL,
    musicalKey      TEXT,
    -- Beat times, bar positions and per-beat loudness are parallel arrays of a
    -- few thousand numbers; JSON keeps them one row rather than one table.
    beats           TEXT NOT NULL,
    barPositions    TEXT NOT NULL,
    beatLoudness    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS grids_version ON grids(analyzerVersion);

-- What a bake or the library run measured by reading the audio, kept so the
-- review screen can plan a set without reading it again (#305).
CREATE TABLE IF NOT EXISTS measurements (
    itemId         TEXT PRIMARY KEY,
    sourceStamp    TEXT NOT NULL,
    headSilenceMs  INTEGER,
    tailSilenceMs  INTEGER,
    integratedLufs REAL,
    truePeakDb     REAL
);

-- A pre-warm pass over a library has to survive being interrupted, so it
-- records where it got to rather than starting again.
CREATE TABLE IF NOT EXISTS prewarm_state (
    libraryId TEXT PRIMARY KEY,
    status    TEXT NOT NULL DEFAULT 'idle',
    done      INTEGER NOT NULL DEFAULT 0,
    total     INTEGER NOT NULL DEFAULT 0,
    failed    INTEGER NOT NULL DEFAULT 0,
    updatedAt TEXT
);
`;

let db: DatabaseSync | null = null;

export function openDjGridStore(filePath = djGridStorePath()): DatabaseSync {
    if (db) return db;
    if (filePath !== ":memory:") mkdirSync(path.dirname(filePath), { recursive: true });
    const opened = new DatabaseSync(filePath);
    // WAL keeps bakes reading while a pre-warm writes.
    if (filePath !== ":memory:") opened.exec("PRAGMA journal_mode = WAL");
    opened.exec(SCHEMA);
    db = opened;
    return opened;
}

export function closeDjGridStore(): void {
    db?.close();
    db = null;
}

/**
 * What a stored grid is checked against. Runtime is the only identity Jellyfin
 * gives us without fetching the file, which is the whole point - a lookup must
 * not cost a download.
 */
export function sourceStamp(track: { runtimeTicks?: number | null }): string {
    return String(track.runtimeTicks ?? 0);
}

/**
 * Whether a usable grid exists, without reading it back. A grid is ~24 KB of
 * JSON, so a whole-library scan that only needs a yes or no must not parse it.
 */
export function hasGrid(itemId: string, stamp: string): boolean {
    const row = openDjGridStore()
        .prepare(
            `SELECT 1 AS present FROM grids
             WHERE itemId = ? AND sourceStamp = ? AND ${ACCEPTED_SQL}`,
        )
        .get(itemId, stamp, ...ACCEPTED_ANALYZERS);
    return row != null;
}

/** Which tracks have a usable analysis, without reading any beats. */
export function gridStamps(): Array<{ itemId: string; analyzedAt: string }> {
    return openDjGridStore()
        .prepare(`SELECT itemId, analyzedAt FROM grids WHERE ${ACCEPTED_SQL}`)
        .all(...ACCEPTED_ANALYZERS) as Array<{ itemId: string; analyzedAt: string }>;
}

export type GridRow = {
    itemId: string;
    analyzedAt: string;
    beats: string;
    barPositions: string;
    medianBpm: number | null;
    musicalKey: string | null;
};

export function acceptedGridRows(ids: string[]): GridRow[] {
    return openDjGridStore()
        .prepare(
            `SELECT itemId, analyzedAt, beats, barPositions, medianBpm, musicalKey FROM grids
             WHERE itemId IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify(ids)) as GridRow[];
}

/** Tempo and key as the bake reads them, for every usable analysis. */
export function gridSummaries(): Array<{ itemId: string; medianBpm: number | null; musicalKey: string | null }> {
    return openDjGridStore()
        .prepare(`SELECT itemId, medianBpm, musicalKey FROM grids WHERE ${ACCEPTED_SQL}`)
        .all(...ACCEPTED_ANALYZERS) as Array<{ itemId: string; medianBpm: number | null; musicalKey: string | null }>;
}

/** A stored grid for this track, or null if absent, stale or from an older analyser. */
export function readGrid(itemId: string, stamp: string): StoredGrid | null {
    const row = openDjGridStore()
        .prepare(
            `SELECT * FROM grids
             WHERE itemId = ? AND sourceStamp = ? AND ${ACCEPTED_SQL}`,
        )
        .get(itemId, stamp, ...ACCEPTED_ANALYZERS) as Record<string, unknown> | undefined;
    if (!row) return null;
    try {
        const beats = JSON.parse(String(row.beats)) as number[];
        const barPositions = JSON.parse(String(row.barPositions)) as number[];
        const beatLoudness = JSON.parse(String(row.beatLoudness)) as number[];
        if (!Array.isArray(beats) || beats.length < 8) return null;
        if (barPositions.length !== beats.length) return null;
        return evenOctave({
            itemId: String(row.itemId),
            analyzerVersion: String(row.analyzerVersion),
            analyzedAt: String(row.analyzedAt),
            beats,
            barPositions,
            beatsPerBar: Number(row.beatsPerBar) || 4,
            medianBpm: row.medianBpm == null ? null : Number(row.medianBpm),
            key: row.musicalKey == null ? "" : String(row.musicalKey),
            beatLoudness: beatLoudness.length === beats.length ? beatLoudness : beats.map(() => 1),
            durationSec: Number(row.durationSec) || 0,
        });
    } catch {
        // A corrupt row is a miss, not a crash: the track gets re-analysed.
        return null;
    }
}

export function writeGrid(itemId: string, stamp: string, report: DjTrackReport): void {
    openDjGridStore()
        .prepare(
            `INSERT INTO grids
               (itemId, sourceStamp, analyzerVersion, analyzedAt, durationSec,
                beatsPerBar, medianBpm, musicalKey, beats, barPositions, beatLoudness)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(itemId) DO UPDATE SET
               sourceStamp = excluded.sourceStamp,
               analyzerVersion = excluded.analyzerVersion,
               analyzedAt = excluded.analyzedAt,
               durationSec = excluded.durationSec,
               beatsPerBar = excluded.beatsPerBar,
               medianBpm = excluded.medianBpm,
               musicalKey = excluded.musicalKey,
               beats = excluded.beats,
               barPositions = excluded.barPositions,
               beatLoudness = excluded.beatLoudness`,
        )
        .run(
            itemId,
            stamp,
            report.analyzerVersion ?? ANALYZER_VERSION,
            new Date().toISOString(),
            report.durationSec || 0,
            report.beatsPerBar || 4,
            // The column is what searches and ordering read, so it is repaired too.
            evenOctave(report).medianBpm ?? null,
            report.key || "",
            JSON.stringify(report.beats),
            JSON.stringify(report.barPositions),
            JSON.stringify(report.beatLoudness),
        );
}

/** Bring `medianBpm` in line for grids stored before the octave repair. */
export function refreshMedianBpm(): { changed: number; total: number } {
    const store = openDjGridStore();
    const update = store.prepare("UPDATE grids SET medianBpm = ?, analyzedAt = ? WHERE itemId = ?");
    const ids = store.prepare("SELECT itemId FROM grids").all() as Array<{ itemId: string }>;
    const row = store.prepare("SELECT beats, barPositions, medianBpm FROM grids WHERE itemId = ?");
    let changed = 0;
    for (const { itemId } of ids) {
        const held = row.get(itemId) as { beats: string; barPositions: string; medianBpm: number | null };
        const track = {
            beats: JSON.parse(held.beats) as number[],
            barPositions: JSON.parse(held.barPositions) as number[],
            medianBpm: held.medianBpm,
        };
        const even = evenOctave(track);
        if (even === track || even.medianBpm === track.medianBpm) continue;
        // A new analyzedAt tells cached searches to read this track again.
        update.run(even.medianBpm, new Date().toISOString(), itemId);
        changed += 1;
    }
    return { changed, total: ids.length };
}

/**
 * Replace the key of a librosa-keyed grid with the CNN's (#277), leaving the
 * beats alone. The label follows the key so provenance stays true (#265).
 * False when there is no such grid for this version of the track.
 */
export function setGridKey(itemId: string, stamp: string, key: string): boolean {
    const result = openDjGridStore()
        .prepare(
            `UPDATE grids
             SET musicalKey = ?, analyzedAt = ?,
                 analyzerVersion = replace(analyzerVersion, '+librosa/', '+madmom-cnnkey/')
             WHERE itemId = ? AND sourceStamp = ? AND ${ACCEPTED_SQL}
               AND analyzerVersion LIKE '%+librosa/%'`,
        )
        .run(key, new Date().toISOString(), itemId, stamp, ...ACCEPTED_ANALYZERS);
    return Number(result.changes) > 0;
}

/** Every track holding a grid from the current analyser. */
export function listGridIds(): string[] {
    const rows = openDjGridStore()
        .prepare(`SELECT itemId FROM grids WHERE ${ACCEPTED_SQL} ORDER BY itemId`)
        .all(...ACCEPTED_ANALYZERS) as Array<{ itemId: string }>;
    return rows.map((row) => String(row.itemId));
}

/** Which of these tracks already have a usable grid. */
export function readGrids(
    tracks: Array<{ itemId: string; runtimeTicks?: number | null }>,
): Map<string, StoredGrid> {
    const found = new Map<string, StoredGrid>();
    for (const track of tracks) {
        const grid = readGrid(track.itemId, sourceStamp(track));
        if (grid) found.set(track.itemId, grid);
    }
    return found;
}

export type PrewarmState = {
    libraryId: string;
    status: string;
    done: number;
    total: number;
    failed: number;
    updatedAt: string | null;
};

export function readPrewarmState(libraryId: string): PrewarmState | null {
    const row = openDjGridStore()
        .prepare(`SELECT * FROM prewarm_state WHERE libraryId = ?`)
        .get(libraryId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
        libraryId: String(row.libraryId),
        status: String(row.status),
        done: Number(row.done) || 0,
        total: Number(row.total) || 0,
        failed: Number(row.failed) || 0,
        updatedAt: row.updatedAt == null ? null : String(row.updatedAt),
    };
}

export function writePrewarmState(
    libraryId: string,
    patch: { status?: string; done?: number; total?: number; failed?: number },
): void {
    const current = readPrewarmState(libraryId);
    const next = {
        status: patch.status ?? current?.status ?? "idle",
        done: patch.done ?? current?.done ?? 0,
        total: patch.total ?? current?.total ?? 0,
        failed: patch.failed ?? current?.failed ?? 0,
    };
    openDjGridStore()
        .prepare(
            `INSERT INTO prewarm_state (libraryId, status, done, total, failed, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(libraryId) DO UPDATE SET
               status = excluded.status,
               done = excluded.done,
               total = excluded.total,
               failed = excluded.failed,
               updatedAt = excluded.updatedAt`,
        )
        .run(libraryId, next.status, next.done, next.total, next.failed, new Date().toISOString());
}

export function gridStoreStats(): {
    stored: number;
    currentVersionCount: number;
    analyzerVersion: string;
} {
    const all = openDjGridStore().prepare(`SELECT COUNT(*) AS n FROM grids`).get() as { n: number };
    const current = openDjGridStore()
        .prepare(`SELECT COUNT(*) AS n FROM grids WHERE ${ACCEPTED_SQL}`)
        .get(...ACCEPTED_ANALYZERS) as { n: number };
    return {
        stored: Number(all.n) || 0,
        currentVersionCount: Number(current.n) || 0,
        analyzerVersion: ANALYZER_VERSION,
    };
}

/** Silence is null when only loudness was measured. */
export type Measurement = {
    headSilenceMs: number | null;
    tailSilenceMs: number | null;
    integratedLufs: number | null;
    truePeakDb: number | null;
};

export function writeMeasurement(itemId: string, stamp: string, m: Measurement): void {
    openDjGridStore()
        .prepare(
            `INSERT INTO measurements
               (itemId, sourceStamp, headSilenceMs, tailSilenceMs, integratedLufs, truePeakDb)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(itemId) DO UPDATE SET
               sourceStamp = excluded.sourceStamp,
               headSilenceMs = COALESCE(excluded.headSilenceMs, headSilenceMs),
               tailSilenceMs = COALESCE(excluded.tailSilenceMs, tailSilenceMs),
               integratedLufs = COALESCE(excluded.integratedLufs, integratedLufs),
               truePeakDb = COALESCE(excluded.truePeakDb, truePeakDb)`,
        )
        .run(itemId, stamp, m.headSilenceMs, m.tailSilenceMs, m.integratedLufs, m.truePeakDb);
}

export function readMeasurement(itemId: string, stamp: string): Measurement | null {
    const row = openDjGridStore()
        .prepare(
            `SELECT headSilenceMs, tailSilenceMs, integratedLufs, truePeakDb
             FROM measurements WHERE itemId = ? AND sourceStamp = ?`,
        )
        .get(itemId, stamp) as Measurement | undefined;
    return row ? { ...row } : null;
}
