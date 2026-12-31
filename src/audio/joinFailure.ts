/**
 * Why a join could not be mixed, in words for the person who asked (#305).
 * ffmpeg quotes its input, and that URL carries the media server's key, so
 * nothing from the error reaches the screen with a URL or key in it.
 */

const KNOWN: Array<[RegExp, string]> = [
    [/resolve hostname|ENOTFOUND|EAI_AGAIN|Connection refused|ECONNREFUSED|No route to host|Connection timed out/i,
        "The mixer could not reach the media server."],
    [/\b40[13]\b|Unauthorized|Forbidden/i, "The media server refused the mixer. Its access key may need renewing."],
    [/\b404\b|Not Found/i, "One of these tracks is no longer on the media server."],
    [/AbortError|TimeoutError|aborted/i, "Mixing took more than two minutes, so it was stopped."],
    [/Invalid data found|moov atom|could not find codec|Decoder .* not found/i,
        "One of these files is damaged, or in a format the mixer cannot read."],
    [/ENOSPC|No space left/i, "The server has run out of disk space."],
];

export function redact(text: string): string {
    return text
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "(address)")
        .replace(/(api_?key|token)=[^&\s:]+/gi, "$1=***");
}

export function joinFailureReason(error: unknown): string {
    const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    const known = KNOWN.find(([pattern]) => pattern.test(redact(raw)));
    if (known) return known[1];
    const last = redact(raw).trim().split("\n").filter(Boolean).pop() ?? "";
    return `The mixer stopped with an error: ${last.slice(0, 160) || "no detail given"}`;
}
