/**
 * Start the Discord Activity listener when it is configured (#399).
 *
 * Off unless DISCORD_ACTIVITY_PORT and the Discord app's credentials are set.
 * The Activity shows a shelf of tapes: the ones shared from the web app and the
 * ones recorded in it. DISCORD_ACTIVITY_TAPE ("discord" by default) only names
 * the tape carried onto the shelf when upgrading.
 */
import { existsSync } from "fs";
import path from "path";
import type { RequestHandler } from "express";
import ProxyManager from "../jellyfin/proxy/proxyManager";
import { allowedBakeRoots } from "../audio/bakeDir";
import { bakedAudioFilePath, isSafeBakedPath } from "../audio/bakedStream";
import { adoptNamedTape, findTapeById, listTapes } from "../audio/listenLedger";
import { discordApi } from "./discordApi";
import type { MixLibrary } from "./mixLibrary";
import { proxyVerifier } from "./signInLimits";
import { createActivityServer, type ActivityTape } from "./server";

/** Every tape on the shelf that can be played right now, newest first. */
export function shelfTapes(tapeName: string): ActivityTape[] {
    adoptNamedTape(tapeName);
    const shelf: ActivityTape[] = [];
    for (const entry of listTapes(Number.MAX_SAFE_INTEGER)) {
        if (!entry.inDiscordAt || entry.status !== "live") continue;
        const proxy = entry.proxyId ? ProxyManager.getProxy(entry.proxyId) : undefined;
        const filePath = proxy ? bakedAudioFilePath(proxy) : null;
        if (!filePath || !isSafeBakedPath(filePath, allowedBakeRoots())) continue;
        if (!existsSync(filePath)) continue;
        const rows = entry.timeline?.tracks ?? [];
        // The list above has no user ids; who added what is matched on the stored row.
        const stored = findTapeById(entry.id);
        const nameOf = (id?: string) => stored?.contributors?.find((c) => id && c.discordUserId === id)?.name;
        shelf.push({
            id: entry.id,
            title: entry.name || entry.label,
            name: entry.name ?? null,
            label: entry.label,
            crossfaded: entry.crossfadeMs > 0,
            contributors: entry.contributors,
            filePath,
            tracks: rows.map(({ itemId, name, artist, startMs }) => ({
                name,
                artist,
                startMs,
                by: nameOf(stored?.addedBy?.[itemId]),
            })),
            totalMs: entry.timeline?.totalMs ?? null,
            recordedAt: entry.recordedAt,
            expiresAt: entry.expiresAt,
        });
    }
    return shelf;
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
        shelf: () => shelfTapes(tapeName),
        staticDir: path.resolve("dist/activity"),
        track,
    });
    server.on("error", (error) => console.error("Discord Activity server error:", error));
    server.listen(port, () => console.log(`Discord Activity listening on port ${port}`));
    return () => server.playingListeners();
}
