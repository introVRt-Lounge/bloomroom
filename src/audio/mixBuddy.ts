/**
 * Mix buddy (#270): say how a cart will bake, and swap out what will not mix.
 *
 * The verdicts come from the rules the bake itself runs - which tracks it
 * drops, the order it chooses, which grids it refuses - so the advice matches
 * what happens. One difference: loudness is only measured during a bake, so the
 * order here is chosen on key and tempo alone.
 */

import type { DjTrackReport } from "./djAnalyze";
import { camelotCode, compatibleKeys, keyRelation, planKeyShifts, type KeyRelation } from "./camelot";
import { arrangeSet } from "./djArrange";
import {
    artistParts,
    normalizeTitle,
    tempoScore,
    transitionScore,
    type OrderableTrack,
} from "./djSetOrder";
import type { TrackSections } from "./djSections";

export type BuddyTrack = {
    itemId: string;
    name: string | null;
    artist: string | null;
    /** Null when the track has not been analysed yet. */
    report: (DjTrackReport & { sections?: TrackSections | null }) | null;
    song?: string | null;
    /** Pinned by the operator, or a favourite: flagged, never swapped. */
    pinned?: boolean;
    /** The media server no longer has it. */
    missing?: boolean;
};

export type BuddyJoin = {
    fromId: string;
    toId: string;
    keyRelation: KeyRelation | null;
    /** Tempo change into the next track, in percent, after half/double time. */
    tempoGapPct: number | null;
    verdict: "smooth" | "workable" | "clash" | "unknown";
    /** Which figure is absent, and from which track, when it cannot be judged. */
    gaps: string[];
    /** What to do about it; null when there is nothing to do. */
    advice: string | null;
};

export type Critique = {
    /** Item ids in the order the bake would play them; dropped tracks are not in it. */
    order: string[];
    joins: BuddyJoin[];
    dropped: Array<{ itemId: string; reason: string; advice: string }>;
    /** How long each kept track is likely to be heard, in output time. */
    playMs: Record<string, number>;
    unanalysed: string[];
    /** Share of judged joins that are not clashes, 0-100; null with nothing to judge. */
    score: number | null;
};

function orderable(track: BuddyTrack): OrderableTrack {
    return {
        // medianBpm, not the file-tag tempo: it is what the bake orders on.
        bpm: track.report?.medianBpm ?? null,
        key: track.report?.key ?? null,
        loudnessLufs: null,
        artist: track.artist,
        name: track.name,
        song: track.song,
    };
}

function tempoGapPct(a: number | null, b: number | null): number | null {
    if (!a || !b) return null;
    const nearest = [b, b * 2, b / 2].map((c) => c / a - 1).sort((x, y) => Math.abs(x) - Math.abs(y))[0];
    return Math.round(nearest * 1000) / 10;
}

function label(track: BuddyTrack): string {
    return track.name || "an unnamed track";
}

/** Name what is missing, so "cannot judge" never points at the wrong figure. */
function joinGaps(from: BuddyTrack, to: BuddyTrack): string[] {
    return [from, to].flatMap((t) => {
        if (!t.report) return [`${label(t)} has not been analysed`];
        const absent = [
            t.report.medianBpm ? null : "tempo",
            camelotCode(t.report.key) ? null : "key",
        ].filter(Boolean);
        return absent.length ? [`no ${absent.join(" or ")} for ${label(t)}`] : [];
    });
}

function joinAdvice(join: Omit<BuddyJoin, "advice">, from: BuddyTrack, to: BuddyTrack): string | null {
    if (join.verdict === "unknown") return "Listen again; if it still cannot be read, swap that track.";
    if (join.verdict === "workable") {
        return join.keyRelation === "boost"
            ? "Fine to keep: the key change lifts the energy."
            : "Fine to keep: recording stretches the tempo to match.";
    }
    if (join.verdict !== "clash") return null;
    const fixes: string[] = [];
    if (join.keyRelation === "clash") {
        const codes = compatibleKeys(from.report!.key).map((k) => k.code);
        fixes.push(`swap ${label(to)} for a track in ${codes.join(", ")}`);
    }
    const a = from.report?.medianBpm;
    if (a && join.tempoGapPct != null && tempoScore(a, to.report!.medianBpm) === 0) {
        fixes.push(`put a track near ${Math.round(a * (1 + join.tempoGapPct / 200))} BPM between them`);
    }
    return `To fix: ${fixes.join(", or ")}. Fix my mix does this for unpinned tracks.`;
}

