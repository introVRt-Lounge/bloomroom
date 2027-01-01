/**
 * "Make a mix from this song": about half an hour of tracks seeded by one song.
 *
 * Nothing here is a new measure. Relatedness is ListenBrainz similar artists
 * (what Instant Mix uses) plus shared genres weighted by how rare they are in
 * this library (tf-idf). Fit between neighbours is `transitionScore`, the
 * set-ordering score. Length and join quality are read from the same plan the
 * review screen and the bake use, so the playing time is the time after trims.
 */

import { artistParts, tempoScore, transitionScore, type OrderableTrack } from "./djSetOrder";
import type { SimilarArtist } from "./listenMix";
import type { SetPreview } from "./setPreview";
import type { MixCandidateRow } from "./trackIndex";

export const SONG_MIX_TARGET_MS = 30 * 60_000;
/** Per artist in the finished mix, the seed included. */
const PER_ARTIST = 2;
/** The best-related tracks the order is chosen from. */
const POOL_SIZE = 80;
const POOL_PER_ARTIST = 4;
/** With this many tracks sharing a genre with the seed, the rest are left out. */
const ENOUGH_OF_ITS_GENRE = 60;
/** Candidates auditioned against the planner before settling for the best. */
const TRIES = 6;
const MAX_TRACKS = 40;
const MIN_SOURCE_MS = 100_000;
const MAX_SOURCE_MS = 10 * 60_000;

export type SongMixFact = { bpm: number | null; key: string | null };

export type SongMixDeps = {
    rows: MixCandidateRow[];
    facts: Map<string, SongMixFact>;
    similar: SimilarArtist[];
    /** Song -> the version the operator favours. */
    favourites: Map<string, string>;
    loudness?: (itemId: string) => number | null;
    /** The planned set for these ids in this order; null when none can be made. */
    plan: (itemIds: string[]) => Promise<SetPreview | null>;
    targetMs?: number;
};

export type SongMix = {
    tracks: MixCandidateRow[];
    /** Playing time after the planner's trims and overlaps. */
    totalMs: number;
    joins: SetPreview["joins"];
    /** False when the library ran out of related tracks before the target. */
    reachedTarget: boolean;
};

/** One key per song whatever the version is called. */
export function titleKey(name: string | null): string {
    return (name || "")
        .toLowerCase()
        .replace(/[([][^)\]]*[)\]]/g, " ")
        .replace(/\s[-–]\s.*\b(remix|mix|edit|version|dub|remaster(ed)?|live|instrumental)\b.*$/, " ")
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
}

/** Christmas records are for Christmas mixes: only a seasonal seed brings them in. */
const SEASONAL = /\b(christmas|xmas|holiday music|santa claus|rudolph|frosty the snow ?man|merriest|merry little|sleigh ride|saint nick|saint nicholas|st\. nick|let it snow|we wish you|jingle bells?|silent night|no[eë]l)\b/i;
const isSeasonal = (row: MixCandidateRow) => SEASONAL.test(`${row.name} ${row.genres.join(" ")}`);

const artistsOf = (artist: string | null) => artistParts(artist);

function genreWeights(rows: MixCandidateRow[]): Map<string, number> {
    const counts = new Map<string, number>();
    for (const row of rows) for (const g of row.genres) counts.set(g, (counts.get(g) ?? 0) + 1);
    return new Map([...counts].map(([g, n]) => [g, Math.log(1 + rows.length / n)]));
}

/** Cosine of the two genre sets, each genre weighted by its rarity. */
function genreLikeness(a: string[], b: string[], weights: Map<string, number>): number {
    const norm = (list: string[]) => Math.sqrt(list.reduce((sum, g) => sum + (weights.get(g) ?? 0) ** 2, 0));
    const shared = a.filter((g) => b.includes(g)).reduce((sum, g) => sum + (weights.get(g) ?? 0) ** 2, 0);
    return shared ? shared / (norm(a) * norm(b)) : 0;
}

