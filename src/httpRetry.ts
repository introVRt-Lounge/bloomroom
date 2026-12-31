const RETRYABLE = new Set([502, 503, 504]);

export function isRetryableStatus(status: number): boolean {
    return RETRYABLE.has(status);
}

export type FetchLike = (
    input: string,
    init?: RequestInit,
) => Promise<{
    ok: boolean;
    status: number;
    json: () => Promise<unknown>;
}>;

export type RetryOptions = {
    attempts?: number;
    delayMs?: number;
    fetchImpl?: FetchLike;
    init?: RequestInit;
};

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function httpError(status: number): Error {
    return new Error(`HTTP ${status}`);
}

/**
 * Catalog GETs sit behind requireJellyfin, which returns 503 until auth
 * finishes. A single failed fetch used to paint a permanent Listen error.
 * Retry 502/503/504 and network errors for the same window the server
 * spends authenticating to Jellyfin.
 */
export async function fetchJsonWithRetry<T = unknown>(
    url: string,
    options: RetryOptions = {},
): Promise<T> {
    const attempts = options.attempts ?? 100;
    const delayMs = options.delayMs ?? 1500;
    const fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike);
    let lastError: Error = new Error("request failed");

    for (let i = 0; i < attempts; i += 1) {
        try {
            const response = await fetchImpl(url, options.init);
            if (response.ok) {
                return (await response.json()) as T;
            }
            lastError = httpError(response.status);
            if (!isRetryableStatus(response.status)) {
                throw lastError;
            }
        } catch (err) {
            if (
                err instanceof Error &&
                /^HTTP \d+$/.test(err.message) &&
                !isRetryableStatus(Number(err.message.slice(5)))
            ) {
                throw err;
            }
            lastError = err instanceof Error ? err : new Error(String(err));
        }
        if (i < attempts - 1) {
            await sleep(delayMs);
        }
    }

    throw lastError;
}

/** A request that failed for a reason a person can be told (#302). */
export class RequestFailure extends Error {
    constructor(
        message: string,
        readonly status = 0,
    ) {
        super(message);
    }
}

export type ApiOptions = {
    /**
     * Safe to send twice. GETs always are. Without it a request is only repeated
     * when the answer shows the app never saw it.
     */
    repeatable?: boolean;
    /** Long enough to outlast a container being replaced. */
    attempts?: number;
    delayMs?: number;
    fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
};

const RESTARTING = "The app is restarting or offline. Try again in a minute.";
const UNREACHABLE = "Could not reach the server. It may be restarting, or your connection dropped.";
const SIGNED_OUT = "You are signed out. Reload the page to sign in again.";
const TOO_SLOW = "The server took too long to answer.";

/** Traefik's own 404, sent while no healthy container is behind the route. */
async function routeIsDown(response: Response): Promise<boolean> {
    if (response.status !== 404) return false;
    if (!(response.headers.get("content-type") ?? "").startsWith("text/plain")) return false;
    return (await response.clone().text()).trim() === "404 page not found";
}

async function failureFrom(response: Response): Promise<RequestFailure> {
    const { status } = response;
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    if (typeof body?.error === "string" && body.error) return new RequestFailure(body.error, status);
    if (status === 401 || status === 403) return new RequestFailure(SIGNED_OUT, status);
    if (status === 408 || status === 504 || status === 524) return new RequestFailure(TOO_SLOW, status);
    if (status === 502 || status === 503) return new RequestFailure(RESTARTING, status);
    return new RequestFailure(`The server answered with an error (${status}).`, status);
}

/**
 * fetch that waits out a restart and, when it cannot, says why in plain words.
 * Resolves only with a successful response; an abort is passed through.
 */
export async function apiFetch(
    url: string,
    init: RequestInit = {},
    options: ApiOptions = {},
): Promise<Response> {
    const repeatable = options.repeatable ?? (init.method ?? "GET") === "GET";
    const attempts = options.attempts ?? 40;
    const delayMs = options.delayMs ?? 1500;
    const fetchImpl = options.fetchImpl ?? ((input, opts) => fetch(input, opts));

    for (let attempt = 1; ; attempt += 1) {
        let failure: RequestFailure;
        let again: boolean;
        try {
            // An expired Cloudflare Access session answers with a redirect to
            // its login page; following it only yields an unreadable CORS error.
            const response = await fetchImpl(url, { ...init, redirect: "manual" });
            if (response.type === "opaqueredirect") throw new RequestFailure(SIGNED_OUT);
            if (response.ok) return response;
            const down = await routeIsDown(response);
            // A 503 worth waiting for says so with Retry-After, or comes from a
            // proxy with no message. One with a reason and no header is final.
            const notReady =
                response.status === 503 &&
                (response.headers.has("retry-after") ||
                    !(response.headers.get("content-type") ?? "").includes("json"));
            failure = down ? new RequestFailure(RESTARTING, 404) : await failureFrom(response);
            again = down || notReady || (repeatable && [502, 504].includes(response.status));
        } catch (err) {
            if (err instanceof RequestFailure || (err as Error)?.name === "AbortError") throw err;
            failure = new RequestFailure(UNREACHABLE);
            again = repeatable;
        }
        if (!again || attempt >= attempts) throw failure;
        await sleep(delayMs);
        init.signal?.throwIfAborted();
    }
}

/** The words to show for anything caught around a request. */
export function failureReason(err: unknown): string {
    if (err instanceof RequestFailure) return err.message;
    // A response that stops half way, as when the server goes down mid-stream.
    if (err instanceof TypeError) return UNREACHABLE;
    return err instanceof Error && err.message ? err.message : "Something went wrong.";
}
