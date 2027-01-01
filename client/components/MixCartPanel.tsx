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
  Tooltip,
} from '@heroui/react';
import {
  ArrowsUpDownIcon,
  ArrowUturnLeftIcon,
  Bars3Icon,
  SparklesIcon,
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
import JoinAudition from './setReview/JoinAudition';
import JoinCard from './setReview/JoinCard';
import SetTimeline from './setReview/SetTimeline';
import SetArc from './setReview/SetArc';
import VolumeControl from './VolumeControl';
import { useLibraries } from '../LibrariesContext';
import { isListenLibrary } from '../../src/jellyfin/libraryModes';
import { linerNotes, setStory } from '../../src/audio/setStory';
import TrackCover from './setReview/TrackCover';
import type { Fit } from '../../src/audio/autoFit';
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
  // Key shift is decided join by join when the plan is fitted, never for the whole mix.
  const keyShift = false;
  /** Joins to key shift on their own, each "fromId>toId". */
  const [shiftPairs, setShiftPairs] = useState<string[]>([]);
  /** Orders as they were on screen before each change, newest last (#360). */
  const [history, setHistory] = useState<Array<{ tracks: MixCartTrack[]; reorder: boolean }>>([]);
  /** Where each track the system moved used to sit, counting from 1. */
  const [moved, setMoved] = useState<Record<string, number>>({});
  /** Orders already fitted, and the ones they replaced, so an undo stays undone. */
  const fitted = useRef(new Set<string>());
  const [moveNote, setMoveNote] = useState('');
  const rowRefs = useRef(new Map<string, HTMLLIElement>());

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

  // A plan with a rough join is made to work without being asked (key shift, or a move).
  useEffect(() => {
    if (!editorOpen || !plan || taping || !plan.joins.some((join) => join.verdict === 'clash')) return;
    const order = plan.tracks.map((track) => track.itemId);
    // A plan left over from before the last change must not put the old order back.
    if (!reorder && order.join(',') !== idKey) return;
    const signature = (list: string[], chosen = reorder) => `${style}|${chosen}|${plan.unanalysed.length}|${list.join(',')}`;
    if (fitted.current.has(signature(order))) return;
    let cancelled = false;
    const fixed = shown.filter((t, i) => t.pinned || (i === 0 && cart.songMix)).map((t) => t.itemId);
    apiFetch(
      '/listen/cart/fit',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackIds: order, fixed, ...mixOptions(style, reorder, keyShift, shiftPairs) }),
      },
      { repeatable: true },
    )
      .then((response) => response.json())
      .then((fit: Fit) => {
        if (cancelled) return;
        fitted.current.add(signature(order));
        const pairs = fit.shifts.map((shift) => `${shift.from}>${shift.to}`);
        if (pairs.join() !== shiftPairs.join()) setShiftPairs(pairs);
        if (!fit.moves.length) return;
        fitted.current.add(signature(fit.order, false));
        remember();
        setReorder(false);
        cart.replace(
          [...fit.order.flatMap((id) => inCart.get(id) ?? []), ...leftOff.map((row) => row.track)],
          'Moved a track',
        );
        setMoved(Object.fromEntries(fit.moves.map((move) => [move.itemId, move.from + 1])));
      })
      // The plan on screen still records; it is only not improved.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [editorOpen, preview, loading, style, reorder, keyShift, shiftPairs, taping]);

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

  const remember = () =>
    setHistory((past) => [
      ...past.slice(-19),
      { tracks: [...shown, ...leftOff.map((row) => row.track)], reorder },
    ]);

  /** Moving a track by hand means this order, so the mix stops choosing one. */
  const applyOrder = (next: MixCartTrack[], note: string) => {
    remember();
    cart.replace([...next, ...leftOff.map((row) => row.track)], 'Moved a track');
    setReorder(false);
    setMoved({});
    setMoveNote(note);
  };

  /** The system checks the new order afterwards and moves what cannot work. */
  const moveShown = (from: number, to: number) => {
    const next = moveCartTrack(shown, from, to);
    if (next !== shown) applyOrder(next, '');
  };

  const bestOrder = () => {
    remember();
    setReorder(true);
    setMoved({});
    setMoveNote('Back to the order the mix chooses. No track was removed.');
  };

  const undoOrder = () => {
    const last = history[history.length - 1];
    if (!last) return;
    // Only the order is restored: tracks removed or swapped since stay as they are.
    const now = new Map(cart.tracks.map((track) => [track.itemId, track]));
    const back = last.tracks.flatMap((track) => now.get(track.itemId) ?? []);
    const added = cart.tracks.filter(
      (track) => !last.tracks.some((t) => t.itemId === track.itemId),
    );
    cart.replace([...back, ...added], 'Undid a move');
    setReorder(last.reorder);
    setHistory(history.slice(0, -1));
    setMoved({});
    setMoveNote('Move undone.');
  };

  // After a move, "undo" means the order that was on screen, not the order tracks were added in.
  const undo =
    history.length && ['Moved a track', 'Undid a move'].includes(cart.lastAction ?? '') ? undoOrder : cart.undo;

  const dropOn = (index: number) => {
    const from = dragIndex ?? heldIndex;
    if (from == null) return;
    moveShown(from, index);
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

            {((style === 'continuous' && !reorder && shown.length > 2) || history.length > 0) && (
              <div className="flex gap-1">
                {style === 'continuous' && !reorder && shown.length > 2 && (
                  <Tooltip content="Let the mix choose the best order">
                    <Button isIconOnly size="sm" variant="light" aria-label="Restore the best order" onPress={bestOrder}>
                      <SparklesIcon className="h-4 w-4" />
                    </Button>
                  </Tooltip>
                )}
                {history.length > 0 && (
                  <Tooltip content="Undo the last move">
                    <Button isIconOnly size="sm" variant="light" aria-label="Undo move" onPress={undoOrder}>
                      <ArrowUturnLeftIcon className="h-4 w-4" />
                    </Button>
                  </Tooltip>
                )}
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
                    {before && previous && line && (
                      <JoinCard
                        join={before}
                        from={previous}
                        to={line}
                        shifted={shiftPairs.includes(`${before.fromId}>${before.toId}`)}
                        onUndoShift={() =>
                          setShiftPairs((pairs) => pairs.filter((p) => p !== `${before.fromId}>${before.toId}`))
                        }
                      >
                        <JoinAudition join={before} index={index - 1} request={{ trackIds: bakeIds, ...options }} />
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
                        title="Drag, or press and then press where it should go. Arrow keys move it."
                        onKeyDown={(e: React.KeyboardEvent) => {
                          const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
                          if (!step) return;
                          e.preventDefault();
                          moveShown(index, index + step);
                        }}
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
                          {moved[track.itemId] && (
                            <Tooltip content={`Moved here from number ${moved[track.itemId]} so the joins work. Press to undo.`}>
                              <Button
                                isIconOnly
                                size="sm"
                                variant="light"
                                aria-label={`${track.name || 'Track'} was moved from number ${moved[track.itemId]}: undo`}
                                onPress={undoOrder}
                              >
                                <ArrowsUpDownIcon className="h-4 w-4 text-sky-300" />
                              </Button>
                            </Tooltip>
                          )}
                          <Button
                            isIconOnly
                            size="sm"
                            variant="light"
                            aria-label={`Remove ${track.name || 'track'} from your mix`}
                            title="Remove from your mix"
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
            {moveNote && (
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
