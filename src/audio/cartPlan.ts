/**
 * A posted cart planned as the bake would run it (#305), and one join of that
 * plan rendered. Shared by the web app and the Discord Activity (#422).
 */
import { composeBakeKey } from "./bakeReuse";
import { wantBeatmatch } from "./beatmatch";
import { stripBeatmatchBakeKey } from "./beatmatch";
import { stripKeyShiftBakeKey, wantKeyShift } from "./camelot";
import { crossfadeSecondsFromRequest, stripCrossfadeBakeKey } from "./crossfade";
import { stripSetOrderBakeKey, wantKeepOrder } from "./djSetOrder";
import { stripContinuousBakeKey, wantContinuousMix } from "./djStructure";
import { joinWindow, renderAudition } from "./joinAudition";
import { parseJoinShifts, stripJoinShiftBakeKey } from "./joinShifts";
import { cartBakeKey, normalizeCartTrackIds } from "./listenCart";
import { buildSet } from "./setPreview";
import { previewInput } from "./setPreviewStore";
import { oneVersionEach } from "./songs";

export type CartTracks = (itemIds: string[]) => Promise<Array<Parameters<typeof previewInput>[0]>>;

/** The posted cart and options, planned; null for an empty cart. Reads no audio. */
export async function plannedSet(body: Record<string, unknown>, tracksByIds: CartTracks) {
    const trackIds = oneVersionEach(normalizeCartTrackIds(body?.trackIds));
    if (!trackIds.length) return null;
    // The same key the bake is filed under, so the implied options match.
    const bakeKey = composeBakeKey(cartBakeKey(trackIds), {
        crossfadeSeconds: crossfadeSecondsFromRequest(body.crossfade),
        beatmatch: wantBeatmatch(body.beatmatch),
        continuous: wantContinuousMix(body.continuous),
        keepOrder: wantKeepOrder(body.reorder),
        keyShift: wantKeyShift(body.keyShift),
        joinShifts: { trackIds, shifts: parseJoinShifts(body.joins) },
    });
    const shifting = stripKeyShiftBakeKey(stripJoinShiftBakeKey(bakeKey).bakeKey);
    const order = stripSetOrderBakeKey(shifting.bakeKey);
    const continuous = stripContinuousBakeKey(order.bakeKey);
    const beat = stripBeatmatchBakeKey(continuous.bakeKey);
    const fade = stripCrossfadeBakeKey(beat.bakeKey);
    const tracks = await tracksByIds(trackIds);
    const inputs = tracks.map(previewInput);
    const options = {
        crossfadeMs: fade.crossfadeMs,
        beatmatch: beat.beatmatch,
        continuous: continuous.continuous,
        keepOrder: order.keepOrder,
        keyShift: shifting.keyShift,
        joinShifts: parseJoinShifts(body.joins),
    };
    const built = buildSet(inputs, options);
    return { ...built, continuous: continuous.continuous, inputs, options };
}

/** Plan the posted cart and render (or reuse) the asked-for join of it. */
export async function auditionedJoin(
    body: Record<string, unknown>,
    tracksByIds: CartTracks,
    sourceUrl: (itemId: string) => string,
) {
    const set = await plannedSet(body, tracksByIds);
    const index = Number(body?.join);
    const window = set?.mix && Number.isInteger(index) ? joinWindow(set.mix, index) : null;
    if (!set || !window) return null;
    const file = await renderAudition({
        itemIds: [set.preview.joins[index].fromId, set.preview.joins[index].toId],
        window,
        bassSwap: set.continuous,
        sourceUrl,
    });
    return { set, index, window, file };
}
