import React, { useState } from 'react';
import { Button } from '@heroui/react';

/** Frames from a render, in order, to look through; tap one to see it large (#342). */
function FrameStrip({ frames }: { frames: string[] }) {
  // By address, not position: frames are thinned while the render runs.
  const [picked, setPicked] = useState('');
  const at = frames.indexOf(picked);
  if (!frames.length) return null;
  return (
    <section aria-label="Frames from your video" data-testid="frame-strip">
      <p className="lounge-eyebrow">
        From your video · {frames.length} {frames.length === 1 ? 'frame' : 'frames'}
      </p>
      {at >= 0 && (
        <figure className="mt-1">
          <img src={picked} alt={`Frame ${at + 1} of ${frames.length}, large`} className="aspect-video w-full rounded-lg bg-black object-contain" />
          <figcaption className="mt-1 flex items-center justify-between">
            <Button size="sm" variant="flat" isDisabled={at === 0} onPress={() => setPicked(frames[at - 1])}>
              Previous
            </Button>
            <Button size="sm" variant="light" onPress={() => setPicked('')}>
              Close large view
            </Button>
            <Button size="sm" variant="flat" isDisabled={at === frames.length - 1} onPress={() => setPicked(frames[at + 1])}>
              Next
            </Button>
          </figcaption>
        </figure>
      )}
      <div className="mt-1 flex gap-2 overflow-x-auto pb-2">
        {frames.map((frame, i) => (
          <button
            key={frame}
            type="button"
            aria-label={`Enlarge frame ${i + 1}`}
            aria-pressed={frame === picked}
            onClick={() => setPicked(frame === picked ? '' : frame)}
            className={`shrink-0 rounded border-2 ${frame === picked ? 'border-[#39ff14]' : 'border-transparent'} focus-visible:border-white`}
          >
            <img src={frame} alt="" decoding="async" className="h-16 w-28 rounded bg-black object-cover" />
          </button>
        ))}
      </div>
    </section>
  );
}

export default FrameStrip;
