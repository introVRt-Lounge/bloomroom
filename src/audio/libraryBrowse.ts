/**
 * Listen browsing: genre, then artist, then album, then tracks (#439).
 *
 * Everything is derived from the local track index, so nothing here touches
 * Jellyfin or the files. Genres are placed with the genre tree beets'
 * `lastgenre` plugin uses; albums are grouped by album artist and album name,
 * because one album split across folders is several albums to Jellyfin.
 */

import genreTree from "./genreTree.json";
import { genreKey } from "./genreName";
import { isVariousArtists } from "../jellyfin/albumCatalog";
import { browseRows, trackIndexRevision, type BrowseRow } from "./trackIndex";

export const OTHER_GENRE = "other";
export const UNTAGGED_GENRE = "untagged";
const VARIOUS_KEY = "~various";
const UNKNOWN_ARTIST_KEY = "~unknown";
const NO_ALBUM_KEY = "~none";

/** An artist is listed under a genre when this share of their tracks carry it. */
const ARTIST_GENRE_SHARE = 0.1;

export type Gap = { have: number; atLeast: number };

export type AlbumCard = {
    artistKey: string;
    albumKey: string;
    name: string;
    artist: string;
    year: number | null;
    tracks: number;
    coverId: string;
    coverAlbumId: string | null;
    /** Set only when track numbers prove some of the album is missing. */
    partial: Gap | null;
};

export type ArtistCard = { key: string; name: string; albums: number; tracks: number };

type Track = BrowseRow & { roots: string[]; subs: string[] };
type Album = AlbumCard & { list: Track[] };
type Artist = { key: string; name: string; sort: string; genres: string[]; tracks: Track[]; albums: Album[] };
type Model = {
    artists: Map<string, Artist>;
    albums: Map<string, Album>;
    compilations: Album[];
    appearsOn: Map<string, Album[]>;
    tracks: Track[];
};

type Tree = Array<string | { [genre: string]: Tree }>;

/** Genre spelling to the top-level genres it sits under; a few sit under two. */
const ROOTS = (() => {
    const roots = new Map<string, Set<string>>();
    const names: string[] = [];
    const walk = (node: Tree[number], root: string | null) => {
        const name = typeof node === "string" ? node : Object.keys(node)[0];
        const top = root ?? name;
        if (!root) names.push(name);
        const key = genreKey(name);
        roots.set(key, (roots.get(key) ?? new Set()).add(top));
        if (typeof node !== "string") for (const child of node[name] ?? []) walk(child, top);
    };
    for (const node of genreTree as unknown as Tree) walk(node, null);
    return { byKey: roots, names };
})();

export function genreRoots(name: string): string[] {
    const direct = ROOTS.byKey.get(genreKey(name));
    if (direct) return [...direct];
    // "Rock/Pop" and "Ambient;Electronic" are several genres in one string.
    return [...new Set(name.split(/[;,/|\\\0]/).flatMap((part) => [...(ROOTS.byKey.get(genreKey(part)) ?? [])]))];
}

const LABELS: Record<string, string> = {
    "r&b": "R&B",
    "hip hop": "Hip hop",
    [OTHER_GENRE]: "Other genres",
    [UNTAGGED_GENRE]: "No genre yet",
};

