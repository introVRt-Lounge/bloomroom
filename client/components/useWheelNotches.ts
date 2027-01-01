/**
 * A wheel turned over an element, counted in notches. The page does not scroll
 * while this is on, and scrolls as usual when it is off.
 */

import { useEffect, type RefObject } from 'react';

/** Less than this, added up, is not yet a notch. */
const NOTCH_PX = 50;
/** Events closer together than this are one swipe of a trackpad, not clicks. */
const STREAM_MS = 40;
const STREAM_STEP_MS = 600;

export function useWheelNotches(root: RefObject<HTMLElement | null>, on: boolean, notch: (way: 1 | -1) => void) {
  useEffect(() => {
    const element = root.current;
    if (!on || !element) return undefined;
    let gathered = 0;
    let last = -Infinity;
    let stepped = -Infinity;
    const turn = (event: WheelEvent) => {
      // Pinch to zoom and sideways scrolling are left alone.
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      const scale = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 800 : 1;
      const now = event.timeStamp;
      const gap = now - last;
      last = now;
      if (gap > 200) gathered = 0;
      gathered += event.deltaY * scale;
      // A swipe and its coasting count slowly, or they would jump minutes.
      if (gap < STREAM_MS && now - stepped < STREAM_STEP_MS) {
        gathered = 0;
        return;
      }
      if (Math.abs(gathered) < NOTCH_PX) return;
      notch(gathered > 0 ? 1 : -1);
      gathered = 0;
      stepped = now;
    };
    // Not passive: React's own wheel handler cannot keep the page still.
    element.addEventListener('wheel', turn, { passive: false });
    return () => element.removeEventListener('wheel', turn);
  }, [root, on, notch]);
}
