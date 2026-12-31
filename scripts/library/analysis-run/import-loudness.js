// Store the library run's R128 loudness (#305) in the app. Reads run.py
// `loudness` JSONL on stdin, inside the app container:
//
//   docker exec -i vrchat-jellyfin node -e "$(cat import-loudness.js)" < loudness.jsonl
const { writeMeasurement } = require("/app/dist/audio/djGridStore");

const lines = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean);
for (const line of lines) {
    const { itemId, runtimeTicks, integratedLufs, truePeakDb } = JSON.parse(line);
    writeMeasurement(itemId, String(runtimeTicks ?? 0), {
        headSilenceMs: null,
        tailSilenceMs: null,
        integratedLufs,
        truePeakDb,
    });
}
console.log(`loudness stored for ${lines.length}`);
