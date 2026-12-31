import React, { useState } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { Link, useLocation } from 'react-router-dom';

const KEY = 'listen.mixHint.v1';

function dismissedBefore(): boolean {
  try {
    return window.localStorage.getItem(KEY) === 'dismissed';
  } catch {
    return false;
  }
}

/**
 * First time only: a track added from an album shows nothing but the bar, so say
 * where it went and what comes next (#421).
 */
function MixHint({ libraryId }: { libraryId?: string }) {
  const [dismissed, setDismissed] = useState(dismissedBefore);
  const { pathname } = useLocation();
  if (dismissed || !libraryId || pathname.endsWith('/mix')) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(KEY, 'dismissed');
    } catch {
      // It will be offered again next visit.
    }
  };
  return (
    <div
      className="mb-2 ml-auto flex w-fit max-w-full items-center gap-2 rounded-lg border border-primary bg-gray-800 px-3 py-1 text-sm"
      role="status"
      onKeyDown={(e) => {
        if (e.key === 'Escape') dismiss();
      }}
    >
      <span>
        Tracks you add collect in your mix.{' '}
        <Link to={`/listen/${libraryId}/mix`} className="font-semibold underline">
          Open Mix
        </Link>{' '}
        to add more.
      </span>
      <button
        type="button"
        aria-label="Dismiss hint about your mix"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-gray-700"
        onClick={dismiss}
      >
        <XMarkIcon className="h-4 w-4" />
      </button>
    </div>
  );
}

export default MixHint;
