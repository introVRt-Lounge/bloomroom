import React, { useEffect, useRef, useState } from 'react';
import { Button, Spinner, Tooltip } from '@heroui/react';
import { PlayIcon } from '@heroicons/react/24/outline';
import { apiFetch, failureReason } from '../../../src/httpRetry';
import type { PreviewJoin } from '../../../src/audio/setPreview';
import type { JoinPicture } from '../../../src/audio/joinPicture';
import { followPlayback, setPlayback } from '../../playbackVolume';
import JoinPictureView from './JoinPictureView';

/** Hear the join the recording will have. `request` is what the plan was made from. */
function JoinAudition({ join, index, request }: {
  join: PreviewJoin;
  index: number;
  request: Record<string, unknown>;
}) {
  const [url, setUrl] = useState('');
  const [picture, setPicture] = useState<JoinPicture | null>(null);
  // The picture is the player; the browser's own stands in only when there is none.
  const [undrawn, setUndrawn] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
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

  const hear = async () => {
    setBusy(true);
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
      setBusy(false);
    }
  };

  return (
    <>
      <Tooltip content="Hear this join">
        <Button
          isIconOnly
          size="sm"
          variant="flat"
          aria-label="Hear this join"
          isDisabled={busy || join.overlapMs === 0}
          onPress={hear}
        >
          {busy ? <Spinner size="sm" /> : <PlayIcon className="h-4 w-4" />}
        </Button>
      </Tooltip>
      <div className="basis-full empty:hidden">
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
    </>
  );
}

export default JoinAudition;
