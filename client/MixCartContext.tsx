/**
 * Listen mix cart: the hand-picked running order shared by the album page and
 * the library search pane. Held above the routes so adding from an album and
 * then searching for more keeps one cart; mirrored to localStorage so a reload
 * mid-build does not drop the set.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJsonWithRetry } from '../src/httpRetry';
import { CART_MAX_RUNTIME_MS, TICKS_PER_MS } from '../src/audio/listenCue';
import { unplayable } from './unplayable';

export type MixCartTrack = {
  itemId: string;
  name: string | null;
  artist: string | null;
  albumId?: string | null;
  /** The song this is a version of: a cart holds one version of each (#280). */
  song?: string | null;
  runtimeTicks?: number | null;
  /** Kept by "Fix my mix". */
  pinned?: boolean;
};

/** Matches CART_MAX in src/audio/listenCart.ts. */
export const MIX_CART_MAX = 100;

const STORAGE_KEY = 'listen.mixCart.v1';
/** The cart as it was when it was last recorded, so it can be brought back (#362). */
const RECORDED_KEY = 'listen.mixCart.recorded.v1';

/** The tape whose order is being edited. The tape itself is never changed (#419). */
export type EditingTape = {
  tapeId: string;
  title: string;
  dismissed?: Partial<Record<EditHint, boolean>>;
};

export type EditHint = 'search' | 'finish';

/** The cart came from "Make a mix from this song": its order is kept, seed first. */
export type SongMixNote = {
  id: string;
  seedName: string;
  /** Tracks that were in the cart before, which Undo brings back. */
  replaced: number;
  /** False when the library ran out of related songs before half an hour. */
  reachedTarget: boolean;
};

const SONG_MIX_KEY = 'listen.mixCart.songMix.v1';

function readSongMix(): SongMixNote | null {
  try {
    const row = JSON.parse(window.localStorage.getItem(SONG_MIX_KEY) || 'null');
    return row && typeof row.id === 'string' && typeof row.seedName === 'string' ? row : null;
  } catch {
    return null;
  }
}

const EDITING_KEY = 'listen.mixCart.editing.v1';

function readEditing(): EditingTape | null {
  try {
    const row = JSON.parse(window.localStorage.getItem(EDITING_KEY) || 'null');
    return row && typeof row.tapeId === 'string' && typeof row.title === 'string' ? row : null;
  } catch {
    return null;
  }
}

export type MixCart = {
  tracks: MixCartTrack[];
  count: number;
  totalTicks: number;
  totalMs: number;
  isFull: boolean;
  /** Runtime, not track count, is what makes a bake long and a file big. */
  isOverRuntime: boolean;
  has: (itemId: string) => boolean;
  add: (track: MixCartTrack) => void;
  addMany: (tracks: MixCartTrack[]) => void;
  /** Load a tape's order to edit, in place of the cart or added to it. */
  editTape: (tape: EditingTape, tracks: MixCartTrack[], mode: 'replace' | 'add') => void;
  editing: EditingTape | null;
  stopEditing: () => void;
  dismissHint: (hint: EditHint) => void;
  /** The version of this song already in the cart, if any. */
  versionOf: (song: string | null | undefined) => MixCartTrack | undefined;
  /** Put this version where the other version of its song sits. */
  swapVersion: (track: MixCartTrack) => void;
  remove: (itemId: string) => void;
  move: (from: number, to: number) => void;
  togglePin: (itemId: string) => void;
  /** Put a mix made from one song in the cart, as one undoable step, and ask for Review. */
  replaceWithMix: (tracks: MixCartTrack[], note: Omit<SongMixNote, 'id' | 'replaced'>) => void;
  songMix: SongMixNote | null;
  /** The id of a song mix whose Review has not opened yet. */
  reviewRequest: string | null;
  reviewOpened: () => void;
  /** Take the library's current artist names; not an edit, so not undoable. */
  refreshArtists: (rows: Array<{ itemId: string; artist: string | null }>) => void;
  /** Swap in a whole new running order as one undoable step. */
  replace: (tracks: MixCartTrack[], action: string) => void;
  clear: () => void;
  /** Empty the cart because it was recorded, unless it has been edited since. */
  finishRecording: (ids: string[]) => void;
  /** The cart that was last recorded and emptied. */
  recorded: MixCartTrack[] | null;
  bringBack: () => void;
  /** Single-level undo, so a half-present user can be brave with reorder and remove. */
  undo: () => void;
  canUndo: boolean;
  lastAction: string | null;
};

const MixCartContext = createContext<MixCart | null>(null);

