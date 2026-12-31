import React, { useEffect, useState } from 'react';

/**
 * A track's art, trying the track itself then its album, which is the order the
 * bake looks in. Compilations often have art on only one of the two.
 */
function TrackCover({ itemId, albumId, name, className }: {
  itemId: string;
  albumId?: string | null;
  name?: string | null;
  className?: string;
}) {
  const [missing, setMissing] = useState(false);
  useEffect(() => setMissing(false), [itemId, albumId]);
  const size = className ?? 'h-14 w-14';

  if (missing) {
    return (
      <span
        aria-hidden="true"
        className={`${size} flex shrink-0 items-center justify-center rounded bg-gray-800 text-lg text-gray-500`}
      >
        {(name || '?').trim().charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      src={`/img/${itemId}?imageType=Primary&maxWidth=160&maxHeight=160&fallback=${albumId ?? ''}`}
      alt=""
      decoding="async"
      className={`${size} shrink-0 rounded bg-gray-800 object-cover`}
      onError={() => setMissing(true)}
    />
  );
}

export default TrackCover;
