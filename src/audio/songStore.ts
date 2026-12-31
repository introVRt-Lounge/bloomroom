/**
 * What the station knows about songs that the track index does not (#280):
 * the operator's favourites and corrections, and MusicBrainz answers.
 *
 * Kept apart from the listen index, which is a cache that can be thrown away;
 * these choices cannot be rebuilt.
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "fs";
import path from "path";
import type { Correction, RecordingWork } from "./songGroups";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS favourites (
    itemId      TEXT PRIMARY KEY,
    -- Survives a Jellyfin item id changing when the file is moved.
    recordingId TEXT,
    setAt       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS corrections (
    itemId     TEXT PRIMARY KEY,
    joinItemId TEXT,
    setAt      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS recording_works (
    recordingId TEXT PRIMARY KEY,
    workId      TEXT,
    originalId  TEXT,
    checkedAt   TEXT NOT NULL
);
-- What the listener thought of a join they heard (#305). Every vote is kept,
-- with how the join was made, as evidence for teaching the mixer; the latest
-- per pair is what the screen shows.
CREATE TABLE IF NOT EXISTS join_votes (
    fromId  TEXT NOT NULL,
    toId    TEXT NOT NULL,
    vote    INTEGER NOT NULL,
    heard   TEXT NOT NULL,
    setAt   TEXT NOT NULL
);
`;

let db: DatabaseSync | null = null;
let dbPath = "";

export function songStorePath(): string {
    const configured = (process.env.SONG_STORE_PATH || "").trim();
    if (configured) return configured;
    const index = (process.env.LISTEN_INDEX_PATH || "").trim();
    if (index === ":memory:") return index;
    const store = index || process.env.PROXY_STORE_PATH || "./data/proxies.json";
    return path.join(path.dirname(store), "songs.db");
}

function open(): DatabaseSync {
    const filePath = songStorePath();
    if (db && dbPath === filePath) return db;
    db?.close();
    mkdirSync(path.dirname(filePath), { recursive: true });
    db = new DatabaseSync(filePath);
    db.exec(SCHEMA);
    dbPath = filePath;
    return db;
}

export function recordingWorks(): Map<string, RecordingWork> {
    const rows = open().prepare("SELECT recordingId, workId, originalId FROM recording_works").all() as Array<
        RecordingWork & { recordingId: string }
    >;
    return new Map(rows.map((r) => [r.recordingId, { workId: r.workId, originalId: r.originalId }]));
}

export function saveRecordingWorks(found: Map<string, RecordingWork>): void {
    const insert = open().prepare(
        `INSERT OR REPLACE INTO recording_works (recordingId, workId, originalId, checkedAt)
         VALUES (?, ?, ?, ?)`,
    );
    const now = new Date().toISOString();
    for (const [recordingId, work] of found) insert.run(recordingId, work.workId, work.originalId, now);
}

export function corrections(): Correction[] {
    return open()
        .prepare("SELECT itemId, joinItemId FROM corrections ORDER BY setAt")
        .all() as Correction[];
}

export function saveCorrection(itemId: string, joinItemId: string | null): void {
    open()
        .prepare("INSERT OR REPLACE INTO corrections (itemId, joinItemId, setAt) VALUES (?, ?, ?)")
        .run(itemId, joinItemId, new Date().toISOString());
}

export function removeCorrection(itemId: string): void {
    open().prepare("DELETE FROM corrections WHERE itemId = ?").run(itemId);
}

export type Favourite = { itemId: string; recordingId: string | null };

/** Newest first, so the latest choice wins if two songs are later merged. */
export function favourites(): Favourite[] {
    return open()
        .prepare("SELECT itemId, recordingId FROM favourites ORDER BY setAt DESC")
        .all() as Favourite[];
}

export function saveFavourite(favourite: Favourite, replacing: string[]): void {
    const handle = open();
    const remove = handle.prepare("DELETE FROM favourites WHERE itemId = ?");
    for (const itemId of replacing) remove.run(itemId);
    handle
        .prepare("INSERT OR REPLACE INTO favourites (itemId, recordingId, setAt) VALUES (?, ?, ?)")
        .run(favourite.itemId, favourite.recordingId, new Date().toISOString());
}

export function removeFavourites(itemIds: string[]): void {
    const remove = open().prepare("DELETE FROM favourites WHERE itemId = ?");
    for (const itemId of itemIds) remove.run(itemId);
}

/** `vote` is 1, -1, or 0 to take one back. `heard` is how the join was made. */
export function saveJoinVote(fromId: string, toId: string, vote: 1 | -1 | 0, heard: unknown): void {
    open()
        .prepare("INSERT INTO join_votes (fromId, toId, vote, heard, setAt) VALUES (?, ?, ?, ?, ?)")
        .run(fromId, toId, vote, JSON.stringify(heard ?? null), new Date().toISOString());
}

export function joinVote(fromId: string, toId: string): 1 | -1 | undefined {
    const row = open()
        .prepare("SELECT vote FROM join_votes WHERE fromId = ? AND toId = ? ORDER BY rowid DESC LIMIT 1")
        .get(fromId, toId) as { vote: number } | undefined;
    return row?.vote === 1 || row?.vote === -1 ? row.vote : undefined;
}
