/**
 * The Discord Activity's own listener (#399).
 *
 * It is a second Express app on a second port, not routes on the main one, so
 * that what Discord's proxy can reach is exactly what is declared in this file.
 * The main app sits behind Cloudflare Access, which cannot run inside the
 * Activity iframe; this listener authenticates with Discord instead.
 *
 * Public without a session: the page, its script and style, and the client id.
 * Everything else needs a session, which needs a guild member who Discord says
 * is in the instance.
 *
 * Token lifetime: the Discord access token is used once, to check membership,
 * and is not stored. Our session token lives in memory for SESSION_TTL_MS; when
 * it lapses, or the process restarts, the client is told so and signs in again.
 */
import { randomBytes } from "crypto";
import express from "express";
import http from "http";
import path from "path";
import { WebSocket, WebSocketServer } from "ws";
import {
    applyHostCommand,
    initialPlayState,
    type HostCommand,
    type WatchPlayState,
} from "../watchTogether/playState";
import type { DiscordApi } from "./discordApi";

export const SESSION_TTL_MS = 6 * 60 * 60 * 1000;
const FAILED_SIGN_INS_PER_MINUTE = 20;
const SIGN_INS_AT_ONCE = 8;
const SOCKETS_PER_USER = 3;
const MESSAGES_PER_10_SEC = 40;
const MAX_BUFFERED_BYTES = 1024 * 1024;
const TAPE_CACHE_MS = 2000;
/** How long an empty room keeps its place, so a dropped connection loses nothing. */
export const EMPTY_ROOM_MS = 10 * 60 * 1000;
export const HEARTBEAT_MS = 30_000;
/** Close code telling the client to sign in again. */
export const CLOSE_SIGN_IN_AGAIN = 4001;

export type ActivityTape = {
    id: string;
    title: string;
    filePath: string;
    tracks: Array<{ name: string | null; artist: string | null; startMs: number }>;
    totalMs: number | null;
};

export type ActivityServerOptions = {
    clientId: string;
    api: DiscordApi;
    /** The one tape on offer right now; null when none is available. */
    tape: () => ActivityTape | null;
    staticDir: string;
    /** Lets the host app count tape downloads as "busy" before it restarts. */
    track?: express.RequestHandler;
    now?: () => number;
    heartbeatMs?: number;
};

export type ActivityServer = http.Server & {
    /** Listeners in rooms that are playing: a restart now would stop them. */
    playingListeners(): number;
};

type Session = { userId: string; instanceId: string; expiresAt: number };
type Room = {
    tapeId: string;
    state: WatchPlayState;
    sockets: Map<WebSocket, string>;
    emptySince: number | null;
};