function dropAdvice(reason: string, track: BuddyTrack): string {
    if (reason.startsWith("tempo")) {
        return `Swap it, or add tracks near ${Math.round(track.report!.medianBpm!)} BPM to bridge to it. Pinning will not keep it in the recording.`;
    }
    if (reason.startsWith("grid")) {
        return "Its beat drifts where a join would fall. Try another version (Longer, in Build a mix), or swap it.";
    }
    if (reason.startsWith("cue window too short")) {
        return "Too little of it mixes cleanly. Try a longer version (Longer, in Build a mix), or swap it.";
    }
    return "It has no good exit point. Try another version (Longer, in Build a mix), or swap it.";
}

export function judgeJoin(from: BuddyTrack, to: BuddyTrack): BuddyJoin {
    const a = orderable(from);
    const b = orderable(to);
    const relation = keyRelation(a.key, b.key);
    const gap = tempoGapPct(a.bpm, b.bpm);
    let verdict: BuddyJoin["verdict"];
    if (relation === "clash" || (gap != null && tempoScore(a.bpm, b.bpm) === 0)) verdict = "clash";
    else if (relation == null || gap == null) verdict = "unknown";
    else if (relation === "boost" || Math.abs(gap) > 4) verdict = "workable";
    else verdict = "smooth";
    const join = {
        fromId: from.itemId,
        toId: to.itemId,
        keyRelation: relation,
        tempoGapPct: gap,
        verdict,
        gaps: joinGaps(from, to),
    };
    return { ...join, advice: joinAdvice(join, from, to) };
}

export function critiqueMix(tracks: BuddyTrack[], opts: { keepOrder?: boolean } = {}): Critique {
    const keepOrder = Boolean(opts.keepOrder);
    const dropped: Critique["dropped"] = [];
    // As the bake does first: gone from the library, then one version per song.
    const songs = new Set<string>();
    let kept = tracks.filter((t) => {
        if (t.missing) {
            dropped.push({
                itemId: t.itemId,
                reason: "it is no longer in the library",
                advice: "Remove it, then add it again from search.",
            });
            return false;
        }
        if (t.song && songs.has(t.song)) {
            dropped.push({
                itemId: t.itemId,
                reason: "another version of this song is already in the mix",
                advice: "Remove it. To use this version instead, remove the other one.",
            });
            return false;
        }
        if (t.song) songs.add(t.song);
        return true;
    });

    // The bake's own drops and running order, for a continuous mix.
    const arranged = arrangeSet(
        kept.map((t) => ({ ...orderable(t), report: t.report })),
        { continuous: true, keepOrder, keepAll: true },
    );
    for (const { index, reason } of arranged.dropped) {
        dropped.push({ itemId: kept[index].itemId, reason, advice: dropAdvice(reason, kept[index]) });
    }
    kept = arranged.order.map((at) => kept[at]);

    // What the bake's Key shift switch would do with this order. Verdicts stay
    // as the bake sounds with it off, which is how it opens.
    const shifts = planKeyShifts(kept.map((t) => t.report?.key));
    const joins = kept.slice(1).map((to, i) => {
        const join = judgeJoin(kept[i], to);
        const shift = shifts[i + 1];
        if (!shift || join.keyRelation !== "clash") return join;
        const offer = `Or turn on Key shift when you record: ${label(to)} plays one semitone ${shift > 0 ? "up" : "down"} and the keys match.`;
        return { ...join, advice: `${join.advice} ${offer}` };
    });
    // A lone track is not planned: it plays whole.
    const playMs: Critique["playMs"] = {};
    const plan = arranged.set;
    kept.forEach((t, i) => {
        const row = plan?.rows[i].track;
        if (row?.playMs) playMs[t.itemId] = Math.round(row.playMs / row.tempoRatio);
        else if (!plan && t.report) playMs[t.itemId] = Math.round(t.report.durationSec * 1000);
    });
    const judged = joins.filter((j) => j.verdict !== "unknown");
    return {
        order: kept.map((t) => t.itemId),
        joins,
        dropped,
        playMs,
        unanalysed: tracks.filter((t) => !t.report).map((t) => t.itemId),
        score: judged.length
            ? Math.round((100 * judged.filter((j) => j.verdict !== "clash").length) / judged.length)
            : null,
    };
}

