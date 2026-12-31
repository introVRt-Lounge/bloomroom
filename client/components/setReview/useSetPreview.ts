import { useCallback, useEffect, useState } from 'react';
import { apiFetch, failureReason } from '../../../src/httpRetry';
import type { SetPreview } from '../../../src/audio/setPreview';

export type MixStyle = 'continuous' | 'beatmatch' | 'crossfade' | 'cut';

export function mixOptions(style: MixStyle, reorder: boolean, keyShift: boolean, shiftPairs: string[] = []) {
  const matched = style === 'continuous' || style === 'beatmatch';
  return {
    // Key shift for single joins, each written "fromId>toId".
    joins: matched
      ? shiftPairs.map((pair) => {
          const [from, to] = pair.split('>');
          return { from, to, keyShift: true };
        })
      : [],
    keyShift: keyShift && (style === 'continuous' || style === 'beatmatch'),
    crossfade: style !== 'cut',
    beatmatch: style === 'continuous' || style === 'beatmatch',
    continuous: style === 'continuous',
    reorder: style === 'continuous' && reorder,
  };
}

/** The plan for these tracks with these options, refetched when either changes. */
export function useSetPreview(
  trackIds: string[],
  style: MixStyle,
  reorder: boolean,
  keyShift: boolean,
  open: boolean,
  shiftPairs: string[] = [],
) {
  const [preview, setPreview] = useState<SetPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const ids = trackIds.join(',');
  const pairs = shiftPairs.join(',');

  useEffect(() => {
    if (!open || !ids) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    apiFetch(
      '/listen/cart/plan',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trackIds: ids.split(','), ...mixOptions(style, reorder, keyShift, pairs ? pairs.split(',') : []) }),
      },
      { repeatable: true },
    )
      .then((response) => response.json())
      .then((data: SetPreview) => {
        if (cancelled) return;
        setPreview(data);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setPreview(null);
        setLoading(false);
        setError(`Could not work out the mix. ${failureReason(err)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [open, ids, style, reorder, keyShift, pairs, attempt]);

  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  return { preview, loading, error, refresh };
}
