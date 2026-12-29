/**
 * Make Jellyfin re-read the genre tags beets rewrote.
 *
 * A library scan does not do this - proved it: a track sat stale through three
 * hours of scanning. Jellyfin preserves an already-populated Genres field
 * unless asked to replace, so each item needs
 * `FullRefresh&replaceAllMetadata=true`. Safe at track level because the Audio
 * type has no external metadata fetchers - nothing to clobber, it is purely
 * "re-read the file".
 *
 * Deliberately does NOT gate each batch on a completion threshold. Two
 * populations can never satisfy one:
 *   - tracks with no genre tag at all (nothing to detect)
 *   - tracks outside beets' scope, whose files still hold the old Title-Case
 *     tags, so a correct re-read produces an identical value
 * Waiting for them cost 240s per batch and a 27-hour estimate. Instead: queue
 * at a steady rate Jellyfin absorbs, and sample global progress as we go.
 *
 * Resumable: lowercase-vs-Title-Case is the done-marker, so a re-run skips
 * whatever already flipped. No progress file.
 *
 *   node bulk-refresh.mjs <ids-file> [gap-ms]
 */
const H = process.env.H, K = process.env.K;
const hdr = { Authorization: `MediaBrowser Token="${K}"` };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const idsFile = process.argv[2];
const GAP = Number(process.argv[3] || 60);
const DRY = process.argv.includes("--dry-run");

const fs = await import("node:fs");
const ids = fs.readFileSync(idsFile, "utf8").trim().split("\n").filter(Boolean);
const uid = (await fetch(H + "/Users", { headers: hdr }).then((r) => r.json()))[0].Id;

const flipped = (g) => g.length > 0 && g.every((x) => x === x.toLowerCase());

/** Sample rather than scan all 30k - we only need a trend, cheaply. */
async function sampleFlipped(sample) {
    const r = await fetch(`${H}/Users/${uid}/Items?ids=${sample.join(",")}&Fields=Genres`, { headers: hdr })
        .then((x) => (x.ok ? x.json() : { Items: [] })).catch(() => ({ Items: [] }));
    return r.Items.filter((it) => flipped(it.Genres || [])).length;
}

console.log(`items to re-read: ${ids.length}  (gap ${GAP}ms, est queue time ${Math.round(ids.length * GAP / 60000)}m)`);
if (DRY) { console.log("dry run - nothing sent"); process.exit(0); }

let sent = 0, failed = 0;
const t0 = Date.now();
for (const id of ids) {
    const r = await fetch(
        `${H}/Items/${id}/Refresh?metadataRefreshMode=FullRefresh&imageRefreshMode=None&replaceAllMetadata=true`,
        { method: "POST", headers: hdr },
    ).catch(() => null);
    if (!r || !r.ok) failed++;
    sent++;
    await sleep(GAP);

    if (sent % 1000 === 0) {
        // Look back at a slice queued a while ago, so Jellyfin has had time on it.
        const lookback = ids.slice(Math.max(0, sent - 1000), Math.max(0, sent - 850));
        const hit = await sampleFlipped(lookback);
        const mins = (Date.now() - t0) / 60000;
        const eta = Math.round((ids.length - sent) / (sent / mins));
        console.log(`  queued ${sent}/${ids.length}  failed=${failed}  ` +
                    `recent-sample flipped ${hit}/${lookback.length}  ~${eta}m left`);
    }
}

console.log(`\nqueued all ${sent} (failed=${failed}) in ${Math.round((Date.now() - t0) / 60000)}m.`);
console.log("Jellyfin may still be working through its queue; measure with the counter script.");
