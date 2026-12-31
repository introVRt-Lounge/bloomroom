import React, { useEffect, useRef, useState } from 'react';
import { Button, Spinner } from '@heroui/react';
import { HandThumbDownIcon, HandThumbUpIcon, PlayIcon } from '@heroicons/react/24/outline';
import { apiFetch, failureReason } from '../../../src/httpRetry';
import type { PreviewJoin } from '../../../src/audio/setPreview';
import type { JoinPicture } from '../../../src/audio/joinPicture';
import { followPlayback, setPlayback } from '../../playbackVolume';
import JoinPictureView from './JoinPictureView';

/**
 * Hear the join the recording will have, say what you think, or try another
 * track there. `request` is what the plan was made from.
 */
export type TryAnotherResult = { note?: string; kept?: 'pinned' | 'favourite' };

function JoinAudition({ join, index, request, incoming, onTryAnother }: {
  join: PreviewJoin;
  index: number;
  request: Record<string, unknown>;
  /** Name of the track this join brings in: the one a swap would replace. */
  incoming: string;
  onTryAnother: (force: boolean) => Promise<TryAnotherResult>;
}) {
  const [url, setUrl] = useState('');
  const [picture, setPicture] = useState<JoinPicture | null>(null);
  // The picture is the player; the browser's own stands in only when there is none.
  const [undrawn, setUndrawn] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'hear' | 'swap' | ''>('');
  const [kept, setKept] = useState<TryAnotherResult['kept']>();
  const [vote, setVote] = useState<1 | -1 | 0>(join.vote ?? 0);
  const body = JSON.stringify({ ...request, join: index });
  const json = { 'Content-Type': 'application/json' };
  const audioRef = useRef<HTMLAudioElement>(null);
  // Set before the autoplay starts.
  React.useLayoutEffect(() => (audioRef.current ? followPlayback(audioRef.current) : undefined), [url]);

  // A changed set is a different join: drop the audio that no longer applies.
  useEffect(() => {
    setUrl('');
    setPicture(null);
    setUndrawn(false);
    setNote('');
  }, [body]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  useEffect(() => setVote(join.vote ?? 0), [join.fromId, join.toId, join.vote]);

  const hear = async () => {
    setBusy('hear');
    setNote('');
    try {
      const response = await apiFetch(
        '/listen/cart/join-preview',
        { method: 'POST', headers: json, body },
        { repeatable: true },
      );
      if (response.headers.get('X-Levels') === 'unmatched') {
        setNote('Loudness is not measured yet, so levels are matched only in the recording.');
      }
      setUrl(URL.createObjectURL(await response.blob()));
      try {
        const drawn = await apiFetch(
          '/listen/cart/join-picture',
          { method: 'POST', headers: json, body },
          { repeatable: true },
        );
        setPicture(await drawn.json());
        setUndrawn(false);
      } catch (err) {
        setUndrawn(true);
        setNote(`The join plays, but could not be drawn. ${failureReason(err)}`);
      }
    } catch (err) {
      setNote(failureReason(err));
    } finally {
      setBusy('');
    }
  };

  const swap = async (force: boolean) => {
    setBusy('swap');
    setKept(undefined);
    const result = await onTryAnother(force);
    setNote(result.note ?? '');
    setKept(result.kept);
    setBusy('');
  };

  const rate = async (next: 1 | -1) => {
    const value = vote === next ? 0 : next;
    setVote(value);
    try {
      await apiFetch('/listen/cart/join-vote', {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ fromId: join.fromId, toId: join.toId, vote: value, heard: join }),
      });
    } catch (err) {
      setVote(vote);
      setNote(`Your vote was not saved. ${failureReason(err)}`);
    }
  };

  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          color="primary"
          variant="flat"
          startContent={busy === 'hear' ? <Spinner size="sm" /> : <PlayIcon className="h-4 w-4" />}
          isDisabled={Boolean(busy) || join.overlapMs === 0}
          onPress={hear}
        >
          {busy === 'hear' ? 'Mixing…' : 'Hear this join'}
        </Button>
        <Button
          isIconOnly
          size="sm"
          variant={vote === 1 ? 'solid' : 'flat'}
          color={vote === 1 ? 'success' : 'default'}
          aria-label="This join is good"
          aria-pressed={vote === 1}
          onPress={() => rate(1)}
        >
          <HandThumbUpIcon className="h-4 w-4" />
        </Button>
        <Button
          isIconOnly
          size="sm"
          variant={vote === -1 ? 'solid' : 'flat'}
          color={vote === -1 ? 'danger' : 'default'}
          aria-label="This join is bad"
          aria-pressed={vote === -1}
          onPress={() => rate(-1)}
        >
          <HandThumbDownIcon className="h-4 w-4" />
        </Button>
        <Button
          size="sm"
          variant="light"
          isLoading={busy === 'swap'}
          isDisabled={Boolean(busy)}
          className="max-w-full"
          onPress={() => swap(false)}
        >
          <span className="truncate">Swap “{incoming}” for a different song</span>
        </Button>
      </div>
      {kept && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-amber-200" role="alertdialog" aria-label="Swap a kept track">
          <span>
            {kept === 'pinned' ? `You pinned “${incoming}”.` : `“${incoming}” is one of your favourites.`} Swap it
            out of this mix anyway?
          </span>
          <Button size="sm" color="warning" variant="flat" onPress={() => swap(true)}>
            Swap it anyway
          </Button>
          <Button size="sm" variant="light" onPress={() => setKept(undefined)}>
            Keep it
          </Button>
        </div>
      )}
      {url && picture && <JoinPictureView picture={picture} audio={audioRef} />}
      {url && (
        <audio
          ref={audioRef}
          className={undrawn ? 'mt-2 w-full' : 'hidden'}
          src={url}
          controls={undrawn}
          autoPlay
          data-testid="join-audio"
          // The browser's player has its own volume control: it moves the shared one.
          onVolumeChange={(e) => {
            const { volume, muted } = e.currentTarget;
            setPlayback({ level: Math.sqrt(volume), muted });
          }}
        />
      )}
      {note && (
        <p className="mt-1 text-xs text-amber-300" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

export default JoinAudition;