/** What the swap search needs to know of a library track, without loading its grid. */
export type Candidate = {
    itemId: string;
    name: string | null;
    artist: string | null;
    medianBpm: number;
    key: string;
    song?: string | null;
};

export type Swap = { outId: string; inId: string; reason: string };

export type Fix = {
    tracks: BuddyTrack[];
    swaps: Swap[];
    /** Pinned tracks that still clash or would be dropped. Nothing was done to them. */
    pinnedProblems: Array<{ itemId: string; reason: string }>;
    critique: Critique;
};

/** How many of the best matches to draw from, so each press can differ. */
const DRAW_FROM = 12;
const MAX_ROUNDS = 6;

function clashReason(join: BuddyJoin, a: BuddyTrack, b: BuddyTrack): string {
    const parts: string[] = [];
    if (join.keyRelation === "clash") {
        parts.push(`key ${camelotCode(a.report?.key)} against ${camelotCode(b.report?.key)}`);
    }
    if (join.tempoGapPct != null && tempoScore(a.report!.medianBpm, b.report!.medianBpm) === 0) {
        parts.push(`tempo jumps ${Math.abs(join.tempoGapPct)}%`);
    }
    return parts.join(" and ");
}

/** Unpinned tracks to swap out, with why, plus the pinned ones left in trouble. */
function findProblems(tracks: BuddyTrack[], critique: Critique, stuck: Set<string> = new Set()) {
    const byId = new Map(tracks.map((t) => [t.itemId, t]));
    const swap = new Map<string, string>();
    const pinned = new Map<string, string>();
    for (const { itemId, reason } of critique.dropped) {
        (byId.get(itemId)!.pinned ? pinned : swap).set(itemId, `the tape would leave it off: ${reason}`);
    }
    const clashes = critique.joins.filter((j) => j.verdict === "clash");
    const count = (id: string) => clashes.filter((j) => j.fromId === id || j.toId === id).length;
    for (const join of clashes) {
        const a = byId.get(join.fromId)!;
        const b = byId.get(join.toId)!;
        if (swap.has(a.itemId) || swap.has(b.itemId)) continue;
        const reason = clashReason(join, a, b);
        const free = [b, a].filter((t) => !t.pinned);
        if (!free.length) {
            pinned.set(b.itemId, `clashes with another pinned track: ${reason}`);
            continue;
        }
        // Blame the one that clashes with more of its neighbours, unless nothing
        // fitted in its place last time.
        const open = free.filter((t) => !stuck.has(t.itemId));
        open.sort((x, y) => count(y.itemId) - count(x.itemId));
        if (open.length) swap.set(open[0].itemId, reason);
    }
    return { swap, pinned };
}

/**
 * Swap clashing and undroppable tracks for ones that fit their neighbours. A
 * cart with nothing wrong has every unpinned track swapped for a fresh one.
 *
 * `seen` holds ids offered before, so pressing again brings in new tracks.
 */
