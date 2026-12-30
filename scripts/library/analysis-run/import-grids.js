// Load analysis results into the app's grid store (#263), through the app's own
// validation and writer. Reads run.py's JSONL on stdin, inside the app container:
//
//   docker exec -i vrchat-jellyfin node -e "$(cat import-grids.js)" < batch.jsonl
//
// A track that already has a current grid is left as it is.
const { parseDjReport } = require("/app/dist/audio/djAnalyze");
const { hasGrid, writeGrid } = require("/app/dist/audio/djGridStore");

const lines = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean);
let written = 0;
let present = 0;
let refused = 0;
for (const line of lines) {
    const { itemId, runtimeTicks, report } = JSON.parse(line);
    const stamp = String(runtimeTicks ?? 0);
    const parsed = parseDjReport(report);
    if (!parsed) refused += 1;
    else if (hasGrid(itemId, stamp)) present += 1;
    else {
        writeGrid(itemId, stamp, parsed);
        written += 1;
    }
}
console.log(`written ${written}, already present ${present}, refused ${refused}, of ${lines.length}`);