function readStored(storageKey = STORAGE_KEY): MixCartTrack[] {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((row) => row && typeof row.itemId === 'string' && row.itemId)
      .slice(0, MIX_CART_MAX)
      .map((row) => ({
        itemId: row.itemId as string,
        name: typeof row.name === 'string' ? row.name : null,
        artist: typeof row.artist === 'string' ? row.artist : null,
        albumId: typeof row.albumId === 'string' ? row.albumId : null,
        song: typeof row.song === 'string' ? row.song : null,
        runtimeTicks: typeof row.runtimeTicks === 'number' ? row.runtimeTicks : null,
        pinned: row.pinned === true,
      }));
  } catch {
    return [];
  }
}

/** Append without duplicates: a track appears once, and so does a song. */
export function appendCartTracks(
  current: MixCartTrack[],
  incoming: MixCartTrack[],
): MixCartTrack[] {
  const next = current.slice();
  const seen = new Set(next.map((track) => track.itemId));
  const songs = new Set(next.map((track) => track.song).filter(Boolean));
  for (const track of incoming) {
    if (!track?.itemId || seen.has(track.itemId) || next.length >= MIX_CART_MAX) continue;
    if (track.song && songs.has(track.song)) continue;
    seen.add(track.itemId);
    if (track.song) songs.add(track.song);
    next.push(track);
  }
  return next;
}

export function moveCartTrack(tracks: MixCartTrack[], from: number, to: number): MixCartTrack[] {
  if (from === to) return tracks;
  if (from < 0 || from >= tracks.length) return tracks;
  const target = Math.max(0, Math.min(tracks.length - 1, to));
  const next = tracks.slice();
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved);
  return next;
}

/** `?cart=id,id,id` on any Listen page rehydrates a shared or agent-built cart. */
export function cartIdsFromSearch(search: string): string[] {
  const raw = new URLSearchParams(search).get('cart') || '';
  return raw
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, MIX_CART_MAX);
}

