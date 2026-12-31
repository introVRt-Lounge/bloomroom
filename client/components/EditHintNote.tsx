import React from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { useMixCart, type EditHint } from '../MixCartContext';

/**
 * One step of editing a tape, pointing at the control that does it (#419).
 *
 * Plain inline text, not a tour: both steps stay on screen at once, nothing is
 * dimmed or takes focus, and the target names it with aria-describedby.
 */
function EditHintNote({
  hint,
  point,
  className = '',
  children,
}: {
  hint: EditHint;
  point: 'up' | 'down';
  className?: string;
  children: React.ReactNode;
}) {
  const cart = useMixCart();
  if (!cart.editing || cart.editing.dismissed?.[hint]) return null;
  return (
    <div
      className={`relative flex w-fit max-w-full items-center gap-2 rounded-lg border border-primary bg-gray-800 px-3 py-1 text-sm ${className}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cart.dismissHint(hint);
      }}
    >
      <span
        aria-hidden="true"
        className={`absolute h-2 w-2 rotate-45 border-primary bg-gray-800 ${
          point === 'up' ? '-top-[5px] left-6 border-l border-t' : '-bottom-[5px] right-10 border-b border-r'
        }`}
      />
      <span id={`edit-hint-${hint}`}>{children}</span>
      <button
        type="button"
        aria-label={`Dismiss hint: step ${hint === 'search' ? 1 : 2}`}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-gray-700"
        onClick={() => cart.dismissHint(hint)}
      >
        <XMarkIcon className="h-4 w-4" />
      </button>
    </div>
  );
}

export default EditHintNote;
