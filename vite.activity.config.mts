import { defineConfig } from "vite";
import license from "rollup-plugin-license";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The listed presets, one file each, so a viewer fetches only what plays (#423). */
function visualPresets() {
    const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
    return {
        name: "visual-presets",
        generateBundle(this: { emitFile: (file: { type: "asset"; fileName: string; source: string }) => void }) {
            const names: string[] = JSON.parse(readFileSync(here("./client/activity/visual-presets.json"), "utf8"));
            names.forEach((name, i) =>
                this.emitFile({
                    type: "asset",
                    fileName: `presets/${i}.json`,
                    // A name may hold "#", which a URL reads as a fragment: join paths instead.
                    source: readFileSync(join(here("./node_modules/butterchurn-presets/presets/converted/"), name), "utf8"),
                }),
            );
        },
    };
}

/** The Discord Activity page (#399): its own small bundle, served on its own port. */
export default defineConfig({
    root: "client/activity",
    base: "./",
    plugins: [visualPresets()],
    esbuild: { jsx: "automatic" },
    resolve: { alias: { "@heroui/react": fileURLToPath(new URL("./client/activity/popover.tsx", import.meta.url)) } },
    build: {
        target: "es2022",
        outDir: "../../dist/activity",
        emptyOutDir: true,
        rollupOptions: {
            plugins: [
                license({
                    thirdParty: {
                        output: fileURLToPath(new URL("./dist/activity/THIRD_PARTY_LICENSES.txt", import.meta.url)),
                    },
                }),
            ],
        },
    },
});
