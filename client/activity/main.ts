/** Play one tape in step with everyone else in the Activity (#399), and build a mix together (#422). */
import "./style.css";
import { signIn } from "./discord";
import { mixView, type MixView } from "./mix";
import { visuals } from "./visuals";
import { projectPositionSec, type WatchPlayState } from "../../src/watchTogether/playState";

type Track = { name: string | null; artist: string | null; startMs: number; by?: string };
type Tape = { id: string; title: string; tracks: Track[]; totalMs: number | null };

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = el("status");
const video = el<HTMLVideoElement>("tape");
const joinButton = el<HTMLButtonElement>("join");
const controls = el("controls");
const toggle = el<HTMLButtonElement>("toggle");
const seek = el<HTMLInputElement>("seek");
const clock = el("clock");
const list = el<HTMLOListElement>("tracks");

/** Beyond this, jump; inside it, ease the speed until the gap closes. */
const JUMP_SEC = 1;
const EASE_SEC = 0.1;

let session = "";
let socket: WebSocket | null = null;
let state: WatchPlayState | null = null;
let tape: Tape | null = null;
let serverOffsetMs = 0;
let dragging = false;
let joined = false;

const tabs = el("tabs");
const tapeTab = el<HTMLButtonElement>("tab-tape");
const mixTab = el<HTMLButtonElement>("tab-mix");
const tapeViewEl = el("tape-view");
const mixViewEl = el("mix-view");
const sourceButton = el<HTMLButtonElement>("source");
let source: MixView["source"] = "named";

const time = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const mm = String(Math.floor(s / 60) % 60).padStart(h ? 2 : 1, "0");
    return `${h ? `${h}:` : ""}${mm}:${String(s % 60).padStart(2, "0")}`;
};

const target = () => (state ? projectPositionSec(state, Date.now() + serverOffsetMs) : 0);
const command = (message: object) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};

const mix = mixView({
    send: (message) => command(message),
    session: () => session,
    onClip: (playing) => (video.muted = playing),
});

const pictures = visuals({
    media: video,
    canvas: el<HTMLCanvasElement>("visuals"),
    button: el<HTMLButtonElement>("visuals-toggle"),
    playing: () => {
        if (!tape || !joined) return null;
        const at = video.currentTime * 1000 + 500;
        const track = tape.tracks.filter((t) => t.startMs <= at).length;
        return `${tape.id}:${track}`;
    },
});

function showTab(which: "tape" | "mix") {
    tapeViewEl.hidden = which !== "tape";
    mixViewEl.hidden = which !== "mix";
    tapeTab.setAttribute("aria-pressed", String(which === "tape"));
    mixTab.setAttribute("aria-pressed", String(which === "mix"));
}
tapeTab.onclick = () => showTab("tape");
mixTab.onclick = () => showTab("mix");
sourceButton.onclick = () => command({ type: "listen", source: source === "mix" ? "named" : "mix" });

function showMix(next: MixView) {
    tabs.hidden = false;
    // The room has just been handed a new tape: show it.
    if (next.source === "mix" && source !== "mix") showTab("tape");
    source = next.source;
    sourceButton.hidden = !next.recorded;
    sourceButton.textContent = source === "mix" ? "Play the shared tape instead" : "Play the tape from your mix";
    mix.show(next);
}

function follow() {
    if (!state || !tape || !joined) return;
    // A jump still loading must not be restarted by the next tick.
    if (video.seeking) return draw();
    const wanted = target();
    const ended = Number.isFinite(video.duration) && wanted >= video.duration;
    if (state.paused || ended) {
        if (!video.paused) video.pause();
        if (Math.abs(video.currentTime - wanted) > EASE_SEC) video.currentTime = wanted;
    } else {
        const drift = video.currentTime - wanted;
        if (Math.abs(drift) > JUMP_SEC) video.currentTime = wanted;
        video.playbackRate = Math.abs(drift) > EASE_SEC ? (drift > 0 ? 0.97 : 1.03) : 1;
        if (video.paused) video.play().catch(() => (joinButton.hidden = false));
    }
    draw();
}

