import React, { useEffect, useState } from 'react';
import logo from '../../public/favicon.svg';

/**
 * A track's art, trying the track itself then its album, which is the order the
 * bake looks in. Compilations often have art on only one of the two.
 */
function TrackCover({ itemId, albumId, name, className, maxSize = 160 }: {
  itemId: string;
  albumId?: string | null;
  name?: string | null;
  className?: string;
  maxSize?: number;
}) {
  const [missing, setMissing] = useState(false);
  useEffect(() => setMissing(false), [itemId, albumId]);
  const size = className ?? 'h-14 w-14';

  if (missing) {
    // No art anywhere for this track: the station's mark, not a stray initial.
    return (
      <span
        aria-hidden="true"
        title={name ? `${name}: no cover art` : 'No cover art'}
        className={`${size} flex shrink-0 items-center justify-center rounded bg-gray-800`}
      >
        <img src={logo} alt="" className="h-3/5 w-3/5 object-contain opacity-50" data-testid="cover-placeholder" />
      </span>
    );
  }
  return (
    <img
      src={`/img/${itemId}?imageType=Primary&maxWidth=${maxSize}&maxHeight=${maxSize}&fallback=${albumId ?? ''}`}
      alt=""
      loading="lazy"
      decoding="async"
      className={`${size} shrink-0 rounded bg-gray-800 object-cover`}
      onError={() => setMissing(true)}
    />
  );
}

export default TrackCover;
