/**
 * Is anyone using the app? Watchtower asks before replacing the container (#302).
 * Also writes every server error to the log.
 */

import type { RequestHandler } from "express";

/** How long after the last real request the app still counts as in use. */
export const IDLE_MS = 10 * 60 * 1000;

/** Requests that say nothing about a person: health checks, page furniture and
 *  the "is my request ready" polls an open tab sends for ever. */
const BACKGROUND =
    /^\/(|healthz|busy|config|share|og\.png|favicon\.ico|icon-\d+\.png|assets\/.*|api\/(album|movie)-requests(\/.*)?)$/;

export function createActivity(now: () => number = Date.now) {
    let inFlight = 0;
    let lastAt = -Infinity;

    const track: RequestHandler = (req, res, next) => {
        const counts = !(req.method === "GET" && BACKGROUND.test(req.path));
        const path = req.path;
        if (counts) inFlight += 1;
        res.once("close", () => {
            if (counts) {
                inFlight -= 1;
                // A scanner's 404 is not a user.
                if (res.statusCode < 400) lastAt = now();
            }
            // /busy answers 503 by design, every minute an update is waiting.
            if (res.statusCode >= 500 && path !== "/busy") console.error(`${req.method} ${path} answered ${res.statusCode}`);
        });
        next();
    };

    /** Why a restart would hurt somebody right now, or null. */
    const busyReason = (work: { bakes: number; watchers: number; listeners?: number }): string | null => {
        if (work.bakes) return `${work.bakes} bake(s) running`;
        if (work.watchers) return `${work.watchers} watch-together connection(s) open`;
        if (work.listeners) return `${work.listeners} Discord Activity listener(s)`;
        if (inFlight) return `${inFlight} request(s) in progress`;
        const idleFor = now() - lastAt;
        return idleFor < IDLE_MS ? `used ${Math.round(idleFor / 1000)} s ago` : null;
    };

    return { track, busyReason };
}
