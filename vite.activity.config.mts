import { defineConfig } from "vite";
import license from "rollup-plugin-license";
import { fileURLToPath } from "node:url";

/** The Discord Activity page (#399): its own small bundle, served on its own port. */
export default defineConfig({
    root: "client/activity",
    base: "./",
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