function draw() {
    if (!state || !tape) return;
    const at = target();
    toggle.textContent = state.paused ? "Play" : "Pause";
    if (!dragging) seek.value = String(Math.floor(at));
    clock.textContent = time(Number(seek.value));
    let current = -1;
    tape.tracks.forEach((track, i) => {
        if (track.startMs / 1000 <= at + 0.5) current = i;
    });
    list.querySelectorAll("button").forEach((button, i) => {
        button.setAttribute("aria-current", String(i === current));
    });
}

function showTape(next: Tape | null) {
    if (next?.id === tape?.id && next) return;
    tape = next;
    list.replaceChildren();
    if (!tape) {
        video.removeAttribute("src");
        video.hidden = joinButton.hidden = controls.hidden = true;
        joined = false;
        pictures.refresh();
        return;
    }
    video.src = `/media/${session}/${tape.id}`;
    video.hidden = false;
    joinButton.hidden = joined;
    controls.hidden = !joined;
    seek.max = String(Math.floor((tape.totalMs ?? 0) / 1000));
    for (const track of tape.tracks) {
        const button = document.createElement("button");
        button.type = "button";
        const who = track.artist ? `${track.artist} - ` : "";
        const added = track.by ? `  (added by ${track.by})` : "";
        button.textContent = `${time(track.startMs / 1000)}  ${who}${track.name ?? "Untitled"}${added}`;
        button.onclick = () => command({ type: "seek", positionSec: track.startMs / 1000 });
        const item = document.createElement("li");
        item.append(button);
        list.append(item);
    }
    pictures.refresh();
}

function connect() {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    socket = new WebSocket(`${scheme}://${location.host}/ws/${session}`);
    socket.onopen = () => command({ type: "ping", t0: Date.now() });
    socket.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.type === "pong") {
            const half = (Date.now() - message.t0) / 2;
            serverOffsetMs = message.serverNowMs + half - Date.now();
        } else if (message.type === "room") {
            state = message.state;
            showTape(message.tape);
            if (message.mix) showMix(message.mix);
            const count = message.listeners === 1 ? "1 listener" : `${message.listeners} listeners`;
            status.textContent = tape
                ? `${tape.title} · ${count}`
                : message.mix
                  ? `No tape yet. Build one under Your mix · ${count}`
                  : "No tape is up right now. Ask your host to record one.";
        } else if (message.type === "notice") {
            mix.notice(message.text);
        }
        follow();
    };
    socket.onclose = (event) => {
        status.textContent = "Connection lost. Reconnecting…";
        // 4001: the session lapsed, so sign in again; anything else, just rejoin.
        setTimeout(event.code === 4001 ? start : connect, 2000);
    };
}

async function start() {
    try {
        session = await signIn();
        tape = null;
        connect();
    } catch (error) {
        status.textContent = error instanceof Error ? error.message : "Could not sign in.";
        if (error instanceof Error && error.name === "Busy") setTimeout(start, 10_000);
    }
}

// Browsers only start sound from a tap, so each listener joins with one.
joinButton.onclick = async () => {
    joinButton.hidden = true;
    controls.hidden = false;
    await video.play().catch(() => undefined);
    joined = true;
    follow();
    void pictures.begin();
};
toggle.onclick = () => {
    void pictures.begin();
    command({ type: state?.paused ? "play" : "pause" });
};
seek.oninput = () => {
    dragging = true;
    clock.textContent = time(Number(seek.value));
};
seek.onchange = () => {
    dragging = false;
    command({ type: "seek", positionSec: Number(seek.value) });
};
video.onloadedmetadata = () => {
    if (Number.isFinite(video.duration)) seek.max = String(Math.floor(video.duration));
    follow();
};
// A dropped connection or audio device leaves the player dead until reloaded.
video.onerror = () => {
    if (tape) setTimeout(() => video.load(), 3000);
};
setInterval(follow, 1000);
// Keeps an idle connection open through the proxies, and the clock estimate fresh.
setInterval(() => {
    if (socket?.readyState === WebSocket.OPEN) command({ type: "ping", t0: Date.now() });
}, 25_000);
void start();
