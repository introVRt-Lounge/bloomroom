/**
 * Start the Discord Activity listener when it is configured (#399).
 *
 * Off unless DISCORD_ACTIVITY_PORT and the Discord app's credentials are set.
 * The tape on offer is the newest live one named DISCORD_ACTIVITY_TAPE
 * ("discord" by default), so it is chosen from the tape history in the UI.
 */
import { existsSync } from "fs";
import path from "path";
import type { RequestHandler } from "express";
import ProxyManager from "../jellyfin/proxy/proxyManager";
import { allowedBakeRoots } from "../audio/bakeDir";
import { bakedAudioFilePath, isSafeBakedPath } from "../audio/bakedStream";
import { listTapes, LEDGER_MAX_ENTRIES } from "../audio/listenLedger";
import { discordApi } from "./discordApi";
import type { MixLibrary } from "./mixLibrary";
import { proxyVerifier } from "./signInLimits";
import { createActivityServer, type ActivityTape } from "./server";

export function tapeNamed(name: string): ActivityTape | null {
    const wanted = name.trim().toLowerCase();
    for (const entry of listTapes(LEDGER_MAX_ENTRIES, new Date(), { namedOnly: true })) {
        if (entry.status !== "live" || entry.name?.trim().toLowerCase() !== wanted) continue;
        const proxy = entry.proxyId ? ProxyManager.getProxy(entry.proxyId) : undefined;
        const filePath = proxy ? bakedAudioFilePath(proxy) : null;
        if (!filePath || !isSafeBakedPath(filePath, allowedBakeRoots())) continue;
        if (!existsSync(filePath)) continue;
        const rows = entry.timeline?.tracks ?? [];
        return {
            id: entry.id,
            title: entry.label,
            filePath,
            tracks: rows.map(({ name, artist, startMs }) => ({ name, artist, startMs })),
            totalMs: entry.timeline?.totalMs ?? null,
        };
    }
    return null;
}

/** Returns how many people are listening right now, for the restart check. */
export function startDiscordActivity(track?: RequestHandler, library?: MixLibrary): () => number {
    const nobody = () => 0;
    const env = (key: string) => (process.env[key] || "").trim();
    const port = Number(env("DISCORD_ACTIVITY_PORT"));
    if (!port) return nobody;
    const config = {
        appId: env("DISCORD_APP_ID"),
        clientSecret: env("DISCORD_CLIENT_SECRET"),
        botToken: env("DISCORD_BOT_TOKEN"),
        guildId: env("DISCORD_GUILD_ID"),
    };
    const missing = Object.entries(config)
        .filter(([, value]) => !value)
        .map(([key]) => key);
    if (missing.length) {
        console.warn(`Discord Activity not started; missing: ${missing.join(", ")}`);
        return nobody;
    }
    const tapeName = env("DISCORD_ACTIVITY_TAPE") || "discord";
    const server = createActivityServer({
        clientId: config.appId,
        api: discordApi({
            ...config,
            hostRoles: env("DISCORD_ACTIVITY_HOST_ROLE")
                .split(",")
                .map((role) => role.trim())
                .filter(Boolean),
        }),
        library,
        verifyProxy: proxyVerifier(env("DISCORD_PUBLIC_KEY"), config.appId),
        tape: () => tapeNamed(tapeName),
        staticDir: path.resolve("dist/activity"),
        track,
    });
    server.on("error", (error) => console.error("Discord Activity server error:", error));
    server.listen(port, () => console.log(`Discord Activity listening on port ${port}`));
    return () => server.playingListeners();
}
