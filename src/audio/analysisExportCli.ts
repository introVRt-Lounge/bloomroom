/**
 * `node dist/audio/analysisExportCli.js > analysis.jsonl`
 *
 * Every analysed track, one JAMS object per line on stdout; counts on stderr.
 * Only grids that pass the whole-file check carry beats. Reads only.
 */

import "dotenv/config";
import { resolveJellyfinDeviceId } from "../jellyfin/deviceId";
import { toJams } from "./analysisExport";
import { listGridIds, readGrid, sourceStamp } from "./djGridStore";
import { readSections } from "./djSections";

/** Ids per request, short enough for the query string. */
const PAGE = 100;

async function main(): Promise<void> {
    // stdout carries the records, so anything the client logs goes to stderr.
    console.log = console.error;
    // Logging in with the server's device id would log the server out.
    process.env.JELLYFIN_DEVICE_ID = `${resolveJellyfinDeviceId()}-export`;
    const { client } = await import("../jellyfin");
    if (!(await client.authenticate())) throw new Error("Jellyfin authentication failed");

    const ids = listGridIds();
    let exported = 0;
    let markerless = 0;
    let unreadable = 0;
    let gone = 0;
    for (let at = 0; at < ids.length; at += PAGE) {
        const page = ids.slice(at, at + PAGE);
        const files = await client.getTrackFiles(page);
        for (const itemId of page) {
            const file = files.get(itemId);
            // Stale: the file was removed, or replaced since it was analysed.
            const grid = file && readGrid(itemId, sourceStamp(file));
            if (!file || !grid) {
                gone += 1;
                continue;
            }
            const record = toJams(grid, file.path, readSections(itemId, sourceStamp(file)));
            if (!record) {
                unreadable += 1;
                continue;
            }
            if (!record.annotations.some((a) => a.namespace === "beat")) markerless += 1;
            if (!process.stdout.write(`${JSON.stringify(record)}\n`)) {
                await new Promise((resolve) => process.stdout.once("drain", resolve));
            }
            exported += 1;
        }
    }
    console.error(
        `exported ${exported} (${exported - markerless} with beatgrid), no tempo or key ${unreadable}, ` +
            `missing or changed ${gone}, of ${ids.length}`,
    );
}

main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
});
