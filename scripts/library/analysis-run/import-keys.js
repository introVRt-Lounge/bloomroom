// Put the CNN key (#277) on grids already in the app's store. Reads run.py
// `keys` JSONL on stdin, inside the app container:
//
//   docker exec -i vrchat-jellyfin node -e "$(cat import-keys.js)" < keys.jsonl
//
// Grids that already carry a CNN key, or belong to another version of the
// track, are left as they are.
const { setGridKey } = require("/app/dist/audio/djGridStore");

const lines = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean);
let changed = 0;
for (const line of lines) {
    const { itemId, runtimeTicks, key } = JSON.parse(line);
    if (setGridKey(itemId, String(runtimeTicks ?? 0), key)) changed += 1;
}
console.log(`keys replaced ${changed} of ${lines.length}`);
