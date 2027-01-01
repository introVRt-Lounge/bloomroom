import { defineConfig, type HeadConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";
import llmstxt from "vitepress-plugin-llms";

const repo = "https://github.com/introVRt-Lounge/bloomroom";
const site = "https://introvrt-lounge.github.io/bloomroom/";

export default withMermaid(
    defineConfig({
        title: "Bloomroom",
        description: "Bring your Jellyfin. Bring your friends.",
        base: "/bloomroom/",
        appearance: "dark",
        srcExclude: ["handoffs/**", "release-notes/**", "README.md"],
        head: [["link", { rel: "icon", type: "image/svg+xml", href: "/bloomroom/favicon.svg" }]],
        // Link previews. Crawlers need absolute addresses.
        transformHead({ pageData, title, description }) {
            const url = site + pageData.relativePath.replace(/(^|\/)index\.md$/, "$1").replace(/\.md$/, ".html");
            const tags: Record<string, string> = {
                "og:type": "website",
                "og:site_name": "Bloomroom",
                "og:title": title,
                "og:description": description,
                "og:url": url,
                "og:image": `${site}og.png`,
                "og:image:width": "1200",
                "og:image:height": "630",
                "og:image:alt": "Bloomroom. Bring your Jellyfin. Bring your friends.",
            };
            return [
                ...Object.entries(tags).map(([property, content]) => ["meta", { property, content }] as HeadConfig),
                ["meta", { name: "twitter:card", content: "summary_large_image" }],
            ];
        },
        // llms.txt, llms-full.txt and a .md copy of each page (llmstxt.org), built from these pages.
        vite: { plugins: [llmstxt({ domain: "https://introvrt-lounge.github.io", customLLMsTxtTemplate: "# {title}\n\n{description}\n\n{details}\n\n{toc}", details: "Install with the minimal setup first, then add services from the maximal setup. Run each check before calling it installed.", ignoreFiles: ["terms.md", "privacy.md"] })] },
        // Local addresses in setup steps are not pages.
        ignoreDeadLinks: "localhostLinks",
        markdown: {
            config(md) {
                // The reference pages also read on GitHub, where ../X points at the
                // repository root. On the site that file only exists on GitHub.
                md.core.ruler.push("repo-links", (state) => {
                    for (const token of state.tokens) {
                        for (const child of token.children ?? []) {
                            const href = child.type === "link_open" ? child.attrGet("href") : null;
                            if (href?.startsWith("../") && !href.startsWith("../guide/") && state.env.relativePath && !state.env.relativePath.includes("/")) {
                                child.attrSet("href", `${repo}/blob/master/${href.slice(3)}`);
                            }
                        }
                    }
                });
            },
        },
        themeConfig: {
            logo: "/favicon.svg",
            search: { provider: "local" },
            nav: [
                { text: "Set up", link: "/guide/setup" },
                { text: "Use", link: "/guide/watch" },
                { text: "Reference", link: "/architecture" },
            ],
            sidebar: [
                {
                    text: "Start",
                    items: [
                        { text: "Choose your setup", link: "/guide/what-you-need" },
                        { text: "Minimal setup", link: "/guide/setup" },
                        { text: "Maximal setup", link: "/guide/maximal" },
                        { text: "Troubleshooting", link: "/guide/troubleshooting" },
                    ],
                },
                {
                    text: "Use",
                    items: [
                        { text: "Watch", link: "/guide/watch" },
                        { text: "Listen", link: "/guide/listen" },
                        { text: "Build a mix", link: "/guide/mix" },
                        { text: "Requests", link: "/guide/requests" },
                    ],
                },
                {
                    text: "IntroVRt Lounge service",
                    items: [
                        { text: "Terms of Service", link: "/terms" },
                        { text: "Privacy Policy", link: "/privacy" },
                    ],
                },
                {
                    text: "Reference",
                    collapsed: true,
                    items: [
                        { text: "Architecture", link: "/architecture" },
                        { text: "Deployment", link: "/deployment" },
                        { text: "Dependencies", link: "/dependencies" },
                        { text: "Capability URLs", link: "/capability-urls" },
                        { text: "DJ sets", link: "/dj-sets" },
                        { text: "Mix cart", link: "/listen-mix-cart" },
                        { text: "Watch Together", link: "/watch-together" },
                        { text: "Movie requests", link: "/movie-requests" },
                        { text: "Album requests", link: "/album-requests" },
                        { text: "YouTube", link: "/youtube-listen" },
                        { text: "Discord Activity", link: "/discord-activity" },
                        { text: "Releases", link: "/releases" },
                        { text: "Listen ideas", link: "/listen-brainstorm" },
                    ],
                },
            ],
            socialLinks: [{ icon: "github", link: repo }],
            footer: { message: "MIT licensed. DJ analysis is for non-commercial use only." },
        },
    }),
);