export function createActivityServer(opts: ActivityServerOptions): ActivityServer {
    const now = opts.now ?? Date.now;
    const sessions = new Map<string, Session>();
    const rooms = new Map<string, Room>();
    /**
     * Failed sign-ins per caller. Only failures count: members all arrive from
     * Discord's proxy, so a count of attempts would let a stranger lock them out.
     */
    const failures = new Map<string, { startedAt: number; count: number }>();
    let signingIn = 0;
    let cachedTape: { at: number; tape: ActivityTape | null } | null = null;

    // Looking the tape up reads the disk; listeners must not be able to drive that.
    const currentTape = (): ActivityTape | null => {
        const at = now();
        if (!cachedTape || at - cachedTape.at >= TAPE_CACHE_MS) cachedTape = { at, tape: opts.tape() };
        return cachedTape.tape;
    };

    const sessionFor = (token: string): Session | null => {
        const session = sessions.get(token);
        if (!session) return null;
        if (session.expiresAt > now()) return session;
        sessions.delete(token);
        return null;
    };

    const app = express();
    app.disable("x-powered-by");
    app.use(express.static(opts.staticDir, { index: "index.html" }));

    app.get("/api/config", (_req, res) => {
        res.json({ clientId: opts.clientId });
    });

    app.post("/api/session", express.json({ limit: "4kb" }), async (req, res) => {
        const at = now();
        // Set by Cloudflare, which is in front of this port; a caller cannot forge it there.
        const caller = req.get("cf-connecting-ip") || req.socket.remoteAddress || "unknown";
        for (const [key, entry] of failures) {
            if (at - entry.startedAt > 60_000) failures.delete(key);
        }
        const failed = () => {
            const entry = failures.get(caller) ?? { startedAt: at, count: 0 };
            entry.count += 1;
            failures.set(caller, entry);
        };
        if ((failures.get(caller)?.count ?? 0) >= FAILED_SIGN_INS_PER_MINUTE || signingIn >= SIGN_INS_AT_ONCE) {
            res.set("Retry-After", "10");
            res.status(429).json({ error: "Busy signing people in; trying again shortly." });
            return;
        }
        const { code, instanceId } = req.body ?? {};
        if (typeof code !== "string" || typeof instanceId !== "string" || !code || !instanceId) {
            res.status(400).json({ error: "Missing sign-in code or instance." });
            return;
        }
        signingIn += 1;
        try {
            const accessToken = await opts.api.exchangeCode(code);
            const userId = accessToken ? await opts.api.userId(accessToken) : null;
            if (!accessToken || !userId) {
                failed();
                res.status(401).json({ error: "Discord did not accept the sign-in." });
                return;
            }
            if (!(await opts.api.isGuildMember(accessToken))) {
                failed();
                res.status(403).json({ error: "Listening is for IntroVRt Lounge members." });
                return;
            }
            if (!(await opts.api.isInInstance(instanceId, userId))) {
                failed();
                res.status(403).json({ error: "Discord does not list you in this Activity." });
                return;
            }
            for (const [token, session] of sessions) {
                if (session.expiresAt <= at) sessions.delete(token);
            }
            const session = randomBytes(24).toString("base64url");
            sessions.set(session, { userId, instanceId, expiresAt: at + SESSION_TTL_MS });
            res.json({ session, accessToken });
        } catch (error) {
            console.error("Activity sign-in failed:", error instanceof Error ? error.message : error);
            res.status(502).json({ error: "Could not reach Discord; try again." });
        } finally {
            signingIn -= 1;
        }
    });

    // A media element cannot send headers, so the session travels in the path.
    // The tape id keeps a player from reading a replacement file half way through.
    const countAsBusy: express.RequestHandler = opts.track ?? ((_req, _res, next) => next());
    app.get("/media/:session/:tapeId", countAsBusy, (req, res) => {
        if (!sessionFor(req.params.session)) {
            res.status(401).end();
            return;
        }
        const tape = currentTape();
        if (!tape || tape.id !== req.params.tapeId) {
            res.status(404).end();
            return;
        }
        res.type("video/mp4");
        res.set("Cache-Control", "private, no-store");
        res.sendFile(path.resolve(tape.filePath), (error) => {
            if (error && !res.headersSent) res.status(404).end();
        });
    });

    app.use((_req, res) => {
        res.status(404).end();
    });
    // Express's own handler answers with a stack trace; this port is public.
    app.use(((error, _req, res, _next) => {
        res.status(typeof error?.status === "number" ? error.status : 500).end();
    }) as express.ErrorRequestHandler);

    const server = http.createServer(app) as ActivityServer;
    const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
    const alive = new WeakSet<WebSocket>();
    const tokens = new WeakMap<WebSocket, string>();

    server.on("upgrade", (req, socket, head) => {
        socket.on("error", () => socket.destroy());
        const match = /^\/ws\/([A-Za-z0-9_-]+)$/.exec((req.url ?? "").split("?")[0]);
        if (!match) {
            socket.destroy();
            return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => join(ws, match[1]));
    });

    const send = (ws: WebSocket, message: unknown) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        // A client that stops reading must not fill the process's memory.
        if (ws.bufferedAmount > MAX_BUFFERED_BYTES) ws.terminate();
        else ws.send(JSON.stringify(message));
    };

    const publicTape = (tape: ActivityTape | null) =>
        tape && { id: tape.id, title: tape.title, tracks: tape.tracks, totalMs: tape.totalMs };

    /** A room starts over, paused at the top, when the tape changes. */
    const onTape = (room: Room, tape: ActivityTape | null): boolean => {
        const id = tape?.id ?? "";
        if (room.tapeId === id) return false;
        room.tapeId = id;
        room.state = { ...initialPlayState(now()), rev: room.state.rev + 1 };
        return true;
    };

    const broadcast = (room: Room) => {
        const tape = currentTape();
        onTape(room, tape);
        const message = {
            type: "room",
            tape: publicTape(tape),
            state: room.state,
            serverNowMs: now(),
            listeners: room.sockets.size,
        };
        for (const ws of room.sockets.keys()) send(ws, message);
    };

    const leave = (instanceId: string, room: Room, ws: WebSocket) => {
        if (!room.sockets.delete(ws)) return;
        if (room.sockets.size) {
            broadcast(room);
            return;
        }
        // Nobody left: hold the place rather than play to an empty room.
        room.state = applyHostCommand(room.state, { type: "pause" }, now()) ?? room.state;
        room.emptySince = now();
    };

    function join(ws: WebSocket, token: string) {
        // First, before anything can close the socket: an unhandled "error" from a
        // bad frame would take down the whole process, web app included.
        ws.on("error", () => ws.terminate());
        const session = sessionFor(token);
        if (!session) {
            ws.close(CLOSE_SIGN_IN_AGAIN, "sign in again");
            return;
        }
        const { instanceId, userId } = session;
        let room = rooms.get(instanceId);
        if (!room) {
            room = {
                tapeId: currentTape()?.id ?? "",
                state: initialPlayState(now()),
                sockets: new Map(),
                emptySince: null,
            };
            rooms.set(instanceId, room);
        }
        const joined = room;
        // The newest connection wins: the older ones are usually already dead.
        const mine = [...joined.sockets].filter(([, id]) => id === userId).map(([socket]) => socket);
        for (const old of mine.slice(0, Math.max(0, mine.length - SOCKETS_PER_USER + 1))) {
            joined.sockets.delete(old);
            old.terminate();
        }
        joined.sockets.set(ws, userId);
        joined.emptySince = null;
        alive.add(ws);
        tokens.set(ws, token);
        broadcast(joined);

        let window = { startedAt: now(), count: 0 };
        ws.on("pong", () => alive.add(ws));
        ws.on("message", (raw) => {
            const at = now();
            if (at - window.startedAt > 10_000) window = { startedAt: at, count: 0 };
            if (++window.count > MESSAGES_PER_10_SEC) return;
            if (!sessionFor(token)) {
                ws.close(CLOSE_SIGN_IN_AGAIN, "sign in again");
                return;
            }
            let message: { type?: unknown; positionSec?: unknown; t0?: unknown };
            try {
                message = JSON.parse(String(raw));
            } catch {
                return;
            }
            if (message?.type === "ping") {
                send(ws, { type: "pong", t0: message.t0, serverNowMs: at });
                return;
            }
            const type = message?.type;
            if (type !== "play" && type !== "pause" && type !== "seek") return;
            const command = {
                type,
                ...(typeof message.positionSec === "number"
                    ? { positionSec: message.positionSec }
                    : {}),
            } as HostCommand;
            // A command aimed at a tape that has just been replaced is dropped.
            if (onTape(joined, currentTape())) {
                broadcast(joined);
                return;
            }
            // Times are the server's: a listener cannot backdate the room.
            const next = applyHostCommand(joined.state, command, at);
            if (!next) return;
            joined.state = next;
            broadcast(joined);
        });
        ws.on("close", () => leave(instanceId, joined, ws));
    }

    const heartbeat = setInterval(() => {
        for (const [instanceId, room] of rooms) {
            if (room.emptySince !== null) {
                if (now() - room.emptySince > EMPTY_ROOM_MS) rooms.delete(instanceId);
                continue;
            }
            for (const ws of [...room.sockets.keys()]) {
                if (!sessionFor(tokens.get(ws) ?? "")) {
                    ws.close(CLOSE_SIGN_IN_AGAIN, "sign in again");
                    leave(instanceId, room, ws);
                } else if (!alive.has(ws)) {
                    ws.terminate();
                    leave(instanceId, room, ws);
                } else {
                    alive.delete(ws);
                    ws.ping();
                }
            }
            // A new tape is announced without waiting for someone to press something.
            if (room.sockets.size && onTape(room, currentTape())) broadcast(room);
        }
    }, opts.heartbeatMs ?? HEARTBEAT_MS);
    heartbeat.unref();
    server.on("close", () => clearInterval(heartbeat));

    server.playingListeners = () =>
        [...rooms.values()].reduce((sum, room) => sum + (room.state.paused ? 0 : room.sockets.size), 0);

    return server;
}