export function MixCartProvider({ children }: { children: React.ReactNode }) {
  const [tracks, setTracks] = useState<MixCartTrack[]>(() => readStored());
  const [undoState, setUndoState] = useState<{
    tracks: MixCartTrack[];
    action: string;
    editing: EditingTape | null;
    songMix: SongMixNote | null;
  } | null>(null);
  const [songMix, setSongMixState] = useState<SongMixNote | null>(readSongMix);
  const songMixRef = useRef(songMix);
  const [reviewRequest, setReviewRequest] = useState<string | null>(null);
  const setSongMix = useCallback((next: SongMixNote | null) => {
    songMixRef.current = next;
    setSongMixState(next);
    try {
      if (next) window.localStorage.setItem(SONG_MIX_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(SONG_MIX_KEY);
    } catch {
      // Only the note is lost.
    }
  }, []);
  const [editing, setEditingState] = useState<EditingTape | null>(readEditing);
  const editingRef = useRef(editing);
  const setEditing = useCallback((next: EditingTape | null) => {
    editingRef.current = next;
    setEditingState(next);
    try {
      if (next) window.localStorage.setItem(EDITING_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(EDITING_KEY);
    } catch {
      // Only the reminder of what is being edited is lost.
    }
  }, []);

  const [recorded, setRecorded] = useState<MixCartTrack[] | null>(() => {
    const stored = readStored(RECORDED_KEY);
    return stored.length ? stored : null;
  });

  useEffect(() => {
    try {
      if (recorded) window.localStorage.setItem(RECORDED_KEY, JSON.stringify(recorded));
      else window.localStorage.removeItem(RECORDED_KEY);
    } catch {
      // Only the way back is lost.
    }
  }, [recorded]);

  const finishRecording = useCallback((ids: string[]) => {
    setTracks((current) => {
      const same = current.length === ids.length && current.every((track) => ids.includes(track.itemId));
      if (!same || !current.length) return current;
      setRecorded(current);
      setUndoState(null);
      setEditing(null);
      setSongMix(null);
      return [];
    });
  }, [setEditing, setSongMix]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tracks));
    } catch {
      // A blocked storage quota must not break cart building.
    }
  }, [tracks]);

  /** Every mutation snapshots the order it replaced, so undo is always one tap away. */
  const mutate = useCallback(
    (action: string, next: (current: MixCartTrack[]) => MixCartTrack[]) => {
      const before = editingRef.current;
      const beforeMix = songMixRef.current;
      setTracks((current) => {
        const updated = next(current);
        if (updated !== current) setUndoState({ tracks: current, action, editing: before, songMix: beforeMix });
        if (!updated.length) {
          setEditing(null);
          setSongMix(null);
        }
        return updated;
      });
    },
    [setEditing, setSongMix],
  );

  const replaceWithMix = useCallback(
    (incoming: MixCartTrack[], note: Omit<SongMixNote, 'id' | 'replaced'>) => {
      const id = `${Date.now()}`;
      mutate('Made a mix from a song', (current) => {
        setSongMix({ ...note, id, replaced: current.length });
        return appendCartTracks([], incoming);
      });
      setEditing(null);
      setReviewRequest(id);
    },
    [mutate, setEditing, setSongMix],
  );

  /** Why the last track asked for was not added. */
  const [refused, setRefused] = useState('');
  /** The tracks that can be read; the rest are named and never go in. */
  const readable = useCallback(async (incoming: MixCartTrack[]) => {
    const why = await Promise.all(incoming.map((track) => unplayable(track.itemId)));
    const out = incoming.flatMap((track, i) => (why[i] ? [`“${track.name || 'Untitled'}”. ${why[i]}`] : []));
    setRefused(out.length ? `Not added: ${out.join(' ')}` : '');
    return incoming.filter((_, i) => !why[i]);
  }, []);

  const addNow = useCallback(
    (incoming: MixCartTrack[]) => {
      if (!incoming.length) return;
      mutate(incoming.length === 1 ? 'Added a track' : `Added ${incoming.length} tracks`, (current) =>
        appendCartTracks(current, incoming),
      );
    },
    [mutate],
  );

  /** Shown at once, and taken straight back out if its file cannot be read. */
  const addMany = useCallback(
    (incoming: MixCartTrack[]) => {
      addNow(incoming);
      void readable(incoming).then((ok) => {
        const out = new Set(incoming.filter((track) => !ok.includes(track)).map((track) => track.itemId));
        // Not a step to undo: it was never really in.
        if (out.size) setTracks((current) => current.filter((track) => !out.has(track.itemId)));
      });
    },
    [readable, addNow],
  );

  const editTape = useCallback(
    (tape: EditingTape, incoming: MixCartTrack[], mode: 'replace' | 'add') => {
      mutate('Loaded a tape', (current) =>
        appendCartTracks(mode === 'add' ? current : [], incoming),
      );
      setEditing(tape);
      setSongMix(null);
      // A tape remembers names, not lengths: fetch the rest so the run time is right.
      const ids = incoming.map((track) => track.itemId).join(',');
      fetchJsonWithRetry<{ tracks?: MixCartTrack[] }>(`/listen/cart/tracks?ids=${encodeURIComponent(ids)}`)
        .then((data) => {
          if (!Array.isArray(data.tracks)) return;
          const found = new Map(data.tracks.map((track) => [track.itemId, track]));
          setTracks((current) =>
            current.map((track) => {
              const full = found.get(track.itemId);
              return full
                ? { ...track, runtimeTicks: full.runtimeTicks, albumId: full.albumId }
                : track;
            }),
          );
        })
        .catch(() => {
          // The tracks are loaded; only their lengths are unknown.
        });
    },
    [mutate, setEditing, setSongMix],
  );

  // Carts saved before #279 hold the album artist for compilation tracks.
  useEffect(() => {
    const stale = readStored().filter((track) => /^various( artists)?$/i.test(track.artist || ''));
    if (!stale.length) return;
    let cancelled = false;
    fetchJsonWithRetry<{ tracks?: MixCartTrack[] }>(
      `/listen/cart/tracks?ids=${encodeURIComponent(stale.map((track) => track.itemId).join(','))}`,
    )
      .then((data) => {
        if (cancelled || !Array.isArray(data.tracks)) return;
        const artists = new Map(data.tracks.map((track) => [track.itemId, track.artist]));
        setTracks((current) =>
          current.map((track) =>
            artists.has(track.itemId) ? { ...track, artist: artists.get(track.itemId)! } : track,
          ),
        );
      })
      .catch(() => {
        // Offline or signed out: try again on the next load.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const ids = cartIdsFromSearch(window.location.search);
    if (!ids.length) return;
    let cancelled = false;
    // Retries 503 while Jellyfin auth warms up, same as the catalog GETs.
    fetchJsonWithRetry<{ tracks?: MixCartTrack[] }>(
      `/listen/cart/tracks?ids=${encodeURIComponent(ids.join(','))}`,
    )
      .then((data) => {
        if (cancelled || !Array.isArray(data.tracks)) return;
        addMany(data.tracks);
        const url = new URL(window.location.href);
        url.searchParams.delete('cart');
        window.history.replaceState(null, '', url.toString());
      })
      .catch(() => {
        // A dead share link just leaves the current cart alone.
      });
    return () => {
      cancelled = true;
    };
  }, [addMany]);

  // Tracks added from places that do not know their song (album pages) learn it
  // here, and a second version of a song is then dropped.
  const unknown = tracks
    .filter((track) => track.song === undefined)
    .map((track) => track.itemId)
    .join(',');
  useEffect(() => {
    if (!unknown) return;
    let cancelled = false;
    fetch(`/music/songs?ids=${encodeURIComponent(unknown)}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { songs?: Record<string, string> } | null) => {
        if (cancelled || !data?.songs) return;
        const asked = new Set(unknown.split(','));
        setTracks((current) =>
          appendCartTracks(
            [],
            current.map((track) =>
              asked.has(track.itemId) ? { ...track, song: data.songs![track.itemId] ?? null } : track,
            ),
          ),
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [unknown]);

  const refreshArtists = useCallback((rows: Array<{ itemId: string; artist: string | null }>) => {
    const artists = new Map(rows.map((row) => [row.itemId, row.artist]));
    setTracks((current) => {
      let changed = false;
      const next = current.map((track) => {
        const artist = artists.get(track.itemId);
        if (!artist || artist === track.artist) return track;
        changed = true;
        return { ...track, artist };
      });
      return changed ? next : current;
    });
  }, []);

  const value = useMemo<MixCart>(() => {
    const totalTicks = tracks.reduce(
      (sum, track) => sum + (typeof track.runtimeTicks === 'number' ? track.runtimeTicks : 0),
      0,
    );
    const totalMs = Math.round(totalTicks / TICKS_PER_MS);
    return {
      tracks,
      count: tracks.length,
      totalTicks,
      totalMs,
      isFull: tracks.length >= MIX_CART_MAX,
      isOverRuntime: totalMs > CART_MAX_RUNTIME_MS,
      has: (itemId: string) => tracks.some((track) => track.itemId === itemId),
      add: (track: MixCartTrack) => addMany([track]),
      addMany,
      editTape,
      editing: tracks.length ? editing : null,
      stopEditing: () => setEditing(null),
      dismissHint: (hint: EditHint) => {
        const current = editingRef.current;
        if (current) setEditing({ ...current, dismissed: { ...current.dismissed, [hint]: true } });
      },
      versionOf: (song) => (song ? tracks.find((track) => track.song === song) : undefined),
      swapVersion: (next: MixCartTrack) =>
        void readable([next]).then(([ok]) => {
          if (!ok) return;
          mutate('Swapped a version', (current) =>
            current.map((track) =>
              ok.song && track.song === ok.song ? { ...ok, pinned: track.pinned } : track,
            ),
          );
        }),
      remove: (itemId: string) =>
        mutate('Removed a track', (current) =>
          current.filter((track) => track.itemId !== itemId),
        ),
      move: (from: number, to: number) =>
        mutate('Moved a track', (current) => moveCartTrack(current, from, to)),
      togglePin: (itemId: string) =>
        mutate('Changed a pin', (current) =>
          current.map((track) =>
            track.itemId === itemId ? { ...track, pinned: !track.pinned } : track,
          ),
        ),
      replaceWithMix,
      songMix: tracks.length ? songMix : null,
      reviewRequest,
      reviewOpened: () => setReviewRequest(null),
      refreshArtists,
      replace: (next: MixCartTrack[], action: string) => mutate(action, () => next),
      clear: () => mutate('Cleared your mix', () => []),
      finishRecording,
      recorded,
      bringBack: () => {
        if (!recorded) return;
        addMany(recorded);
        setRecorded(null);
      },
      undo: () => {
        if (!undoState) return;
        setTracks(undoState.tracks);
        setEditing(undoState.editing);
        setSongMix(undoState.songMix);
        setReviewRequest(null);
        setUndoState(null);
      },
      canUndo: undoState != null,
      lastAction: undoState?.action ?? null,
    };
  }, [tracks, addMany, mutate, refreshArtists, undoState, finishRecording, recorded, editTape, editing, setEditing, replaceWithMix, songMix, reviewRequest, setSongMix, readable]);

  return (
    <MixCartContext.Provider value={value}>
      {children}
      {refused && (
        <div
          role="alert"
          className="fixed inset-x-0 top-20 z-[60] mx-auto flex w-fit max-w-[90vw] items-center gap-3 rounded-lg border border-red-700 bg-gray-900 px-4 py-2 text-sm shadow-lg"
        >
          <span>{refused}</span>
          <button type="button" aria-label="Dismiss" title="Dismiss" className="h-9 w-9 shrink-0" onClick={() => setRefused('')}>
            ✕
          </button>
        </div>
      )}
    </MixCartContext.Provider>
  );
}

export function useMixCart(): MixCart {
  const cart = useContext(MixCartContext);
  if (!cart) throw new Error('useMixCart requires MixCartProvider');
  return cart;
}
