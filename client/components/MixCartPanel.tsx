/**
 * Mix cart: a summary bar that never holds rows, opening a full-screen editor.
 *
 * A bake is a print job, not a playlist - the order is free to rearrange until
 * one moment, then frozen, public, and expiring. So the editor leads with a
 * proof from the bake's own planner: the set to scale, what happens at every
 * join, what gets left off, the art, and whether it has already been recorded.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  Checkbox,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  Progress,
} from '@heroui/react';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUturnLeftIcon,
  Bars3Icon,
  ChevronDoubleDownIcon,
  ChevronDoubleUpIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import {
  cueSheet,
  endsAt,
  formatOffsetMs,
  formatSpanMs,
  hasUnknownRuntime,
  CART_MAX_RUNTIME_MS,
} from '../../src/audio/listenCue';
import { moveCartTrack, useMixCart, type MixCartTrack } from '../MixCartContext';
import AlbumMintModal from './AlbumMintModal';
import MixBuddyModal from './MixBuddyModal';
import EditHintNote from './EditHintNote';
import MixHint from './MixHint';
import { unlockChime } from '../mixBuddyChime';
import { apiFetch, failureReason } from '../../src/httpRetry';
import JoinAudition, { type TryAnotherResult } from './setReview/JoinAudition';
import JoinCard from './setReview/JoinCard';
import SetTimeline from './setReview/SetTimeline';
import SetArc from './setReview/SetArc';
import VolumeControl from './VolumeControl';
import { useLibraries } from '../LibrariesContext';
import { isListenLibrary } from '../../src/jellyfin/libraryModes';
import { linerNotes, setStory } from '../../src/audio/setStory';
import TrackCover from './setReview/TrackCover';
import { moveEffect, orderStory, tallyWords, type MoveEffect } from '../../src/audio/moveEffect';
import type { PreviewJoin, SetPreview } from '../../src/audio/setPreview';
import { mixOptions, useSetPreview, type MixStyle } from './setReview/useSetPreview';
import { useSiteConfig } from '../SiteConfigContext';

type ReuseState = {
  reused: boolean;
  proxyId?: string;
  recordedAt?: string;
  expiresAt?: string;
};

function clockTime(date: Date): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function dayAndTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toLocaleDateString([], { weekday: 'long' })} ${clockTime(date)}`;
}

const STYLES: Array<{ id: MixStyle; label: string; blurb: string }> = [
  { id: 'continuous', label: 'DJ mix', blurb: 'Cuts intros and outros and switches on a phrase, beats matched.' },
  { id: 'beatmatch', label: 'Matched fades', blurb: 'Whole tracks, tempos matched, faded into each other.' },
  { id: 'crossfade', label: 'Crossfade', blurb: 'Whole tracks, faded into each other.' },
  { id: 'cut', label: 'Straight cuts', blurb: 'Whole tracks, one after another.' },
];

const STYLE_KEY = 'listen.mixStyle.v1';

export function storedStyle(): MixStyle {
  try {
    const found = window.localStorage.getItem(STYLE_KEY);
    return STYLES.find((s) => s.id === found)?.id ?? 'continuous';
  } catch {
    return 'continuous';
  }
}

function MixCartPanel() {
  const cart = useMixCart();
  const [editorOpen, setEditorOpen] = useState(false);
  const [bakeOpen, setBakeOpen] = useState(false);
  /** The set being recorded, held still so the cart can change or empty underneath it. */
  const [taping, setTaping] = useState<{
    cartIds: string[];
    trackIds: string[];
    options: ReturnType<typeof mixOptions>;
    story?: string[];
    tracks: Array<{ itemId: string; name: string | null; artist: string | null }>;
  } | null>(null);
  const { libraryId } = useParams();
  const navigate = useNavigate();
  const { libraries } = useLibraries();
  const tapesId = libraryId ?? libraries.find((lib) => isListenLibrary(lib.type))?.itemId;
  const [buddyOpen, setBuddyOpen] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  /** Touch path: tap a handle to pick up, tap a gap to drop. No sustained contact. */
  const [heldIndex, setHeldIndex] = useState<number | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [notesCopied, setNotesCopied] = useState(false);
  const [reuse, setReuse] = useState<ReuseState | null>(null);
  const [extendNote, setExtendNote] = useState('');
  const { djAnalyzerEnabled } = useSiteConfig();
  const [chosenStyle, setStyle] = useState<MixStyle>(storedStyle);
  // Without an analyser there are no beat grids, so the matched styles cannot record.
  const needsAnalyzer = (id: MixStyle) => id === 'continuous' || id === 'beatmatch';
  const style: MixStyle = !djAnalyzerEnabled && needsAnalyzer(chosenStyle) ? 'crossfade' : chosenStyle;
  const [reorder, setReorder] = useState(true);
  const [listening, setListening] = useState('');
  const [keyShift, setKeyShift] = useState(false);
  /** Joins to key shift on their own, each "fromId>toId". */
  const [shiftPairs, setShiftPairs] = useState<string[]>([]);
  /** Orders as they were on screen before each change, newest last (#360). */
  const [history, setHistory] = useState<Array<{ tracks: MixCartTrack[]; reorder: boolean; added?: string }>>([]);
  /** Bridge songs already offered, so "Try another song" brings a new one. */
  const offered = useRef(new Set<string>());
  /** A move held back until the listener has seen what it does to the joins. */
  const [proposal, setProposal] = useState<
    { next: MixCartTrack[]; name: string; effect?: MoveEffect; failed?: boolean; position?: number; bridge?: { id: string; join: PreviewJoin } } | null
  >(null);
  const [moveNote, setMoveNote] = useState('');
  /** The newest move asked for; an older answer is ignored. */
  const moveAsked = useRef(0);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  /** Tracks already offered by "try another", so each press brings a new one. */
  const tried = useRef(new Set<string>());
  /** The last swap made from a join, so it can be named and taken back. */
  const [swapped, setSwapped] = useState<{ out: MixCartTrack; inId: string; reorder: boolean } | null>(null);

  // A mix made from a song opens on that song: keep the order, and show Review.
  const songMixId = cart.songMix?.id;
  useEffect(() => {
    if (songMixId) setReorder(false);
  }, [songMixId]);
  const { reviewRequest, reviewOpened } = cart;
  useEffect(() => {
    if (!reviewRequest) return;
    setHistory([]);
    setEditorOpen(true);
    reviewOpened();
  }, [reviewRequest, reviewOpened]);

  // Editing a tape keeps its running order unless the listener asks for another.
  const editingId = cart.editing?.tapeId;
  useEffect(() => {
    if (editingId) setReorder(false);
  }, [editingId]);

  const ids = cart.tracks.map((track) => track.itemId);
  const idKey = ids.join(',');
  const { preview, loading, error, refresh } = useSetPreview(ids, style, reorder, keyShift, editorOpen, shiftPairs);

  /** The plan only speaks for the cart it was made from. */
  const plan = !loading && preview ? preview : null;
  const planned = new Map((plan?.tracks ?? []).map((track) => [track.itemId, track]));
  const inCart = new Map(cart.tracks.map((track) => [track.itemId, track]));
  const shown: MixCartTrack[] = plan
    ? plan.tracks.flatMap((track) => inCart.get(track.itemId) ?? [])
    : cart.tracks;
  const leftOff = plan
    ? cart.tracks
        .filter((track) => !planned.has(track.itemId))
        .map((track) => ({
          track,
          reason:
            plan.dropped.find((d) => d.itemId === track.itemId)?.reason ?? 'it is no longer in the library',
        }))
    : [];

  // Once the order has been shown it is recorded as shown, not re-chosen.
  const options = { ...mixOptions(style, reorder, keyShift, shiftPairs), ...(plan ? { reorder: false } : {}) };
  const bakeIds = shown.map((track) => track.itemId);
  const bakeKey = bakeIds.join(',');
  const joinQuery = options.joins.length ? `&joins=${encodeURIComponent(JSON.stringify(options.joins))}` : '';
  const optionQuery = `crossfade=${options.crossfade}&beatmatch=${options.beatmatch}&continuous=${options.continuous}&reorder=${options.reorder}&keyShift=${options.keyShift}${joinQuery}`;

  // Answer "already recorded?" before the record button, not after it.
  useEffect(() => {
    setReuse(null);
    setExtendNote('');
    if (!editorOpen || !bakeKey) return;
    let cancelled = false;
    fetch(`/listen/cart/reuse?ids=${encodeURIComponent(bakeKey)}&${optionQuery}`)
      .then((response) => (response.ok ? response.json() : { reused: false }))
      .then((data: ReuseState) => {
        if (!cancelled) setReuse(data);
      })
      .catch(() => {
        if (!cancelled) setReuse(null);
      });
    return () => {
      cancelled = true;
    };
  }, [editorOpen, bakeKey, optionQuery]);

  // The library knows the artist better than a row saved weeks ago.
  useEffect(() => {
    if (preview) cart.refreshArtists(preview.tracks);
  }, [preview, cart.refreshArtists]);

  useEffect(() => setNotesCopied(false), [preview]);

  // A held move belongs to the cart and options it was checked against.
  useEffect(() => {
    moveAsked.current += 1;
    setProposal(null);
  }, [idKey, style, reorder, keyShift, shiftPairs, editorOpen]);

  if (cart.count === 0 && !cart.recorded && !taping) return null;

  const mixNote = cart.songMix && (
    <p role="status" className="text-sm font-normal text-sky-300">
      {`Mix made from “${cart.songMix.seedName}”.`}
      {!cart.songMix.reachedTarget && ' The library ran out of related songs before 30 minutes.'}
      {cart.songMix.replaced > 0 &&
        cart.lastAction === 'Made a mix from a song' &&
        ` It took the place of the ${cart.songMix.replaced === 1 ? 'track' : `${cart.songMix.replaced} tracks`} you had: press Undo to get ${cart.songMix.replaced === 1 ? 'it' : 'them'} back.`}
    </p>
  );

  const rows = cueSheet(shown);
  const totalMs = plan ? plan.totalMs : cart.totalMs;
  const totalLabel = formatSpanMs(totalMs);
  const endLabel = clockTime(endsAt(totalMs));
  const approximate = !plan && hasUnknownRuntime(cart.tracks);
  const overRuntime = totalMs > CART_MAX_RUNTIME_MS;
  const count = plan ? shown.length : cart.count;
  const summary = `${count} ${count === 1 ? 'track' : 'tracks'} · ${totalLabel}`;

  const showPastMixes = () => {
    const shelf = document.getElementById('recent-tapes');
    if (shelf) shelf.scrollIntoView({ behavior: 'smooth' });
    // An album page names no library, so its past mixes are in the first one.
    else navigate(tapesId ? `/listen/${tapesId}/tapes` : '/listen');
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 3000);
    } catch {
      window.prompt('Copy this link', text);
    }
  };
  const copyCartLink = () => copyText(`${window.location.origin}/listen?cart=${encodeURIComponent(idKey)}`);
  const useExistingLink = () => {
    if (reuse?.proxyId) void copyText(`${window.location.origin}/v/${reuse.proxyId}`);
  };

  const extendExisting = async () => {
    if (!reuse?.proxyId) return;
    setExtendNote('');
    try {
      const response = await apiFetch(`/streams/${reuse.proxyId}/extend`, { method: 'POST' }, { repeatable: true });
      const { expiresAt } = (await response.json()) as { expiresAt: string };
      setReuse({ ...reuse, expiresAt });
      setExtendNote('Extended.');
    } catch (err) {
      setExtendNote(`Not extended. ${failureReason(err)}`);
    }
  };

  const chooseStyle = (next: MixStyle) => {
    setStyle(next);
    try {
      window.localStorage.setItem(STYLE_KEY, next);
    } catch {
      // Blocked storage only forgets the choice.
    }
  };

  const remember = (added?: string) =>
    setHistory((past) => [
      ...past.slice(-19),
      { tracks: [...shown, ...leftOff.map((row) => row.track)], reorder, added },
    ]);

  /** Moving a track by hand means this order, so the mix stops choosing one. */
  const applyOrder = (next: MixCartTrack[], note: string, added?: string) => {
    remember(added);
    cart.replace([...next, ...leftOff.map((row) => row.track)], 'Moved a track');
    setReorder(false);
    setProposal(null);
    setMoveNote(note);
  };

  /** Ask the planner first, and only stop to ask the listener when a join would get worse. */
  const moveShown = async (from: number, to: number) => {
    const next = moveCartTrack(shown, from, to);
    if (next === shown) return;
    const name = shown[from].name || 'the track';
    if (!plan) return applyOrder(next, '');
    const asked = ++moveAsked.current;
    setMoveNote('');
    setProposal({ next, name });
    try {
      const response = await apiFetch(
        '/listen/cart/plan',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trackIds: next.map((t) => t.itemId), ...mixOptions(style, false, keyShift, shiftPairs) }),
        },
        { repeatable: true },
      );
      const effect = moveEffect(plan, (await response.json()) as SetPreview);
      if (asked !== moveAsked.current) return;
      if (effect.worse) setProposal({ next, name, effect });
      else applyOrder(next, `Moved ${name}. Joins now: ${tallyWords(effect.after)}.`);
    } catch {
      if (asked === moveAsked.current) setProposal({ next, name, failed: true });
    }
  };

  /** Ask where else either track of a weak join could go; nothing moves until confirmed. */
  const findSpot = async (join: number) => {
    const asked = ++moveAsked.current;
    setProposal(null);
    setMoveNote('Looking for a better spot…');
    try {
      const response = await apiFetch(
        '/listen/cart/better-spot',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ trackIds: bakeIds, ...options, join }),
        },
        { repeatable: true },
      );
      const { spot } = (await response.json()) as {
        spot: { itemId: string; order: string[]; preview: SetPreview } | null;
      };
      if (asked !== moveAsked.current || !plan) return;
      if (!spot) {
        setMoveNote('No other position for either track blends better without dropping something.');
        return;
      }
      setMoveNote('');
      setProposal({
        next: spot.order.flatMap((id) => inCart.get(id) ?? []),
        name: nameOf(spot.itemId),
        effect: moveEffect(plan, spot.preview),
        position: spot.order.indexOf(spot.itemId) + 1,
      });
    } catch (err) {
      if (asked === moveAsked.current) setMoveNote(`Could not look for a better spot. ${failureReason(err)}`);
    }
  };

  /** Offer a library song to sit between the two tracks of a weak join. */
  const findBridge = async (join: PreviewJoin) => {
    const asked = ++moveAsked.current;
    setProposal(null);
    setMoveNote('Looking for a bridge song…');
    const post = async (path: string, body: object) =>
      (
        await apiFetch(
          path,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
          { repeatable: true },
        )
      ).json();
    try {
      const { bridge } = (await post('/listen/cart/mixbuddy', {
        trackIds: bakeIds,
        pinnedIds: [],
        seenIds: [...offered.current],
        bridgeAfter: join.fromId,
      })) as { bridge: MixCartTrack | null };
      if (asked !== moveAsked.current || !plan) return;
      if (!bridge) {
        setMoveNote(
          offered.current.size
            ? 'No more songs in the library fit between these two.'
            : 'No song in the library mixes with both of these.',
        );
        offered.current.clear();
        return;
      }
      offered.current.add(bridge.itemId);
      const next = shown.slice();
      next.splice(next.findIndex((t) => t.itemId === join.fromId) + 1, 0, bridge);
      const after = (await post('/listen/cart/plan', {
        trackIds: next.map((t) => t.itemId),
        ...mixOptions(style, false, keyShift, shiftPairs),
      })) as SetPreview;
      if (asked !== moveAsked.current) return;
      setMoveNote('');
      setProposal({
        next,
        name: [bridge.artist, bridge.name || 'Untitled'].filter(Boolean).join(' - '),
        effect: moveEffect(plan, after),
        bridge: { id: bridge.itemId, join },
      });
    } catch (err) {
      if (asked === moveAsked.current) setMoveNote(`Could not look for a bridge song. ${failureReason(err)}`);
    }
  };

  const bestOrder = () => {
    remember();
    setReorder(true);
    setSwapped(null);
    setMoveNote('Back to the order the mix chooses. No track was swapped or removed.');
  };

  const undoOrder = () => {
    const last = history[history.length - 1];
    if (!last) return;
    // Only the order is restored: tracks removed or swapped since stay as they are.
    const now = new Map(cart.tracks.map((track) => [track.itemId, track]));
    const back = last.tracks.flatMap((track) => now.get(track.itemId) ?? []);
    const added = cart.tracks.filter(
      (track) => track.itemId !== last.added && !last.tracks.some((t) => t.itemId === track.itemId),
    );
    cart.replace([...back, ...added], 'Undid a move');
    setReorder(last.reorder);
    setHistory(history.slice(0, -1));
    setMoveNote(last.added ? 'Bridge song removed.' : 'Move undone.');
  };

  // After a move, "undo" means the order that was on screen, not the order tracks were added in.
  const undo =
    history.length && ['Moved a track', 'Undid a move'].includes(cart.lastAction ?? '') ? undoOrder : cart.undo;

  const nameOf = (itemId: string) =>
    (inCart.get(itemId) ?? proposal?.next.find((t) => t.itemId === itemId))?.name || 'Untitled';

  const dropOn = (index: number) => {
    const from = dragIndex ?? heldIndex;
    if (from == null) return;
    void moveShown(from, index);
    setDragIndex(null);
    setHeldIndex(null);
  };

  const listen = async () => {
    setListening('Listening…');
    try {
      const response = await fetch('/listen/cart/mixbuddy/listen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackIds: ids }),
      });
      const reader = response.body?.getReader();
      const total = plan?.unanalysed.length ?? 0;
      const done = new Set<string>();
      const settled = ['known', 'heard', 'failed'];
      const decoder = new TextDecoder();
      let buffer = '';
      while (reader) {
        const { value, done: ended } = await reader.read();
        if (ended) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines.filter(Boolean)) {
          const event = JSON.parse(line) as { itemId: string; stage: string };
          if (settled.includes(event.stage) && plan?.unanalysed.includes(event.itemId)) done.add(event.itemId);
          setListening(`Listening: ${done.size} of ${total} tracks done`);
        }
      }
    } finally {
      setListening('');
      refresh();
    }
  };

  const label = (track: MixCartTrack) => [track.artist, track.name || 'Untitled'].filter(Boolean).join(' - ');

  /** Swap one track for a different song that mixes with its neighbours. */
  const tryAnother = async (outId: string, force: boolean): Promise<TryAnotherResult> => {
    try {
      const response = await apiFetch(
        '/listen/cart/mixbuddy',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            trackIds: bakeIds,
            pinnedIds: shown.filter((t) => t.pinned).map((t) => t.itemId),
            seenIds: [...ids, ...tried.current],
            fix: true,
            replace: outId,
            force,
          }),
        },
        { repeatable: true },
      );
      const data = await response.json();
      if (data.kept) return { kept: data.kept };
      const swap = (data.swaps as Array<{ outId: string; inId: string }> | undefined)?.find(
        (s) => s.outId === outId,
      );
      const row = (data.rows as MixCartTrack[] | undefined)?.find((r) => r.itemId === swap?.inId);
      const out = inCart.get(outId);
      if (!swap || !row || !out) return { note: 'No different song in the library fits there.' };
      tried.current.add(outId);
      setSwapped({ out, inId: row.itemId, reorder });
      cart.replace(
        [
          ...shown.map((track) =>
            track.itemId === outId
              ? {
                  itemId: row.itemId,
                  name: row.name,
                  artist: row.artist,
                  albumId: row.albumId,
                  song: row.song,
                  runtimeTicks: row.runtimeTicks,
                }
              : track,
          ),
          ...leftOff.map((left) => left.track),
        ],
        'Swapped a track',
      );
      setReorder(false);
      return {};
    } catch (err) {
      return { note: `Could not look for another track. ${failureReason(err)}` };
    }
  };

  /** Put the swapped-out track back where its replacement sits, whatever else changed since. */
  const undoSwap = () => {
    if (!swapped) return;
    cart.replace(
      cart.tracks.map((track) => (track.itemId === swapped.inId ? swapped.out : track)),
      'Undid a swap',
    );
    setReorder(swapped.reorder);
    setSwapped(null);
  };

  const pick = (itemId: string) =>
    rowRefs.current.get(itemId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  return (
    <>
      {/* Keeps the fixed bar from covering the end of the page. */}
      <div className={cart.editing ? 'h-48' : 'h-36'} aria-hidden="true" />
      {/* Summary bar: counts and one way in. Rows live in the editor. */}
      {cart.count === 0 ? (
        <aside
          aria-label="Your mix"
          className="fixed bottom-0 inset-x-0 mb-[var(--nav-bottom,0px)] z-40 border-t border-gray-700 bg-gray-900/95 backdrop-blur px-3 py-2 sm:px-6"
        >
          <div className="flex w-full flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="lounge-eyebrow">Your mix</p>
              <p className="text-sm text-gray-300" data-testid="mix-cart-summary">
                {cart.recorded ? 'Recorded and emptied' : 'Empty'}
              </p>
            </div>
            {taping && (
              <Button size="sm" color="primary" variant="flat" onPress={() => setBakeOpen(true)}>
                Show that tape
              </Button>
            )}
            {cart.recorded && (
              <Button size="sm" variant="light" onPress={cart.bringBack}>
                Bring those tracks back
              </Button>
            )}
            {tapesId && (
              <Button size="sm" variant="flat" onPress={showPastMixes}>
                Tapes
              </Button>
            )}
          </div>
        </aside>
      ) : (
      <aside
        aria-label="Your mix"
        className="fixed bottom-0 inset-x-0 mb-[var(--nav-bottom,0px)] z-40 border-t border-gray-700 bg-gray-900/95 backdrop-blur px-3 py-2 sm:px-6"
      >
        {!cart.editing && <MixHint libraryId={tapesId} />}
        <EditHintNote hint="finish" point="down" className="mb-2 ml-auto">
          2. When the tracks are right, press Review &amp; record.
        </EditHintNote>
        {mixNote}
        <div className="flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-1">
          <div className="min-w-0 flex-1 basis-40">
            <p className="lounge-eyebrow">Your mix</p>
            <p className="truncate text-sm text-gray-300" data-testid="mix-cart-summary">
              {`${cart.count} ${cart.count === 1 ? 'track' : 'tracks'} · ${formatSpanMs(cart.totalMs)}`}
            </p>
          </div>
          {cart.canUndo && (
            <Button
              size="sm"
              variant="light"
              startContent={<ArrowUturnLeftIcon className="w-4 h-4" />}
              onPress={undo}
            >
              Undo
            </Button>
          )}
          <Button size="sm" variant="flat" color="secondary" onPress={() => {
              unlockChime();
              setBuddyOpen(true);
            }}>
            Mix buddy
          </Button>
          <Button
            size="sm"
            color="primary"
            aria-describedby={cart.editing ? 'edit-hint-finish' : undefined}
            onPress={() => setEditorOpen(true)}
          >
            Review &amp; record
          </Button>
        </div>
      </aside>
      )}

      <Modal isOpen={editorOpen} onClose={() => setEditorOpen(false)} size="5xl"
        scrollBehavior="inside"
        classNames={{ base: 'w-[96vw] max-w-[96vw]' }}
      >
        <ModalContent>
          <ModalHeader className="flex-col items-start gap-1">
            {/* Volume sits top right, as on the page; the padding clears the close button. */}
            <div className="flex w-full flex-wrap items-center justify-between gap-2 pr-8">
              <span className="lounge-title">Review &amp; record</span>
              <VolumeControl className="ml-auto sm:w-80" />
            </div>
            <span className="text-sm font-normal text-gray-400" data-testid="mix-cart-cue-summary">
              {summary}
              {' · '}
              {approximate
                ? 'some track lengths are unknown, so the end time is a guess'
                : `If you start now, it ends at ${endLabel}`}
            </span>
            {mixNote}
          </ModalHeader>
          <ModalBody className="px-2 sm:px-6">
            <div>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Mix style">
                {STYLES.map((option) => (
                  <Button
                    key={option.id}
                    role="radio"
                    isDisabled={!djAnalyzerEnabled && needsAnalyzer(option.id)}
                    aria-checked={style === option.id}
                    color={style === option.id ? 'primary' : 'default'}
                    variant={style === option.id ? 'solid' : 'flat'}
                    onPress={() => chooseStyle(option.id)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
              <p className="mt-1 text-sm text-gray-400">{STYLES.find((s) => s.id === style)?.blurb}</p>
              {!djAnalyzerEnabled && (
                <p className="text-sm text-gray-400">
                  DJ mix and Matched fades are off: this server has no DJ analyser set up.
                </p>
              )}
              {style === 'continuous' && cart.count > 2 && (
                <Checkbox color="secondary" className="mt-1" size="sm" isSelected={reorder} onValueChange={setReorder}>
                  Let the mix choose the track order from key and tempo
                </Checkbox>
              )}
              {(style === 'continuous' || style === 'beatmatch') && cart.count > 1 && (
                <Checkbox color="secondary" className="mt-1 block" size="sm" isSelected={keyShift} onValueChange={setKeyShift}>
                  Key shift: move a track one semitone when that fixes a key clash (keys are detected, so
                  check by ear)
                </Checkbox>
              )}
            </div>

            {reuse?.reused && reuse.expiresAt && (
              <div className="rounded border border-green-800 bg-green-950/40 p-3" role="status">
                <p className="text-sm text-green-200">
                  Already recorded{reuse.recordedAt ? ` on ${dayAndTime(reuse.recordedAt)}` : ''}. Link
                  works until {dayAndTime(reuse.expiresAt)}.
                </p>
                <Button className="mt-2" size="sm" color="success" onPress={useExistingLink}>
                  {linkCopied ? 'Link copied' : 'Use that link'}
                </Button>
                <Button className="ml-2 mt-2" size="sm" variant="flat" onPress={extendExisting}>
                  Extend the link
                </Button>
                {extendNote && <p className="mt-1 text-sm text-green-200">{extendNote}</p>}
              </div>
            )}

            {overRuntime && (
              <p className="text-sm text-amber-300" role="alert">
                This mix runs {totalLabel}, past the {formatSpanMs(CART_MAX_RUNTIME_MS)} ceiling for
                one tape. Trim it before recording.
              </p>
            )}
            {loading && <Progress color="secondary" size="sm" isIndeterminate label="Working out the mix" />}
            {error && (
              <p className="text-sm text-amber-300" role="alert">
                {error}
              </p>
            )}

            {plan && plan.unanalysed.length > 0 && (
              <div className="rounded border border-amber-800 bg-amber-950/30 p-3" role="status">
                <p className="text-sm text-amber-200">
                  {plan.unanalysed.length} {plan.unanalysed.length === 1 ? 'track has' : 'tracks have'} not
                  been listened to yet, so this plan can change. Recording listens to them first.
                </p>
                <Button className="mt-2" size="sm" variant="flat" isLoading={Boolean(listening)} onPress={listen}>
                  {listening || 'Listen now and update the plan'}
                </Button>
              </div>
            )}

            {leftOff.length > 0 && (
              <div className="rounded border border-red-900 bg-red-950/30 p-3" data-testid="left-off">
                <p className="text-sm font-semibold text-red-200">
                  {leftOff.length} {leftOff.length === 1 ? 'track will' : 'tracks will'} not be on this tape
                </p>
                <ul className="mt-1 space-y-2">
                  {leftOff.map(({ track, reason }) => (
                    <li key={track.itemId} className="flex items-center gap-2">
                      <TrackCover
                        itemId={track.itemId}
                        albumId={track.albumId}
                        name={track.name}
                        className="h-10 w-10"
                      />
                      <span className="min-w-0 flex-1 text-sm text-gray-200">
                        <span className="block truncate">{track.name || 'Untitled'}</span>
                        <span className="block text-xs text-red-300">{reason}</span>
                      </span>
                      <Button size="sm" variant="flat" onPress={() => cart.remove(track.itemId)}>
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {preview && preview.tracks.length > 0 && (
              <div className={loading ? 'opacity-50' : ''}>
                <SetTimeline preview={preview} onPick={pick} />
                <div className="mt-4">
                  <SetArc
                    preview={preview}
                    copied={notesCopied}
                    onCopy={() => {
                      void navigator.clipboard.writeText(linerNotes(preview)).then(
                        () => setNotesCopied(true),
                        () => window.prompt('Copy the liner notes', linerNotes(preview)),
                      );
                    }}
                  />
                </div>
              </div>
            )}

            {/* Contact sheet: the exact stills, in order, as the room will see them. */}
            <div>
              <p className="text-sm text-gray-400 mb-2">Cover art, in order</p>
              <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Cover art contact sheet">
                {shown.map((track) => (
                  <TrackCover key={track.itemId} itemId={track.itemId} albumId={track.albumId} name={track.name} />
                ))}
              </div>
            </div>

            {plan && plan.joins.length > 0 && (
              <div className="rounded border border-gray-700 bg-black/20 p-3 text-sm text-gray-300" data-testid="order-help">
                {orderStory(plan.joins, reorder && style === 'continuous').map((line) => (
                  <p key={line}>{line}</p>
                ))}
                <div className="mt-2 flex flex-wrap gap-2">
                  {style === 'continuous' && !reorder && shown.length > 2 && (
                    <Button size="sm" color="primary" variant="flat" onPress={bestOrder}>
                      Restore the best order
                    </Button>
                  )}
                  {history.length > 0 && (
                    <Button
                      size="sm"
                      variant="flat"
                      startContent={<ArrowUturnLeftIcon className="h-4 w-4" />}
                      onPress={undoOrder}
                    >
                      {history[history.length - 1].added ? 'Remove the bridge song' : 'Undo move'}
                    </Button>
                  )}
                </div>
              </div>
            )}

            <ol className="text-sm text-gray-300">
              {shown.map((track, index) => {
                const line = planned.get(track.itemId);
                const before = plan?.joins[index - 1];
                const previous = index > 0 ? planned.get(shown[index - 1].itemId) : undefined;
                return (
                  <li
                    key={track.itemId}
                    ref={(node) => {
                      if (node) rowRefs.current.set(track.itemId, node);
                      else rowRefs.current.delete(track.itemId);
                    }}
                  >
                    {swapped?.inId === track.itemId && (
                      <div className="flex flex-wrap items-center gap-2 rounded border border-sky-800 bg-sky-950/40 px-3 py-2 text-sm text-sky-100" role="status" data-testid="swap-notice">
                        <span>
                          Swapped “{label(swapped.out)}” for “{label(track)}”.
                        </span>
                        <Button size="sm" variant="flat" onPress={undoSwap}>
                          Undo swap
                        </Button>
                      </div>
                    )}
                    {before && previous && line && (
                      <JoinCard
                        join={before}
                        from={previous}
                        to={line}
                        onSwap={() => void moveShown(index, index - 1)}
                        onKeyShift={
                          keyShift || style === 'crossfade' || style === 'cut' ? undefined : () => setKeyShift(true)
                        }
                        onRemove={cart.remove}
                        joinShifted={shiftPairs.includes(`${before.fromId}>${before.toId}`)}
                        onShiftJoin={
                          keyShift || style === 'crossfade' || style === 'cut'
                            ? undefined
                            : () => {
                                const pair = `${before.fromId}>${before.toId}`;
                                setShiftPairs((pairs) =>
                                  pairs.includes(pair) ? pairs.filter((p) => p !== pair) : [...pairs, pair],
                                );
                              }
                        }
                        onBetterSpot={shown.length > 2 ? () => void findSpot(index - 1) : undefined}
                        onBridge={cart.isFull ? undefined : () => {
                          offered.current.clear();
                          void findBridge(before);
                        }}
                      >
                        <JoinAudition
                          join={before}
                          index={index - 1}
                          request={{ trackIds: bakeIds, ...options }}
                          incoming={track.name || 'Untitled'}
                        onTryAnother={(force) => tryAnother(before.toId, force)}
                        />
                      </JoinCard>
                    )}
                    <div
                      draggable
                      onDragStart={() => setDragIndex(index)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => dropOn(index)}
                      onDragEnd={() => setDragIndex(null)}
                      className={`flex items-center gap-2 py-2 ${
                        dragIndex === index || heldIndex === index ? 'bg-gray-800' : ''
                      }`}
                    >
                      <Button
                        isIconOnly
                        size="sm"
                        variant={heldIndex === index ? 'solid' : 'light'}
                        aria-label={
                          heldIndex === index
                            ? `Put down ${track.name || 'track'}`
                            : `Pick up ${track.name || 'track'}`
                        }
                        className="cursor-grab"
                        onPress={() => setHeldIndex(heldIndex === index ? null : index)}
                      >
                        <Bars3Icon className="w-4 h-4" />
                      </Button>
                      <span className="w-14 shrink-0 font-mono text-xs text-gray-500">
                        {formatOffsetMs(line ? line.startMs : rows[index].startMs)}
                      </span>
                      <TrackCover itemId={track.itemId} albumId={track.albumId} name={track.name} className="h-10 w-10" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-gray-100">{track.name || 'Untitled'}</span>
                        <span className="block truncate text-xs text-gray-500">
                          {[
                            track.artist,
                            line
                              ? `plays ${formatOffsetMs(line.endMs - line.startMs)} of ${formatOffsetMs(line.runtimeMs)}`
                              : formatSpanMs(rows[index].durationMs),
                            line?.camelot,
                            line?.playedBpm ? `${Math.round(line.playedBpm)} BPM` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      {heldIndex != null && heldIndex !== index ? (
                        <Button size="sm" variant="flat" onPress={() => dropOn(index)}>
                          Drop here
                        </Button>
                      ) : (
                        <span className="flex shrink-0 items-center">
                          <Button
                            isIconOnly
                            size="sm"
                            variant="light"
                            aria-label={`Move ${track.name || 'track'} to the top`}
                            isDisabled={index === 0}
                            onPress={() => void moveShown(index, 0)}
                          >
                            <ChevronDoubleUpIcon className="w-3 h-3" />
                          </Button>
                          <Button
                            isIconOnly
                            size="sm"
                            variant="light"
                            aria-label={`Move ${track.name || 'track'} up`}
                            isDisabled={index === 0}
                            onPress={() => void moveShown(index, index - 1)}
                          >
                            <ArrowUpIcon className="w-3 h-3" />
                          </Button>
                          <Button
                            isIconOnly
                            size="sm"
                            variant="light"
                            aria-label={`Move ${track.name || 'track'} down`}
                            isDisabled={index === shown.length - 1}
                            onPress={() => void moveShown(index, index + 1)}
                          >
                            <ArrowDownIcon className="w-3 h-3" />
                          </Button>
                          <Button
                            isIconOnly
                            size="sm"
                            variant="light"
                            aria-label={`Move ${track.name || 'track'} to the end`}
                            isDisabled={index === shown.length - 1}
                            onPress={() => void moveShown(index, shown.length - 1)}
                          >
                            <ChevronDoubleDownIcon className="w-3 h-3" />
                          </Button>
                          <Button
                            isIconOnly
                            size="sm"
                            variant="light"
                            aria-label={`Remove ${track.name || 'track'} from your mix`}
                            onPress={() => cart.remove(track.itemId)}
                          >
                            <XMarkIcon className="w-3 h-3" />
                          </Button>
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>

            <p className="text-xs text-gray-500">
              Reorder as much as you like now. Once recorded, the order cannot change - changing
              anything makes a new tape with a new link, and your mix stays editable.
              {plan && plan.unmeasured.length > 0 &&
                ` Loudness of ${plan.unmeasured.length} ${plan.unmeasured.length === 1 ? 'track' : 'tracks'} is measured while recording.`}
              {' '}Silent tracks are found and skipped while recording.
            </p>
          </ModalBody>
          <ModalFooter className="flex-wrap justify-between gap-2">
            {proposal && (
              <div
                className="max-h-48 w-full overflow-y-auto rounded border border-amber-700 bg-amber-950/40 p-3 text-sm text-amber-100"
                role="alertdialog"
                aria-label="Check this move"
              >
                {proposal.effect ? (
                  <>
                    <p className="font-semibold">
                      {proposal.bridge
                        ? `Add “${proposal.name}” between ${nameOf(proposal.bridge.join.fromId)} and ${nameOf(proposal.bridge.join.toId)}.`
                        : proposal.position
                          ? `Better spot found: move ${proposal.name} to number ${proposal.position}.`
                          : `Moving ${proposal.name} makes the mix worse.`}{' '}
                      Now: {tallyWords(proposal.effect.before)}. After:{' '}
                      {tallyWords(proposal.effect.after)}.
                    </p>
                    <ul className="mt-1">
                      {proposal.effect.joins.map((join) => (
                        <li key={`${join.fromId}>${join.toId}`}>
                          {nameOf(join.fromId)} → {nameOf(join.toId)}: {join.summary}
                        </li>
                      ))}
                      {proposal.effect.lost.map((itemId) => (
                        <li key={itemId}>{nameOf(itemId)} would be left off the tape.</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p>
                    {proposal.failed
                      ? `Could not check what moving ${proposal.name} does to the joins.`
                      : `Checking what moving ${proposal.name} does to the joins…`}
                  </p>
                )}
                <div className="mt-2 flex gap-2">
                  {proposal.bridge && (
                    <Button size="sm" variant="flat" onPress={() => void findBridge(proposal.bridge!.join)}>
                      Try another song
                    </Button>
                  )}
                  {(proposal.effect || proposal.failed) && (
                    <Button
                      size="sm"
                      color="warning"
                      variant="flat"
                      onPress={() => applyOrder(proposal.next, '', proposal.bridge?.id)}
                    >
                      {proposal.bridge ? 'Add it' : proposal.position ? 'Move it' : 'Move it anyway'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="light"
                    onPress={() => {
                      moveAsked.current += 1;
                      setProposal(null);
                    }}
                  >
                    {proposal.bridge ? 'Cancel' : 'Cancel move'}
                  </Button>
                </div>
              </div>
            )}
            {moveNote && !proposal && (
              <p className="w-full text-sm text-gray-300" role="status" data-testid="move-note">
                {moveNote}
              </p>
            )}
            <span className="flex gap-2">
              <Button size="sm" variant="light" onPress={copyCartLink}>
                {linkCopied ? 'Link copied' : 'Copy link to your mix'}
              </Button>
              <Button size="sm" variant="light" onPress={cart.clear}>
                Clear
              </Button>
              {cart.canUndo && (
                <Button
                  size="sm"
                  variant="light"
                  onPress={undo}
                >
                  Undo
                </Button>
              )}
            </span>
            <Button
              color="primary"
              isDisabled={overRuntime || loading || shown.length === 0}
              onPress={() => {
                setTaping({
                  cartIds: ids,
                  trackIds: bakeIds,
                  options,
                  story: preview ? setStory(preview) : undefined,
                  tracks: shown.map((track) => ({ itemId: track.itemId, name: track.name, artist: track.artist })),
                });
                setEditorOpen(false);
                setBakeOpen(true);
              }}
            >
              Record and get link
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      <MixBuddyModal isOpen={buddyOpen} onClose={() => setBuddyOpen(false)} />

      <AlbumMintModal
        isOpen={bakeOpen}
        onClose={() => setBakeOpen(false)}
        albumId="mix-cart"
        albumName="Your mix"
        trackCount={taping?.tracks.length ?? shown.length}
        streamPath="/listen/cart/stream"
        heading="Record and get link"
        record
        bakeBody={{ trackIds: taping?.trackIds ?? bakeIds, joins: (taping?.options ?? options).joins }}
        fixedOptions={taping?.options ?? options}
        story={taping?.story}
        initialTracks={taping?.tracks}
        onBaked={() => taping && cart.finishRecording(taping.cartIds)}
      />
    </>
  );
}

export default MixCartPanel;
