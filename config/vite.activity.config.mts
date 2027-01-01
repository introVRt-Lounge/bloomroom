import { defineConfig } from "vite";
import license from "rollup-plugin-license";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

/** The listed presets, one file each, so a viewer fetches only what plays (#423). */
function visualPresets() {
    const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
    return {
        name: "visual-presets",
        generateBundle(this: { emitFile: (file: { type: "asset"; fileName: string; source: string }) => void }) {
            const lines = gunzipSync(readFileSync(fileURLToPath(new URL("../client/activity/presets.jsonl.gz", import.meta.url))));
            lines
                .toString()
                .trim()
                .split("\n")
                .forEach((source, i) => this.emitFile({ type: "asset", fileName: `presets/${i}.json`, source }));
        },
    };
}

/** The Discord Activity page (#399): its own small bundle, served on its own port. */
export default defineConfig({
    root: "client/activity",
    base: "./",
    plugins: [visualPresets()],
    esbuild: { jsx: "automatic" },
    resolve: { alias: { "@heroui/react": fileURLToPath(new URL("../client/activity/popover.tsx", import.meta.url)) } },
    build: {
        target: "es2022",
        outDir: "../../dist/activity",
        emptyOutDir: true,
        rollupOptions: {
            plugins: [
                license({
                    thirdParty: {
                        output: fileURLToPath(new URL("../dist/activity/THIRD_PARTY_LICENSES.txt", import.meta.url)),
                    },
                }),
            ],
        },
    },
});
