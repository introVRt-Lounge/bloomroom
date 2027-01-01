/**
 * The four Discord calls the Activity needs to decide who may listen.
 *
 * OAuth2 code exchange and the instance lookup follow
 * https://docs.discord.com/developers/activities (building-an-activity and
 * multiplayer-experience); membership uses Get Current User Guild Member.
 */
import fetch from "node-fetch";
import { discordPicture } from "../audio/tapeContributors";

export type DiscordApiConfig = {
    appId: string;
    clientSecret: string;
    botToken: string;
    guildId: string;
    /** Role names or ids whose holders may record the shared mix. */
    hostRoles?: string[];
};

export type Member = {
    /** What the server calls them. */
    name: string;
    canHost: boolean;
    /** Their profile picture, on Discord's image host. */
    picture?: string;
};

export type DiscordApi = {
    /** OAuth2 authorization code to the user's access token. */
    exchangeCode(code: string): Promise<string | null>;
    userId(accessToken: string): Promise<string | null>;
    /** Null unless the user is a member of the server. */
    member(accessToken: string): Promise<Member | null>;
    /** True when Discord says this user is in this running instance of the Activity. */
    isInInstance(instanceId: string, userId: string): Promise<boolean>;
};

const API = "https://discord.com/api/v10";

/** Discord being limited or down is our problem, not a failed sign-in. */
function refused(res: { ok: boolean; status: number }): boolean {
    if (res.status === 429 || res.status >= 500) throw new Error(`Discord answered ${res.status}`);
    return !res.ok;
}

export function discordApi(cfg: DiscordApiConfig): DiscordApi {
    const get = async (path: string, authorization: string) => {
        const res = await fetch(`${API}${path}`, { headers: { authorization }, timeout: 10_000 });
        return refused(res) ? null : ((await res.json()) as Record<string, unknown>);
    };
    let roles: { at: number; ids: Set<string> } | null = null;
    /** The configured roles as ids; names are looked up, and kept for ten minutes. */
    const hostRoleIds = async () => {
        const wanted = (cfg.hostRoles ?? []).map((role) => role.toLowerCase());
        if (roles && Date.now() - roles.at < 10 * 60 * 1000) return roles.ids;
        const all = wanted.length
            ? ((await get(`/guilds/${cfg.guildId}/roles`, `Bot ${cfg.botToken}`)) as unknown as Array<{
                  id: string;
                  name: string;
              }> | null)
            : [];
        const ids = new Set(
            (all ?? [])
                .filter((r) => wanted.includes(r.id) || wanted.includes(r.name.toLowerCase()))
                .map((r) => r.id),
        );
        if (all) roles = { at: Date.now(), ids };
        return ids;
    };
    return {
        async exchangeCode(code) {
            const res = await fetch(`${API}/oauth2/token`, {
                method: "POST",
                headers: { "content-type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                    client_id: cfg.appId,
                    client_secret: cfg.clientSecret,
                    grant_type: "authorization_code",
                    code,
                }).toString(),
                timeout: 10_000,
            });
            if (refused(res)) return null;
            const body = (await res.json()) as { access_token?: unknown };
            return typeof body.access_token === "string" ? body.access_token : null;
        },
        async userId(accessToken) {
            const user = await get("/users/@me", `Bearer ${accessToken}`);
            return typeof user?.id === "string" ? user.id : null;
        },
        async member(accessToken) {
            const member = (await get(`/users/@me/guilds/${cfg.guildId}/member`, `Bearer ${accessToken}`)) as {
                nick?: string | null;
                roles?: string[];
                user?: { id?: string; avatar?: string | null; global_name?: string | null; username?: string };
            } | null;
            if (!member) return null;
            const allowed = await hostRoleIds();
            const { id, avatar } = member.user ?? {};
            const picture = id && avatar
                ? discordPicture(`https://cdn.discordapp.com/avatars/${id}/${avatar}.png?size=64`)
                : undefined;
            return {
                ...(picture ? { picture } : {}),
                name: (member.nick || member.user?.global_name || member.user?.username || "Someone").slice(0, 32),
                canHost: (member.roles ?? []).some((id) => allowed.has(id)),
            };
        },
        async isInInstance(instanceId, userId) {
            const instance = await get(
                `/applications/${cfg.appId}/activity-instances/${encodeURIComponent(instanceId)}`,
                `Bot ${cfg.botToken}`,
            );
            return Array.isArray(instance?.users) && instance.users.includes(userId);
        },
    };
}