/** The tracks worth ordering, best related to the seed first. */
export function songMixPool(seed: MixCandidateRow, deps: Omit<SongMixDeps, "plan">) {
    const weights = genreWeights(deps.rows);
    const byMbid = new Map<string, number>();
    const byName = new Map<string, number>();
    deps.similar.forEach((artist, rank) => {
        const likeness = 1 - (rank / deps.similar.length) * 0.6;
        byMbid.set(artist.mbid, likeness);
        byName.set(artist.name.toLowerCase(), likeness);
    });
    const seedArtists = new Set(artistsOf(seed.artist));
    const seedBpm = deps.facts.get(seed.itemId)?.bpm ?? null;
    const seedTitle = titleKey(seed.name);
    const seasonal = isSeasonal(seed);

    const scored: Array<{ row: MixCandidateRow; relevance: number; kin: boolean }> = [];
    for (const row of deps.rows) {
        const ms = (row.runtimeTicks ?? 0) / 10_000;
        if (row.song === seed.song || titleKey(row.name) === seedTitle) continue;
        if (!seasonal && isSeasonal(row)) continue;
        if (ms < MIN_SOURCE_MS || ms > MAX_SOURCE_MS) continue;
        const favoured = deps.favourites.get(row.song);
        if (favoured && favoured !== row.itemId) continue;
        const fact = deps.facts.get(row.itemId);
        // A tempo no deck can reach from the seed's does not belong in its mix.
        if (seedBpm && fact?.bpm && tempoScore(seedBpm, fact.bpm) === 0) continue;

        const artists = artistsOf(row.artist);
        const sameArtist = artists.some((a) => seedArtists.has(a));
        const similar = Math.max(
            (row.artistMbid && byMbid.get(row.artistMbid)) || 0,
            ...artists.map((a) => byName.get(a) ?? 0),
        );
        const genre = genreLikeness(seed.genres, row.genres, weights);
        const related = 40 * similar + (sameArtist ? 25 : 0) + 40 * genre;
        const era = seed.year && row.year ? 10 * Math.max(0, 1 - Math.abs(seed.year - row.year) / 15) : 0;
        const tempo = seedBpm ? (20 * tempoScore(seedBpm, fact?.bpm ?? null)) / 30 : 0;
        // Without analysis the planner cannot trim or lock it; use it only when short of tracks.
        const analysed = fact?.bpm ? 30 : 0;
        scored.push({
            row,
            relevance: related + era + tempo + analysed + (row.favorite ? 3 : 0),
            kin: genre > 0 || sameArtist,
        });
    }
    scored.sort((a, b) => b.relevance - a.relevance || a.row.itemId.localeCompare(b.row.itemId));

    // Listeners who share artists do not make a rock record jazz.
    const kin = scored.filter((entry) => entry.kin);
    const eligible = kin.length >= ENOUGH_OF_ITS_GENRE ? kin : scored;

    const taken = new Map<string, number>();
    const titles = new Set<string>();
    const songs = new Set<string>();
    const pool: typeof scored = [];
    for (const entry of eligible) {
        const artist = artistsOf(entry.row.artist)[0] ?? entry.row.itemId;
        const title = titleKey(entry.row.name);
        if (songs.has(entry.row.song) || (title && titles.has(title))) continue;
        if ((taken.get(artist) ?? 0) >= POOL_PER_ARTIST) continue;
        taken.set(artist, (taken.get(artist) ?? 0) + 1);
        songs.add(entry.row.song);
        titles.add(title);
        pool.push(entry);
        if (pool.length >= POOL_SIZE) break;
    }
    return pool;
}

const VERDICT_RANK: Record<string, number> = { smooth: 0, cut: 1, workable: 1, unknown: 2, clash: 3 };

/**
 * Build outwards from the seed, which opens the mix: each next track is the one
 * that best follows the last and belongs with the seed, checked against the
 * planner so a join it calls risky is passed over for a better one.
 */
export async function buildSongMix(seedId: string, deps: SongMixDeps): Promise<SongMix | null> {
    const seed = deps.rows.find((row) => row.itemId === seedId);
    if (!seed) return null;
    const target = deps.targetMs ?? SONG_MIX_TARGET_MS;
    const orderable = (row: MixCandidateRow): OrderableTrack => ({
        bpm: deps.facts.get(row.itemId)?.bpm ?? null,
        key: deps.facts.get(row.itemId)?.key ?? null,
        loudnessLufs: deps.loudness?.(row.itemId) ?? null,
        artist: row.artist,
        song: row.song,
        name: row.name,
    });

    const mix = [seed];
    let planned = await deps.plan([seed.itemId]);
    let pool = songMixPool(seed, deps);
    const artistCount = (artist: string) => mix.filter((t) => artistsOf(t.artist).includes(artist)).length;

    while (planned && planned.totalMs < target && mix.length < MAX_TRACKS) {
        const last = orderable(mix[mix.length - 1]);
        const next = pool
            .filter((entry) => artistsOf(entry.row.artist).every((a) => artistCount(a) < PER_ARTIST))
            .map((entry) => ({ ...entry, score: transitionScore(last, orderable(entry.row)) + entry.relevance }))
            .sort((a, b) => b.score - a.score)
            .slice(0, TRIES);
        if (!next.length) break;

        let best: { row: MixCandidateRow; set: SetPreview; rank: number } | null = null;
        for (const { row } of next) {
            const set = await deps.plan([...mix, row].map((t) => t.itemId));
            if (!set?.tracks.some((t) => t.itemId === row.itemId)) continue;
            // A long one that lands further past the target than we are short of it.
            if (set.totalMs - target > target - planned.totalMs) continue;
            const join = set.joins[set.joins.length - 1];
            const rank = VERDICT_RANK[join?.verdict ?? "unknown"] ?? 2;
            if (!best || rank < best.rank) best = { row, set, rank };
            if (rank === 0) break;
        }
        // None of these can go in: set them aside and look further down.
        if (!best) {
            const tried = new Set(next.map((entry) => entry.row.itemId));
            pool = pool.filter((entry) => !tried.has(entry.row.itemId));
            continue;
        }
        // A few minutes short is better than ending on a join the planner calls risky.
        if (best.rank === VERDICT_RANK.clash && planned.totalMs >= target - 5 * 60_000) break;
        mix.push(best.row);
        planned = best.set;
        const title = titleKey(best.row.name);
        pool = pool.filter((entry) => entry.row.song !== best!.row.song && titleKey(entry.row.name) !== title);
    }

    const totalMs = planned?.totalMs ?? 0;
    return {
        tracks: mix,
        totalMs,
        joins: planned?.joins ?? [],
        // Within a trimmed track or so of the target counts as reached.
        reachedTarget: totalMs >= target - 5 * 60_000,
    };
}
