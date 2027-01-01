/** `songMix` fed from this station's index, analysis and planner. */
import { plannedSet, type CartTracks } from "./cartPlan";
import { fetchSimilarArtists } from "./listenMix";
import { previewInput } from "./setPreviewStore";
import { buildSongMix, songMixPool } from "./songMix";
import { favouriteBySong, mixCandidateRows, songTracks } from "./trackIndex";
import { trackFacts } from "./trackFacts";

/** `options` are the review screen's mix options; the order is kept as built. */
export async function songMixFor(itemId: string, options: Record<string, unknown>, tracksByIds: CartTracks) {
    const libraryId = songTracks([itemId]).get(itemId)?.libraryId;
    if (!libraryId) return null;
    const rows = mixCandidateRows(libraryId);
    const seed = rows.find((row) => row.itemId === itemId)!;
    const similar = seed.artistMbid
        ? await fetchSimilarArtists(seed.artistMbid).catch((err) => {
              console.warn("Mix from a song: ListenBrainz similar artists unavailable:", err?.message ?? err);
              return null;
          })
        : [];
    const deps = {
        rows,
        facts: trackFacts(),
        similar: similar ?? [],
        favourites: favouriteBySong(libraryId),
    };

    // One lookup for the whole pool; each planning pass then reads from it.
    const ids = [itemId, ...songMixPool(seed, deps).map((entry) => entry.row.itemId)];
    const known = new Map<string, Awaited<ReturnType<CartTracks>>[number]>();
    for (let i = 0; i < ids.length; i += 40) {
        for (const track of await tracksByIds(ids.slice(i, i + 40))) known.set(track.itemId, track);
    }
    const cached: CartTracks = async (wanted) => {
        const missing = wanted.filter((id) => !known.has(id));
        if (missing.length) for (const t of await tracksByIds(missing)) known.set(t.itemId, t);
        return wanted.flatMap((id) => known.get(id) ?? []);
    };

    const mix = await buildSongMix(itemId, {
        ...deps,
        loudness: (id) => {
            const track = known.get(id);
            return track ? previewInput(track).loudnessLufs : null;
        },
        plan: async (trackIds) =>
            (await plannedSet({ ...options, trackIds, reorder: false }, cached))?.preview ?? null,
    });
    if (!mix) return null;
    return {
        tracks: mix.tracks.map((t) => ({
            itemId: t.itemId,
            name: t.name,
            artist: t.artist,
            albumId: t.albumId,
            song: t.song,
            runtimeTicks: t.runtimeTicks,
        })),
        totalMs: mix.totalMs,
        reachedTarget: mix.reachedTarget,
        verdicts: mix.joins.map((join) => join.verdict),
        similarArtistsUsed: Boolean(similar?.length),
    };
}
