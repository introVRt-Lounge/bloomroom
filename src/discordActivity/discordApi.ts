/**
 * The four Discord calls the Activity needs to decide who may listen.
 *
 * OAuth2 code exchange and the instance lookup follow
 * https://docs.discord.com/developers/activities (building-an-activity and
 * multiplayer-experience); membership uses Get Current User Guild Member.
 */
import fetch from "node-fetch";

export type DiscordApiConfig = {
    appId: string;
    clientSecret: string;
    botToken: string;
    guildId: string;
};

export type DiscordApi = {
    /** OAuth2 authorization code to the user's access token. */
    exchangeCode(code: string): Promise<string | null>;
    userId(accessToken: string): Promise<string | null>;
    isGuildMember(accessToken: string): Promise<boolean>;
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
        async isGuildMember(accessToken) {
            const member = await get(
                `/users/@me/guilds/${cfg.guildId}/member`,
                `Bearer ${accessToken}`,
            );
            return member !== null;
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
