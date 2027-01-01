import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import license from "rollup-plugin-license";
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";

/**
 * Cloudflare Access + Vite's crossorigin=anonymous on scripts means Access
 * cookies are omitted for lazy chunks. That yields ERR_HTTP2_PROTOCOL_ERROR /
 * "Failed to fetch dynamically imported module" for index2.js (HeroUI Modal),
 * so mint never opens. Strip crossorigin and keep a single JS bundle.
 */
function stripCrossorigin(): Plugin {
    return {
        name: "strip-crossorigin",
        transformIndexHtml(html) {
            return html.replace(/\s+crossorigin(?:="[^"]*")?/g, "");
        },
    };
}

/**
 * Signed-out pages (/share, /w/*) sit behind the same Access rules as the rest
 * of the app, which do not open image files. Carry the tab icon and the share
 * card's logo inside the HTML so those pages show them without a new open path.
 */
function inlineBrandImages(): Plugin {
    return {
        name: "inline-brand-images",
        apply: "build",
        closeBundle() {
            const out = (file: string) => fileURLToPath(new URL(`../dist/client/${file}`, import.meta.url));
            for (const page of ["index.html", "share.html"]) {
                let html = readFileSync(out(page), "utf8");
                for (const image of ["favicon.svg", "logo-dark.svg"]) {
                    const data = `data:image/svg+xml;base64,${readFileSync(out(image)).toString("base64")}`;
                    html = html.replaceAll(`"/assets/${image}"`, `"${data}"`);
                }
                writeFileSync(out(page), html);
            }
        },
    };
}

export default defineConfig({
    root: "client",
    base: "/assets",
    plugins: [react(), tailwindcss(), stripCrossorigin(), inlineBrandImages()],
    build: {
        target: "esnext",
        outDir: "../dist/client",
        emptyOutDir: true,
        sourcemap: true,
        cssCodeSplit: false,
        modulePreload: false,
        rollupOptions: {
            plugins: [
                // Minifying strips the notices that bundled packages require to travel with them.
                license({
                    thirdParty: {
                        output: fileURLToPath(new URL("../dist/client/THIRD_PARTY_LICENSES.txt", import.meta.url)),
                    },
                }),
            ],
            output: {
                // One JS file - no lazy index2.js fetch under Access.
                inlineDynamicImports: true,
                entryFileNames: "index.js",
                // Keep stable /assets/index.css for Access Bypass + cache.
                assetFileNames: (info) =>
                    info.name && info.name.endsWith(".css")
                        ? "index.css"
                        : "[name].[ext]",
                sourcemapFileNames: "[name].js.map",
            },
        },
    },
});
