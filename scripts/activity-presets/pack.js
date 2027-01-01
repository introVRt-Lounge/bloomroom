// Keep the presets that passed the screen and write the file the build reads.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const [dir, ...screens] = process.argv.slice(2);
const names = JSON.parse(fs.readFileSync(path.join(dir, "names.json")));
const keep = (r) =>
    !r.failed && !r.badShader &&
    r.white <= 0.2 && r.luma >= 0.05 && r.luma <= 0.65 &&
    r.change >= 0.004 && r.change <= 0.12 &&
    r.flashes <= 1 && r.ms <= 8 && r.lit > 0.08;
const kept = screens
    .flatMap((f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(JSON.parse))
    .filter(keep)
    .sort((a, b) => a.i - b.i);

const lines = kept.map((r) => JSON.stringify({ name: names[r.i], ...JSON.parse(fs.readFileSync(path.join(dir, `${r.i}.json`))) }));
const repo = path.join(__dirname, "../../client/activity");
fs.writeFileSync(path.join(repo, "presets.jsonl.gz"), zlib.gzipSync(lines.join("\n") + "\n", { level: 9 }));
fs.writeFileSync(path.join(repo, "visual-presets.json"), JSON.stringify({ count: kept.length }) + "\n");
console.log(`${kept.length} presets kept`);
