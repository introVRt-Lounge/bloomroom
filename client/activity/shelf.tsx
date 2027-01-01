/** The shelf the Activity opens on (#438): every tape anyone here may play. */
import React from "react";
import { createRoot } from "react-dom/client";
import CassetteTape from "../components/CassetteTape";
import type { TapeContributor } from "../../src/audio/tapeContributors";
import "../cassette.css";

export type ShelfTape = {
    id: string;
    title: string;
    name?: string | null;
    label?: string;
    crossfaded?: boolean;
    contributors?: TapeContributor[];
    tracks: unknown[];
    recordedAt?: string;
    expiresAt?: string | null;
};

export type ShelfView = {
    /** Null until the list has been read. */
    tapes: ShelfTape[] | null;
    picked: { id: string; title: string; playing: boolean } | null;
    canChange: boolean;
    host: string | null;
    /** Tracks in the tape being built; null when building is not on offer. */
    building: number | null;
    notice: string;
};

type Actions = { play: (id: string) => void; make: () => void; open: () => void };

function date(iso?: string): string {
    const at = new Date(iso ?? "");
    if (Number.isNaN(at.getTime())) return "";
    const year = at.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
    return at.toLocaleDateString([], { day: "numeric", month: "short", year });
}

function timeLeft(expiresAt?: string | null): string {
    const ms = new Date(expiresAt ?? "").getTime() - Date.now();
    if (!Number.isFinite(ms)) return "On the shelf";
    const hours = Math.round(ms / 3_600_000);
    if (hours < 1) return "Less than an hour left";
    if (hours < 48) return `${hours} ${hours === 1 ? "hour" : "hours"} left`;
    return `${Math.round(hours / 24)} days left`;
}

function Shelf({ view, actions }: { view: ShelfView; actions: Actions }) {
    const { tapes, picked, canChange, host, building } = view;
    return (
        <>
            {view.notice && (
                <p className="warn" role="alert">
                    {view.notice}
                </p>
            )}
            {picked && (
                <div className="now">
                    <span>
                        <small>{picked.playing ? "Playing" : "Paused"}</small>
                        <b>{picked.title}</b>
                    </span>
                    <button type="button" onClick={actions.open}>
                        Open player
                    </button>
                </div>
            )}
            {building !== null && (
                <button type="button" className="make" onClick={actions.make}>
                    {building ? `Keep making the new tape · ${building} ${building === 1 ? "track" : "tracks"}` : "＋ Make a new tape"}
                </button>
            )}
            <h2>Tapes</h2>
            {tapes && !tapes.length && (
                <p className="muted">
                    No tapes here yet. {building === null ? "" : "Make one, or "}
                    {building === null ? "Press" : "press"} Show in Discord on a tape in the Bloomroom web app.
                </p>
            )}
            <ul className="shelf">
                {tapes?.map((tape) => (
                    <li key={tape.id}>
                        <CassetteTape
                            id={tape.id}
                            name={tape.name ?? null}
                            contributors={tape.contributors}
                            label={tape.label ?? tape.title}
                            trackCount={tape.tracks.length}
                            date={date(tape.recordedAt)}
                            life={timeLeft(tape.expiresAt)}
                            state="live"
                            visuals={false}
                            crossfaded={Boolean(tape.crossfaded)}
                        />
                        <div className="acts">
                            {picked?.playing && picked.id === tape.id ? (
                                <span className="muted">Playing now</span>
                            ) : canChange ? (
                                <button type="button" onClick={() => actions.play(tape.id)}>
                                    Play for the room
                                </button>
                            ) : (
                                <span className="muted">{host ?? "The host"} can change the tape while one is playing</span>
                            )}
                        </div>
                    </li>
                ))}
            </ul>
        </>
    );
}

export function mountShelf(element: HTMLElement, actions: Actions) {
    const root = createRoot(element);
    return (view: ShelfView) => root.render(<Shelf view={view} actions={actions} />);
}