export function fixMix(
    cart: BuddyTrack[],
    pool: Candidate[],
    load: (candidate: Candidate) => BuddyTrack | null,
    opts: {
        seen?: Iterable<string>;
        keepOrder?: boolean;
        random?: () => number;
        /** Swap just this track, for a different song, even if nothing is wrong with it (#359). */
        replace?: string;
    } = {},
): Fix {
    const random = opts.random ?? Math.random;
    const only = opts.replace;
    const keepOrder = Boolean(opts.keepOrder) || Boolean(only);
    const used = new Set<string>([...(opts.seen ?? []), ...cart.map((t) => t.itemId)]);
    let tracks = cart.slice();
    let critique = critiqueMix(tracks, { keepOrder });
    /** Keyed by the id now in the cart, so a swap of a swap still reads old -> new. */
    const swaps = new Map<string, Swap>();

    /** Tracks nothing in the pool could replace where they sit. */
    const stuck = new Set<string>();
    let problems = only
        ? { swap: new Map([[only, "you asked for a different song"]]), pinned: new Map<string, string>() }
        : findProblems(tracks, critique);
    const refresh = !problems.swap.size && !problems.pinned.size;
    if (refresh) {
        // An unanalysed track was never judged, so it is not churned either.
        for (const t of tracks) if (!t.pinned && t.report) problems.swap.set(t.itemId, "fresh pick");
    }

    for (let round = 0; round < MAX_ROUNDS && problems.swap.size; round += 1) {
        // Work in play order so each pick is judged against real neighbours.
        const inOrder = critique.order.map((id) => tracks.find((t) => t.itemId === id)!);
        tracks = [...inOrder, ...tracks.filter((t) => !critique.order.includes(t.itemId))];
        let changed = false;
        let newlyStuck = false;

        for (let i = 0; i < tracks.length; i += 1) {
            const out = tracks[i];
            const reason = problems.swap.get(out.itemId);
            if (!reason) continue;
            // A neighbour that is also leaving says nothing about what should fit here.
            const neighbour = (at: number) => {
                const t = tracks[at];
                // For an asked-for swap an unread neighbour cannot rule anything out.
                return t && !problems.swap.has(t.itemId) && (!only || t.report) ? orderable(t) : null;
            };
            const before = neighbour(i - 1);
            // A join that already clashes is no reason to refuse every replacement.
            const clashesAfter = critique.joins.some(
                (j) => j.fromId === out.itemId && j.verdict === "clash",
            );
            const after = only && clashesAfter ? null : neighbour(i + 1);
            const anchors = before || after ? [] : tracks.filter((t) => !problems.swap.has(t.itemId)).map(orderable);
            // What the rest of the cart already holds, gathered once per slot: asking
            // track by track across the whole library stalled the server (#302).
            const others = tracks.filter((t) => t !== out);
            const songs = new Set(others.map((t) => t.song).filter(Boolean));
            const titles = new Set(others.map((t) => normalizeTitle(t.name)).filter(Boolean));
            // "Another track" means another song, not another version of this one.
            if (only) {
                if (out.song) songs.add(out.song);
                if (normalizeTitle(out.name)) titles.add(normalizeTitle(out.name));
            }
            const artists = new Set(others.flatMap((t) => artistParts(t.artist)));

            const ranked = pool
                .filter((c) => !used.has(c.itemId))
                .map((c) => {
                    const as: OrderableTrack = { ...c, bpm: c.medianBpm, loudnessLufs: null };
                    const beside = [before, after, ...anchors.slice(0, 1)].filter(Boolean) as OrderableTrack[];
                    const fits = (x: OrderableTrack) =>
                        tempoScore(x.bpm, as.bpm) > 0 && keyRelation(x.key, as.key) !== "clash";
                    if (!beside.every(fits)) return null;
                    if ((as.song && songs.has(as.song)) || titles.has(normalizeTitle(as.name))) return null;
                    let score = 0;
                    if (before) score += transitionScore(before, as);
                    if (after) score += transitionScore(as, after);
                    for (const x of anchors) score += transitionScore(x, as) / anchors.length;
                    if (artistParts(as.artist).some((part) => artists.has(part))) score -= 20;
                    return { c, score };
                })
                .filter(Boolean) as Array<{ c: Candidate; score: number }>;
            ranked.sort((x, y) => y.score - x.score);

            const best = ranked.slice(0, DRAW_FROM);
            let loaded: BuddyTrack | null = null;
            while (best.length && !loaded) {
                const [{ c }] = best.splice(Math.floor(random() * best.length), 1);
                used.add(c.itemId);
                loaded = load(c);
            }
            if (!loaded) {
                newlyStuck = !stuck.has(out.itemId) || newlyStuck;
                stuck.add(out.itemId);
                continue;
            }

            tracks[i] = loaded;
            const earlier = swaps.get(out.itemId);
            swaps.delete(out.itemId);
            swaps.set(loaded.itemId, {
                outId: earlier?.outId ?? out.itemId,
                inId: loaded.itemId,
                reason: earlier?.reason ?? reason,
            });
            problems.swap.delete(out.itemId);
            changed = true;
        }
        if (!changed && !newlyStuck) break;
        if (changed) critique = critiqueMix(tracks, { keepOrder });
        // One asked-for swap never spreads to other tracks.
        if (only) break;
        problems = findProblems(tracks, critique, stuck);
    }

    const byOrder = critique.order.map((id) => tracks.find((t) => t.itemId === id)!);
    const rest = tracks.filter((t) => !critique.order.includes(t.itemId));
    return {
        tracks: [...byOrder, ...rest],
        swaps: [...swaps.values()],
        pinnedProblems: [...(only ? [] : findProblems(tracks, critique).pinned)].map(([itemId, reason]) => ({ itemId, reason })),
        critique,
    };
}