export function genreLabel(id: string): string {
    return LABELS[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

/** One identity per name: case, accents, spacing and punctuation do not count. */
export function nameKey(name: string | null | undefined): string {
    const plain = (name || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
    return plain.replace(/[^\p{L}\p{N}]/gu, "") || plain.trim();
}

/** The leading articles Navidrome ignores by default when sorting. */
const ARTICLES = /^(the|el|la|los|las|le|les|os|as|o|a)\s+/;

export function sortName(name: string): string {
    const plain = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
    return plain.replace(ARTICLES, "") || plain;
}

export function letterOf(name: string): string {
    const first = sortName(name).charAt(0).toUpperCase();
    return first >= "A" && first <= "Z" ? first : "#";
}

/**
 * Whether track numbers prove part of an album is missing.
 *
 * Only a gap is evidence: tracks missing after the last one owned cannot be
 * seen. Numbers from different releases do not line up, so a mix of releases
 * claims nothing. A disc that carries on where the previous one stopped is
 * numbered straight through, not missing its opening tracks.
 */
export function missingFromAlbum(
    tracks: Array<Pick<BrowseRow, "trackNo" | "discNo" | "releaseId">>,
): Gap | null {
    if (tracks.some((t) => !t.trackNo || t.trackNo < 1 || t.trackNo > 999)) return null;
    if (new Set(tracks.map((t) => t.releaseId).filter(Boolean)).size > 1) return null;
    const discs = new Map<number, Set<number>>();
    for (const t of tracks) {
        const disc = t.discNo || 1;
        discs.set(disc, (discs.get(disc) ?? new Set()).add(t.trackNo!));
    }
    let have = 0;
    let atLeast = 0;
    let previousEnd = 0;
    for (const disc of [...discs.keys()].sort((a, b) => a - b)) {
        const numbers = discs.get(disc)!;
        const first = Math.min(...numbers);
        const last = Math.max(...numbers);
        const start = previousEnd && first === previousEnd + 1 ? first : 1;
        have += numbers.size;
        atLeast += last - start + 1;
        previousEnd = last;
    }
    return atLeast > have ? { have, atLeast } : null;
}

/** The same recording filed twice is one line of an album; keep the fuller copy. */
function dropCopies(tracks: Track[]): Track[] {
    const best = new Map<string, Track>();
    for (const track of tracks) {
        const key = `${track.discNo || 1}|${track.trackNo ?? ""}|${nameKey(track.name)}`;
        const held = best.get(key);
        if (!held || (track.runtimeTicks ?? 0) > (held.runtimeTicks ?? 0)) best.set(key, track);
    }
    return [...best.values()].sort(
        (a, b) =>
            (a.discNo || 1) - (b.discNo || 1) ||
            (a.trackNo ?? 9999) - (b.trackNo ?? 9999) ||
            (a.name || "").localeCompare(b.name || ""),
    );
}

function commonest(values: string[]): string {
    const counts = new Map<string, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "";
}

const byName = (a: { name: string }, b: { name: string }) => sortName(a.name).localeCompare(sortName(b.name));
const oldestFirst = (a: Album, b: Album) => (a.year ?? 9999) - (b.year ?? 9999) || byName(a, b);

export function buildModel(rows: BrowseRow[]): Model {
    const placed = new Map<string, string[]>();
    const rootsOf = (genre: string) => {
        let roots = placed.get(genre);
        if (!roots) placed.set(genre, (roots = genreRoots(genre)));
        return roots;
    };
    const tracks: Track[] = rows.map((row) => {
        const roots = [...new Set(row.genres.flatMap(rootsOf))];
        return {
            ...row,
            roots: roots.length ? roots : [row.genres.length ? OTHER_GENRE : UNTAGGED_GENRE],
            subs: row.genres.map(genreKey),
        };
    });

    const grouped = new Map<string, { artistKey: string; albumKey: string; names: string[]; tracks: Track[] }>();
    const artistNames = new Map<string, string[]>();
    for (const track of tracks) {
        const by = (track.albumArtist || track.artist || "").trim();
        const various = isVariousArtists(by);
        const artistKey = various ? VARIOUS_KEY : nameKey(by) || UNKNOWN_ARTIST_KEY;
        const albumKey = nameKey(track.album) || NO_ALBUM_KEY;
        const id = `${artistKey}/${albumKey}`;
        let group = grouped.get(id);
        if (!group) grouped.set(id, (group = { artistKey, albumKey, names: [], tracks: [] }));
        group.tracks.push(track);
        if (track.album) group.names.push(track.album);
        const names = artistNames.get(artistKey) ?? [];
        names.push(various ? "Various artists" : by || "Unknown artist");
        artistNames.set(artistKey, names);
    }

    const artists = new Map<string, Artist>();
    for (const [key, names] of artistNames) {
        if (key === VARIOUS_KEY) continue;
        const name = commonest(names);
        artists.set(key, { key, name, sort: sortName(name), genres: [], tracks: [], albums: [] });
    }

    const albums = new Map<string, Album>();
    const compilations: Album[] = [];
    const appearsOn = new Map<string, Album[]>();
    for (const [id, group] of grouped) {
        const list = dropCopies(group.tracks);
        const artist = artists.get(group.artistKey);
        const years = list.map((t) => t.year).filter((y): y is number => Boolean(y));
        const album: Album = {
            artistKey: group.artistKey,
            albumKey: group.albumKey,
            name: group.albumKey === NO_ALBUM_KEY ? "No album" : commonest(group.names),
            artist: artist?.name ?? "Various artists",
            year: years.length ? Math.min(...years) : null,
            tracks: list.length,
            coverId: list[0].itemId,
            coverAlbumId: list[0].albumId,
            partial: group.albumKey === NO_ALBUM_KEY ? null : missingFromAlbum(list),
            list,
        };
        albums.set(id, album);
        if (artist) {
            artist.albums.push(album);
            artist.tracks.push(...list);
            continue;
        }
        compilations.push(album);
        const players = new Set(
            list.flatMap((t) => [t.artist || "", ...(t.artist || "").split(", ")]).map(nameKey),
        );
        for (const player of players) {
                if (player) appearsOn.set(player, [...(appearsOn.get(player) ?? []), album]);
        }
    }

    for (const artist of artists.values()) {
        artist.albums.sort(oldestFirst);
        const counts = new Map<string, number>();
        for (const track of artist.tracks) for (const root of track.roots) counts.set(root, (counts.get(root) ?? 0) + 1);
        const ranked = [...counts].sort((a, b) => b[1] - a[1]);
        const enough = ranked.filter(([, n]) => n >= artist.tracks.length * ARTIST_GENRE_SHARE);
        artist.genres = (enough.length ? enough : ranked.slice(0, 1)).map(([root]) => root);
    }
    compilations.sort(byName);
    for (const list of appearsOn.values()) list.sort(oldestFirst);
    return { artists, albums, compilations, appearsOn, tracks };
}

const cache = new Map<string, { revision: number; model: Model }>();

function model(libraryId: string): Model {
    const revision = trackIndexRevision();
    const held = cache.get(libraryId);
    if (held && held.revision === revision) return held.model;
    const built = buildModel(browseRows(libraryId));
    cache.set(libraryId, { revision, model: built });
    return built;
}

const card = ({ list: _list, ...rest }: Album): AlbumCard => rest;
const GENRE_ORDER = [...[...ROOTS.names].sort(), OTHER_GENRE, UNTAGGED_GENRE];

export function browseGenres(libraryId: string) {
    const { artists, tracks } = model(libraryId);
    const artistCount = new Map<string, number>();
    const trackCount = new Map<string, number>();
    for (const artist of artists.values()) {
        for (const genre of artist.genres) artistCount.set(genre, (artistCount.get(genre) ?? 0) + 1);
    }
    for (const track of tracks) for (const root of track.roots) trackCount.set(root, (trackCount.get(root) ?? 0) + 1);
    return GENRE_ORDER.filter((id) => trackCount.has(id)).map((id) => ({
        id,
        name: genreLabel(id),
        artists: artistCount.get(id) ?? 0,
        tracks: trackCount.get(id)!,
    }));
}

/** The files' own genres inside a top-level one, commonest first. */
function subgenres(tracks: Track[], genre: string) {
    if (genre === UNTAGGED_GENRE) return [];
    const counts = new Map<string, { name: string; tracks: number }>();
    for (const track of tracks) {
        if (!track.roots.includes(genre)) continue;
        new Set(track.genres).forEach((name) => {
            const roots = genreRoots(name);
            const inside = genre === OTHER_GENRE ? !roots.length : roots.includes(genre);
            const id = genreKey(name);
            if (!inside || id === genreKey(genre)) return;
            const entry = counts.get(id) ?? { name, tracks: 0 };
            entry.tracks += 1;
            counts.set(id, entry);
        });
    }
    return [...counts]
        .map(([id, entry]) => ({ id, ...entry }))
        .sort((a, b) => b.tracks - a.tracks || a.name.localeCompare(b.name));
}

/** The letters that have something, and the one to show: the one asked for, or the first. */
function byLetter<T extends { name: string }>(items: T[], asked: string) {
    const letters = [...new Set(items.map((item) => letterOf(item.name)))].sort();
    const letter = letters.includes(asked) ? asked : (letters.find((l) => l !== "#") ?? letters[0] ?? "");
    return { letters, letter, shown: items.filter((item) => letterOf(item.name) === letter) };
}

const matches = (track: Track, genre: string, sub: string) =>
    track.roots.includes(genre) && (!sub || track.subs.includes(sub));

export function browseGenre(libraryId: string, genre: string, sub = "", letter = "") {
    const { artists, compilations, tracks } = model(libraryId);
    const listed = [...artists.values()]
        .filter((a) => a.genres.includes(genre) && (!sub || a.tracks.some((t) => matches(t, genre, sub))))
        .sort((a, b) => a.sort.localeCompare(b.sort));
    const page = byLetter(listed, letter);
    return {
        id: genre,
        name: genreLabel(genre),
        subgenres: subgenres(tracks, genre),
        letters: page.letters,
        letter: page.letter,
        artists: page.shown.map(
            (a): ArtistCard => ({ key: a.key, name: a.name, albums: a.albums.length, tracks: a.tracks.length }),
        ),
        compilations: compilations.filter((c) => c.list.some((t) => matches(t, genre, sub))).length,
    };
}

export function browseCompilations(libraryId: string, genre: string, sub = "", letter = "") {
    const found = model(libraryId).compilations.filter((c) => c.list.some((t) => matches(t, genre, sub)));
    const page = byLetter(found, letter);
    return { id: genre, name: genreLabel(genre), letters: page.letters, letter: page.letter, albums: page.shown.map(card) };
}

export function browseArtist(libraryId: string, key: string) {
    const { artists, appearsOn } = model(libraryId);
    const artist = artists.get(key);
    const guest = appearsOn.get(key) ?? [];
    if (!artist && !guest.length) return null;
    const name =
        artist?.name ?? guest.flatMap((a) => a.list).find((t) => nameKey(t.artist) === key)?.artist ?? key;
    return {
        key,
        name,
        genres: (artist?.genres ?? []).map((id) => ({ id, name: genreLabel(id) })),
        albums: (artist?.albums ?? []).map(card),
        appearsOn: guest.map(card),
    };
}

export function browseAlbum(libraryId: string, artistKey: string, albumKey: string) {
    const album = model(libraryId).albums.get(`${artistKey}/${albumKey}`);
    if (!album) return null;
    return {
        ...card(album),
        list: album.list.map((t) => ({
            itemId: t.itemId,
            name: t.name,
            artist: t.artist,
            albumId: t.albumId,
            index: t.trackNo ?? null,
            disc: t.discNo ?? null,
            runtimeTicks: t.runtimeTicks,
        })),
    };
}

/** Artists and albums whose names hold every word typed. */
export function browseSearch(libraryId: string, q: string, limit = 48) {
    const words = q.split(/\s+/).map(nameKey).filter(Boolean);
    if (!words.length) return { artists: [] as ArtistCard[], albums: [] as AlbumCard[] };
    const hit = (text: string) => {
        const key = nameKey(text);
        return words.every((word) => key.includes(word));
    };
    const { artists, albums } = model(libraryId);
    return {
        artists: [...artists.values()]
            .filter((a) => hit(a.name))
            .sort((a, b) => b.tracks.length - a.tracks.length)
            .slice(0, limit)
            .map((a) => ({ key: a.key, name: a.name, albums: a.albums.length, tracks: a.tracks.length })),
        albums: [...albums.values()]
            .filter((a) => hit(`${a.artist} ${a.name}`))
            .sort((a, b) => b.tracks - a.tracks || byName(a, b))
            .slice(0, limit)
            .map(card),
    };
}
