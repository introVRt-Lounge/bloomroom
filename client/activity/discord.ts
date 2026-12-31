/**
 * Sign-in through the Embedded App SDK, as in Discord's starter sample:
 * ready, authorize, exchange the code on our server, authenticate.
 */
import { DiscordSDK } from "@discord/embedded-app-sdk";

let ready: Promise<{ sdk: DiscordSDK; clientId: string }> | null = null;

/** One SDK per page: a second sign-in reuses the same connection to Discord. */
function connectSdk() {
    ready ??= (async () => {
        const { clientId } = await (await fetch("/api/config")).json();
        const sdk = new DiscordSDK(clientId);
        await sdk.ready();
        return { sdk, clientId };
    })();
    return ready;
}

export async function signIn(): Promise<string> {
    const { sdk, clientId } = await connectSdk();
    const { code } = await sdk.commands.authorize({
        client_id: clientId,
        response_type: "code",
        state: "",
        prompt: "none",
        scope: ["identify", "guilds.members.read"],
    });
    const res = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, instanceId: sdk.instanceId }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
        const error = new Error(body.error || "Sign-in failed.");
        if (res.status === 429 || res.status === 502) error.name = "Busy";
        throw error;
    }
    await sdk.commands.authenticate({ access_token: body.accessToken });
    return body.session;
}
