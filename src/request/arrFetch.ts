import fetch, { type RequestInit, type Response } from "node-fetch";

/** A hung acquisition app must end in an error, not a request that never answers. */
export function arrFetch(url: string, init: RequestInit = {}): Promise<Response> {
    return fetch(url, { timeout: init.method ? 60_000 : 8_000, ...init });
}