/**
 * A library song to play between two neighbours that do not blend (#368): it
 * must mix out of the first and into the second, and cost nothing else its place.
 */
export function bridgeSong(
    cart: BuddyTrack[],
    afterId: string,
    pool: Candidate[],
    load: (candidate: Candidate) => BuddyTrack | null,
    opts: { seen?: Iterable<string>; random?: () => number } = {},
): BuddyTrack | null {
    const at = cart.findIndex((t) => t.itemId === afterId);
    if (at < 0 || at >= cart.length - 1) return null;
    const random = opts.random ?? Math.random;
    const used = new Set<string>([...(opts.seen ?? []), ...cart.map((t) => t.itemId)]);
    const songs = new Set(cart.map((t) => t.song).filter(Boolean));
    const titles = new Set(cart.map((t) => normalizeTitle(t.name)).filter(Boolean));
    const before = orderable(cart[at]);
    const after = orderable(cart[at + 1]);
    const beside = new Set([...artistParts(before.artist), ...artistParts(after.artist)]);
    const fits = (x: OrderableTrack, y: OrderableTrack) => tempoScore(x.bpm, y.bpm) > 0 && keyRelation(x.key, y.key) !== "clash";

    const best = pool
        .filter((c) => !used.has(c.itemId) && !(c.song && songs.has(c.song)) && !titles.has(normalizeTitle(c.name)))
        .flatMap((c) => {
            const as: OrderableTrack = { ...c, bpm: c.medianBpm, loudnessLufs: null };
            if (!fits(before, as) || !fits(as, after)) return [];
            const penalty = artistParts(as.artist).some((part) => beside.has(part)) ? 20 : 0;
            return [{ c, score: transitionScore(before, as) + transitionScore(as, after) - penalty }];
        })
        .sort((x, y) => y.score - x.score)
        .slice(0, DRAW_FROM);

    const dropped = critiqueMix(cart, { keepOrder: true }).dropped.length;
    while (best.length) {
        const [{ c }] = best.splice(Math.floor(random() * best.length), 1);
        const found = load(c);
        if (!found) continue;
        const next = [...cart.slice(0, at + 1), found, ...cart.slice(at + 1)];
        const critique = critiqueMix(next, { keepOrder: true });
        const clean = critique.joins.every(
            (j) => (j.fromId !== found.itemId && j.toId !== found.itemId) || j.verdict !== "clash",
        );
        if (clean && critique.order.includes(found.itemId) && critique.dropped.length <= dropped) return found;
    }
    return null;
}
