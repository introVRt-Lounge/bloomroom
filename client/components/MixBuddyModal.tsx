/**
 * Mix buddy: how the cart will bake, and "Fix my mix" (#270).
 *
 * Opening it, pinning, or any other cart change asks again. A fix is applied to
 * the cart straight away, as one undoable step.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Progress, Spinner } from '@heroui/react';
import VolumeControl from './VolumeControl';
import {
  ArrowUturnLeftIcon,
  LockClosedIcon,
  LockOpenIcon,
  SpeakerWaveIcon,
  SpeakerXMarkIcon,
} from '@heroicons/react/24/outline';
import { useMixCart } from '../MixCartContext';
import { chimeMuted, playChime, setChimeMuted, unlockChime } from '../mixBuddyChime';
import { formatOffsetMs } from '../../src/audio/listenCue';
import { apiFetch, failureReason } from '../../src/httpRetry';
import type { ListenEvent, ListenStage } from '../../src/audio/mixBuddyListen';
import type { BuddyResult, BuddyRow } from '../../src/audio/mixBuddyService';
import type { BuddyJoin } from '../../src/audio/mixBuddy';

const VERDICT_STYLE: Record<BuddyJoin['verdict'], string> = {
  smooth: 'text-green-300',
  workable: 'text-amber-200',
  clash: 'text-red-300',
  unknown: 'text-gray-500',
};

const RELATION_WORDS: Record<string, string> = {
  same: 'same key',
  relative: 'relative key',
  adjacent: 'next on the wheel',
  diagonal: 'diagonal move',
  boost: 'energy boost',
  clash: 'keys clash',
};

const STAGE_WORDS: Record<ListenStage, string> = {
  known: 'already heard',
  waiting: 'waiting its turn',
  fetching: 'fetching the file from the library',
  listening: 'listening for the beat and key',
  heard: 'heard it',
  failed: 'could not listen',
};

const SETTLED: ListenStage[] = ['known', 'heard', 'failed'];

function facts(row?: BuddyRow): string {
  if (!row) return '';
  const length = row.runtimeTicks ? formatOffsetMs(row.runtimeTicks / 10_000) : null;
  return [
    length,
    row.playMs ? `plays about ${formatOffsetMs(row.playMs)}` : null,
    row.bpm ? `${Math.round(row.bpm)} BPM` : 'no BPM',
    row.camelot ?? 'no key',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Reads the NDJSON the listen route streams. */
async function readLines(response: Response, onEvent: (event: ListenEvent) => void): Promise<void> {
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const lines = (buffer + value).split('\n');
    buffer = lines.pop()!;
    for (const line of lines) if (line) onEvent(JSON.parse(line));
  }
}

function joinWords(join: BuddyJoin): string {
  const parts = [join.keyRelation ? RELATION_WORDS[join.keyRelation] : 'key unknown'];
  parts.push(
    join.tempoGapPct == null ? 'tempo unknown' : `tempo ${join.tempoGapPct > 0 ? '+' : ''}${join.tempoGapPct}%`,
  );
  if (join.gaps.length) parts.push(join.gaps.join('; '));
  return parts.join(', ');
}

function MixBuddyModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const cart = useMixCart();
  const [result, setResult] = useState<BuddyResult | null>(null);
  const [swapped, setSwapped] = useState<BuddyResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [heard, setHeard] = useState<Record<string, ListenEvent>>({});
  const [listening, setListening] = useState(false);
  const [muted, setMuted] = useState(chimeMuted);
  /** Set when a verdict is one the operator is waiting for, not a pin redraw. */
  const announce = useRef(true);
  /** Tracks already swapped out, so the next press does not bring them back. */
  const seen = useRef(new Set<string>());

  const trackIds = cart.tracks.map((t) => t.itemId);
  const pinnedIds = cart.tracks.filter((t) => t.pinned).map((t) => t.itemId);
  const request = JSON.stringify([trackIds, pinnedIds]);

  const ask = async (fix: boolean): Promise<BuddyResult> => {
    // Judging and fixing only read, so a restart can be waited out.
    const response = await apiFetch(
      '/listen/cart/mixbuddy',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackIds, pinnedIds, seenIds: [...seen.current], fix }),
      },
      { repeatable: true },
    );
    return response.json();
  };

  const title = (row?: BuddyRow, id = row?.itemId) => {
    const carted = cart.tracks.find((t) => t.itemId === id);
    return [row?.name || carted?.name || 'Untitled', row?.artist || carted?.artist].filter(Boolean).join(' · ');
  };

  useEffect(() => {
    if (!isOpen) announce.current = true;
    if (!isOpen || !trackIds.length) return;
    const abort = new AbortController();
    setError('');
    setListening(true);
    setHeard({});
    (async () => {
      const listen = async () => {
        const response = await apiFetch(
          '/listen/cart/mixbuddy/listen',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ trackIds }),
            signal: abort.signal,
          },
          { repeatable: true },
        );
        await readLines(response, (event) => {
          if (event.stage !== 'known') announce.current = true;
          setHeard((now) => ({ ...now, [event.itemId]: event }));
        });
      };
      // A restart can cut the stream half way; what was heard is kept, so ask again once.
      await listen().catch((err) => {
        if (abort.signal.aborted) throw err;
        return listen();
      });
      const data = await ask(false);
      if (abort.signal.aborted) return;
      setResult(data);
      setListening(false);
      if (announce.current) playChime();
      announce.current = false;
    })().catch((err) => {
      if (abort.signal.aborted) return;
      setListening(false);
      setError(`Mix buddy could not read this cart. ${failureReason(err)}`);
    });
    return () => abort.abort();
  }, [isOpen, request]);

  const fix = async () => {
    unlockChime();
    setBusy(true);
    setError('');
    try {
      const data = await ask(true);
      const rows = new Map(data.rows.map((r) => [r.itemId, r]));
      const current = new Map(cart.tracks.map((t) => [t.itemId, t]));
      for (const swap of data.swaps ?? []) seen.current.add(swap.outId);
      cart.replace(
        (data.order ?? trackIds).map((id) => {
          const row = rows.get(id);
          return (
            current.get(id) ?? {
              itemId: id,
              name: row?.name ?? null,
              artist: row?.artist ?? null,
              albumId: row?.albumId ?? null,
              runtimeTicks: row?.runtimeTicks ?? null,
              song: row?.song,
            }
          );
        }),
        'Fixed the mix',
      );
      setSwapped(data);
      // A changed cart is judged again and chimes then; an unchanged one now.
      if (data.swaps?.length) announce.current = true;
      else playChime();
    } catch (err) {
      setError(`Fix my mix failed. ${failureReason(err)} Your cart is unchanged.`);
    } finally {
      setBusy(false);
    }
  };

  const rows = new Map(
    [...(swapped?.rows ?? []), ...(result?.rows ?? [])].map((r) => [r.itemId, r]),
  );
  const settled = trackIds.filter((id) => SETTLED.includes(heard[id]?.stage)).length;
  // While anything is still being listened to, the last verdict is out of date.
  const waiting = listening && Object.values(heard).some((e) => e.stage !== 'known');
  const critique = waiting ? undefined : result?.critique;
  const dropped = new Map(critique?.dropped.map((d) => [d.itemId, d]) ?? []);
  // Bake order first, then whatever the bake would leave out.
  const listed = critique
    ? [...critique.order, ...trackIds.filter((id) => !critique.order.includes(id))].filter((id) =>
        trackIds.includes(id),
      )
    : trackIds;
  const clashes = critique?.joins.filter((j) => j.verdict === 'clash').length ?? 0;

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="3xl" scrollBehavior="inside">
      <ModalContent>
        <ModalHeader className="flex-col items-start gap-1">
          <span className="flex items-center gap-2">
            Mix buddy
            <Button
              isIconOnly
              size="sm"
              variant="light"
              aria-label={muted ? 'Unmute the verdict beep' : 'Mute the verdict beep'}
              aria-pressed={muted}
              onPress={() => {
                unlockChime();
                setChimeMuted(!muted);
                setMuted(!muted);
              }}
            >
              {muted ? <SpeakerXMarkIcon className="w-4 h-4" /> : <SpeakerWaveIcon className="w-4 h-4" />}
            </Button>
          </span>
          <VolumeControl />
          {critique && (
            <span className="text-sm font-normal text-gray-400" data-testid="buddy-summary">
              {critique.score == null
                ? 'Nothing to judge yet: add at least two analysed tracks.'
                : `${critique.score}% of joins mix · ${clashes} ${clashes === 1 ? 'clash' : 'clashes'}`}
              {critique.dropped.length ? ` · the bake would drop ${critique.dropped.length}` : ''}
              {critique.unanalysed.length ? ` · ${critique.unanalysed.length} not analysed` : ''}
            </span>
          )}
        </ModalHeader>
        <ModalBody>
          {error && (
            <p className="text-sm text-amber-300" role="alert">
              {error}
            </p>
          )}
          {!critique && !error && (
            <Progress color="secondary"
              size="sm"
              label={
                settled < trackIds.length
                  ? `Listening to your cart: ${settled} of ${trackIds.length} tracks done`
                  : 'Working out the running order'
              }
              value={settled}
              maxValue={trackIds.length || 1}
            />
          )}

          {swapped && (
            <div className="rounded border border-gray-700 p-3 text-sm" data-testid="buddy-swaps">
              <p className="text-gray-300">
                {swapped.swaps?.length
                  ? `Swapped ${swapped.swaps.length}`
                  : 'Nothing could be swapped: no unpinned track had a better match.'}
              </p>
              <ul className="mt-1 space-y-1">
                {swapped.swaps?.map((s) => (
                  <li key={s.inId}>
                    <span className="text-gray-500 line-through">{title(rows.get(s.outId), s.outId)}</span>
                    {' → '}
                    <span>{title(rows.get(s.inId), s.inId)}</span>
                    <span className="block text-xs text-gray-500">{s.reason}</span>
                  </li>
                ))}
              </ul>
              {swapped.pinnedProblems?.map((p) => (
                <p key={p.itemId} className="mt-1 text-xs text-amber-300">
                  Kept {title(rows.get(p.itemId), p.itemId)}: {p.reason}
                </p>
              ))}
            </div>
          )}

          <ol className="text-sm">
            {listed.map((id) => {
              const row = rows.get(id);
              const track = cart.tracks.find((t) => t.itemId === id);
              const join = critique?.joins.find((j) => j.toId === id);
              const kept = Boolean(track?.pinned || row?.favorite);
              const step = heard[id];
              const drop = dropped.get(id);
              return (
                <li key={id} className="border-b border-gray-800 py-2">
                  {join && (
                    <p className={`pb-1 text-xs ${VERDICT_STYLE[join.verdict]}`}>
                      {join.verdict}: {joinWords(join)}
                      {join.advice && <span className="block text-gray-400">{join.advice}</span>}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <Button
                      isIconOnly
                      size="sm"
                      variant={kept ? 'flat' : 'light'}
                      aria-label={`${track?.pinned ? 'Unpin' : 'Pin'} ${row?.name || track?.name || 'track'}`}
                      aria-pressed={kept}
                      isDisabled={row?.favorite}
                      onPress={() => cart.togglePin(id)}
                    >
                      {kept ? <LockClosedIcon className="w-4 h-4" /> : <LockOpenIcon className="w-4 h-4" />}
                    </Button>
                    <span className="min-w-0 flex-1" data-testid="buddy-row">
                      <span className="block truncate">
                        {title(row, id)}
                        {row?.favorite && (
                          <span className="ml-2 text-amber-300" title="Favourite, always kept">
                            ★
                          </span>
                        )}
                      </span>
                      {waiting ? (
                        <span className="flex items-center gap-2 text-xs text-gray-400">
                          {step && !SETTLED.includes(step.stage) && step.stage !== 'waiting' && (
                            <Spinner size="sm" aria-label={`Working on ${row?.name || track?.name || 'track'}`} />
                          )}
                          {step ? STAGE_WORDS[step.stage] : 'looking it up'}
                          {step?.detail ? `: ${step.detail}` : ''}
                        </span>
                      ) : (
                        <span className="block text-xs text-gray-400">{facts(row)}</span>
                      )}
                      {!waiting && step?.stage === 'failed' && (
                        <span className="block text-xs text-amber-300">Could not listen: {step.detail}</span>
                      )}
                      {drop && (
                        <span className="block text-xs text-red-300">
                          Bake would drop it: {drop.reason}
                          <span className="block text-gray-400">{drop.advice}</span>
                        </span>
                      )}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="text-xs text-gray-500">
            Shown in the order the bake would play. Pinned tracks and favourites are never swapped.
            When nothing is wrong, Fix my mix swaps every unpinned track for a fresh one.
          </p>
        </ModalBody>
        <ModalFooter className="justify-between">
          {cart.canUndo ? (
            <Button
              size="sm"
              variant="light"
              startContent={<ArrowUturnLeftIcon className="w-4 h-4" />}
              onPress={() => {
                cart.undo();
                setSwapped(null);
              }}
            >
              Undo
            </Button>
          ) : (
            <span />
          )}
          <Button color="primary" isLoading={busy} isDisabled={!critique} onPress={fix}>
            Fix my mix
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

export default MixBuddyModal;
