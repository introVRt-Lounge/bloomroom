import fetch from "node-fetch";

export interface DiscordNotifyConfig {
    webhookUrl: string;
}

export function readDiscordNotifyConfig(
    env: NodeJS.ProcessEnv = process.env,
): DiscordNotifyConfig | null {
    const webhookUrl = (env.DISCORD_REQUEST_READY_WEBHOOK_URL || "").trim();
    if (!webhookUrl.startsWith("https://discord.com/api/webhooks/")) return null;
    return { webhookUrl };
}

function escapeDiscord(text: string): string {
    return text.replace(/([\\_*`~|])/g, "\\$1");
}

export async function postMovieRequestQueued(opts: {
    webhookUrl: string;
    discordUserId: string;
    title: string;
    year: number | null;
}): Promise<string | null> {
    const label = opts.year ? `${opts.title} (${opts.year})` : opts.title;
    const content = `<@${opts.discordUserId}> requested **${escapeDiscord(label)}** — queued for the mint library.`;
    return postWebhook(opts.webhookUrl, content, opts.discordUserId);
}

export async function postMovieRequestReady(opts: {
    webhookUrl: string;
    discordUserId: string;
    title: string;
    year: number | null;
}): Promise<string | null> {
    const label = opts.year ? `${opts.title} (${opts.year})` : opts.title;
    const content = `<@${opts.discordUserId}> — **${escapeDiscord(label)}** is ready in the mint library.`;
    return postWebhook(opts.webhookUrl, content, opts.discordUserId);
}

/** Returns the message id, so the message can be removed with its request record. */
async function postWebhook(webhookUrl: string, content: string, userId: string): Promise<string | null> {
    const url = new URL(webhookUrl);
    url.searchParams.set("wait", "true");
    const res = await fetch(url.toString(), {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "User-Agent": "bloomroom-movie-request/1.0",
        },
        body: JSON.stringify({
            content,
            allowed_mentions: { users: [userId] },
        }),
    });
    if (!res.ok) {
        const body = await res.text();
        throw new Error(`Discord webhook failed (${res.status}): ${body.slice(0, 200)}`);
    }
    const message = (await res.json().catch(() => null)) as { id?: unknown } | null;
    return typeof message?.id === "string" ? message.id : null;
}

/** A message that is already gone counts as removed. */
export async function deleteWebhookMessage(webhookUrl: string, messageId: string): Promise<void> {
    const url = new URL(webhookUrl);
    url.pathname = `${url.pathname.replace(/\/$/, "")}/messages/${encodeURIComponent(messageId)}`;
    const res = await fetch(url.toString(), { method: "DELETE", timeout: 10_000 });
    if (!res.ok && res.status !== 404) {
        throw new Error(`Discord webhook message delete failed (${res.status})`);
    }
}
