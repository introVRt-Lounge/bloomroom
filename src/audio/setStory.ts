/**
 * The set in words (#305): what its tempo, keys and loudness do, and a tracklist
 * to share. Every sentence restates figures the planner produced, so a track
 * with no figure is counted as unknown and nothing is guessed for it.
 */

import { formatOffsetMs } from "./listenCue";
import type { SetPreview } from "./setPreview";

const title = (t: { name: string | null; artist: string | null }) =>
    [t.artist, t.name || "Untitled"].filter(Boolean).join(" - ");

function tempoLine(tracks: SetPreview["tracks"]): string | null {
    const played = tracks.map((t) => t.playedBpm).filter((v): v is number => v != null);
    if (played.length < 2) return null;
    // Half and double time mix as the same tempo, so each is read beside the one before.
    const bpm = played.reduce<number[]>((read, value) => {
        const before = read[read.length - 1] ?? value;
        let beside = value;
        while (beside / before > Math.SQRT2) beside /= 2;
        while (beside / before < Math.SQRT1_2) beside *= 2;
        return [...read, beside];
    }, []);
    const low = Math.round(Math.min(...bpm));
    const high = Math.round(Math.max(...bpm));
    const steps = bpm.slice(1).map((v, i) => v - bpm[i]);
    const biggest = Math.round(Math.max(...steps.map((s, i) => (100 * Math.abs(s)) / bpm[i])) * 10) / 10;
    const shape =
        low === high
            ? `Tempo holds at ${low} BPM`
            : steps.every((s) => s >= -0.5)
              ? `Tempo climbs from ${low} to ${high} BPM`
              : steps.every((s) => s <= 0.5)
                ? `Tempo eases from ${high} down to ${low} BPM`
                : `Tempo moves between ${low} and ${high} BPM`;
    const unknown = tracks.length - bpm.length;
    // A step across a track with no tempo is not a step between neighbours.
    if (unknown) return `${shape}; ${unknown} ${unknown === 1 ? "track has" : "tracks have"} no tempo yet.`;
    return low === high ? `${shape}.` : `${shape}; the biggest step between neighbouring tracks is ${biggest}%.`;
}

function keyLine(preview: SetPreview): string | null {
    const judged = preview.joins.filter((j) => j.keyRelation != null);
    if (!judged.length) return null;
    const close = judged.filter((j) => ["same", "relative", "adjacent"].includes(j.keyRelation as string)).length;
    const clashes = judged.filter((j) => j.keyRelation === "clash").length;
    const scope = judged.length === preview.joins.length ? "joins" : "joins with known keys";
    const lead = `${close} of ${judged.length} ${scope} stay in the same or a neighbouring key`;
    return clashes ? `${lead}; ${clashes} ${clashes === 1 ? "clashes" : "clash"}.` : `${lead}; none clash.`;
}

function loudnessLine(tracks: SetPreview["tracks"]): string | null {
    const known = tracks
        .map((t, i) => ({ at: i + 1, lufs: t.loudnessLufs, track: t }))
        .filter((t) => t.lufs != null);
    if (known.length < 2 || known.length < tracks.length) return null;
    const loudest = known.reduce((a, b) => ((b.lufs as number) > (a.lufs as number) ? b : a));
    return `The loudest master is ${title(loudest.track)}, track ${loudest.at} of ${tracks.length}.`;
}

export function setStory(preview: SetPreview): string[] {
    return [tempoLine(preview.tracks), keyLine(preview), loudnessLine(preview.tracks)].filter(
        (line): line is string => Boolean(line),
    );
}

/** A timestamped tracklist, the form tracklist sites and video chapters read. */
export function linerNotes(preview: SetPreview): string {
    const lines = preview.tracks.map((t) => {
        const facts = [t.camelot, t.playedBpm ? `${Math.round(t.playedBpm)} BPM` : null].filter(Boolean).join(", ");
        return `${formatOffsetMs(t.startMs)} ${title(t)}${facts ? ` [${facts}]` : ""}`;
    });
    const story = setStory(preview);
    return [...lines, ...(story.length ? ["", ...story] : [])].join("\n");
}
