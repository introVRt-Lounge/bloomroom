/**
 * Learns which MusicBrainz work each library recording performs (#280).
 *
 * The files carry recording and release ids but no work id, so this asks
 * MusicBrainz, at its one-request-a-second limit, in the background. A release
 * lookup answers for every track on it. Songs that already look like they have
 * several versions are asked about first.
 */

import { getMusicBrainz } from "../request/musicBrainz";
import type { RecordingWork } from "./songGroups";
import { recordingWorks, saveRecordingWorks } from "./songStore";
import { recordingsToResolve, regroupSongs } from "./trackIndex";

const API = "https://musicbrainz.org/ws/2";
const RELATIONS = "work-rels+recording-rels";
const REGROUP_EVERY = 25;
const IDLE_MS = 5 * 60_000;
const RETRY_MS = 5 * 60_000;

type MbRelation = {
    type?: string;
    direction?: string;
    work?: { id?: string };
    recording?: { id?: string };
};
export type MbRelatedRecording = { id?: string; relations?: MbRelation[] };
type MbRelease = { media?: Array<{ tracks?: Array<{ recording?: MbRelatedRecording }> }> };

export function workOfRecording(recording: MbRelatedRecording): RecordingWork {
    const works = new Set<string>();
    let originalId: string | null = null;
    for (const relation of recording.relations || []) {
        if (relation.type === "performance" && relation.work?.id) works.add(relation.work.id);
        // Forward reads "this is a remix of that"; backward lists its remixes.
        if ((relation.type === "remix" || relation.type === "edit") && relation.direction === "forward") {
            originalId = relation.recording?.id ?? originalId;
        }
    }
    return { workId: works.size === 1 ? [...works][0] : null, originalId };
}

type Lookup = (url: string) => Promise<unknown>;

/** One request's worth of answers for the first waiting recording. */
export async function resolveNext(
    waiting: { recordingId: string; releaseId: string | null },
    triedReleases: Set<string>,
    lookup: Lookup = getMusicBrainz,
): Promise<Map<string, RecordingWork>> {
    const found = new Map<string, RecordingWork>();
    const { recordingId, releaseId } = waiting;
    if (releaseId && !triedReleases.has(releaseId)) {
        triedReleases.add(releaseId);
        const release = (await lookup(
            `${API}/release/${encodeURIComponent(releaseId)}?fmt=json&inc=recordings+recording-level-rels+${RELATIONS}`,
        )) as MbRelease | null;
        for (const medium of release?.media || []) {
            for (const { recording } of medium.tracks || []) {
                if (recording?.id) found.set(recording.id, workOfRecording(recording));
            }
        }
        return found;
    }
    const recording = (await lookup(
        `${API}/recording/${encodeURIComponent(recordingId)}?fmt=json&inc=${RELATIONS}`,
    )) as MbRelatedRecording | null;
    // Unknown to MusicBrainz is an answer too; do not ask again.
    found.set(recordingId, recording ? workOfRecording(recording) : { workId: null, originalId: null });
    return found;
}

let started = false;

export function startWorkResolver(): void {
    if (started || (process.env.SONG_WORK_LOOKUP || "").trim().toLowerCase() === "off") return;
    started = true;
    const triedReleases = new Set<string>();
    let queue: Array<{ recordingId: string; releaseId: string | null }> = [];
    let known = new Set<string>();
    let unsaved = 0;

    const later = (ms: number) => setTimeout(() => void step(), ms).unref();
    const step = async () => {
        try {
            if (!queue.length) {
                known = new Set(recordingWorks().keys());
                queue = recordingsToResolve(known);
            }
            const next = queue[0];
            if (!next) {
                if (unsaved) regroupSongs();
                unsaved = 0;
                later(IDLE_MS);
                return;
            }
            if (known.has(next.recordingId)) {
                queue.shift();
                later(0);
                return;
            }
            const found = await resolveNext(next, triedReleases);
            saveRecordingWorks(found);
            for (const id of found.keys()) known.add(id);
            unsaved += 1;
            if (unsaved >= REGROUP_EVERY) {
                regroupSongs();
                unsaved = 0;
            }
            later(0);
        } catch (err) {
            console.warn("Song work lookup paused:", err instanceof Error ? err.message : err);
            later(RETRY_MS);
        }
    };
    later(30_000);
}
