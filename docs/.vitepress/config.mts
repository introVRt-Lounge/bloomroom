import { defineConfig } from "vitepress";
import { withMermaid } from "vitepress-plugin-mermaid";

const repo = "https://github.com/introVRt-Lounge/bloomroom";

export default withMermaid(
    defineConfig({
        title: "Bloomroom",
        description: "Bring your Jellyfin. Bring your friends.",
        base: "/bloomroom/",
        appearance: "dark",
        srcExclude: ["handoffs/**", "release-notes/**", "README.md"],
        head: [["link", { rel: "icon", type: "image/svg+xml", href: "/bloomroom/favicon.svg" }]],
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
                        { text: "What you need", link: "/guide/what-you-need" },
                        { text: "Set up", link: "/guide/setup" },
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
                        { text: "Listen brainstorm", link: "/listen-brainstorm" },
                    ],
                },
            ],
            socialLinks: [{ icon: "github", link: repo }],
            footer: { message: "MIT licensed. DJ analysis is for non-commercial use only." },
        },
    }),
);
