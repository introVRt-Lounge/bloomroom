import React, { useState } from 'react';
import { Button } from '@heroui/react';
import { formatOffsetMs } from '../../../src/audio/listenCue';
import type { SetPreview } from '../../../src/audio/setPreview';
import { clock, sectionColour, sectionName, trackTitle, VERDICT_COLOUR } from './format';

/** Zoomed in, a 16 second overlap is wide enough to see and to point at. */
const ZOOMED_PX_PER_MIN = 150;

/** Round steps that leave the clock labels room. */
function tickStepMs(totalMs: number, zoomed: boolean): number {
  const minutes = totalMs / 60_000;
  const step = zoomed ? 1 : [1, 2, 5, 10, 15, 30].find((m) => minutes / m <= 6) ?? 60;
  return step * 60_000;
}

/**
 * The set drawn to scale: two decks, so an overlap is two blocks in the same
 * place, with the song sections inside each block where a model has read them.
 */
function SetTimeline({ preview, onPick }: {
  preview: SetPreview;
  onPick: (itemId: string) => void;
}) {
  const [zoomed, setZoomed] = useState(false);
  const total = Math.max(1, preview.totalMs);
  const pct = (ms: number) => `${(100 * ms) / total}%`;
  const width = zoomed ? `${Math.max(100, (total / 60_000) * ZOOMED_PX_PER_MIN)}px` : '100%';
  const step = tickStepMs(total, zoomed);
  const ticks: number[] = [];
  for (let at = 0; at < total - step / 3; at += step) ticks.push(at);
  const startedAt = Date.now();
  const labels = [...new Set(preview.tracks.flatMap((t) => t.sections.map((s) => s.label)))].filter(
    (label) => label !== 'silence',
  );

  return (
    <section aria-label="Mix timeline" data-testid="set-timeline">
      <div className="flex items-center justify-between gap-2">
        <p className="lounge-eyebrow">Timeline</p>
        <Button size="sm" variant="flat" onPress={() => setZoomed((z) => !z)}>
          {zoomed ? 'Fit the whole mix' : 'Zoom in'}
        </Button>
      </div>
      <div className="mt-2 overflow-x-auto pb-2">
        <div style={{ width }} className="relative">
          <div className="relative h-5 text-[11px] text-gray-400">
            {ticks.map((at) => (
              <span key={at} className="absolute whitespace-nowrap border-l border-gray-700 pl-1" style={{ left: pct(at) }}>
                {formatOffsetMs(at)}
              </span>
            ))}
          </div>
          <div className="relative h-32">
            {preview.tracks.map((track, i) => (
              <button
                key={track.itemId}
                type="button"
                onClick={() => onPick(track.itemId)}
                title={trackTitle(track)}
                aria-label={`${trackTitle(track)}, from ${formatOffsetMs(track.startMs)} to ${formatOffsetMs(track.endMs)}`}
                data-testid="timeline-block"
                className="absolute h-[60px] overflow-hidden rounded border border-cyan-400/50 bg-slate-800 text-left"
                style={{ left: pct(track.startMs), width: pct(track.endMs - track.startMs), top: i % 2 ? 66 : 0 }}
              >
                {track.sections.map((section) => (
                  <span
                    key={`${section.startMs}-${section.label}`}
                    className="absolute inset-y-0 border-r border-black/40"
                    style={{
                      left: `${(100 * (section.startMs - track.startMs)) / (track.endMs - track.startMs)}%`,
                      width: `${(100 * (section.endMs - section.startMs)) / (track.endMs - track.startMs)}%`,
                      background: sectionColour(section.label),
                      opacity: 0.55,
                    }}
                  />
                ))}
                <span className="relative block truncate px-1 pt-1 text-xs font-semibold text-white drop-shadow">
                  {i + 1}. {track.name || 'Untitled'}
                </span>
                <span className="relative block truncate px-1 text-[11px] text-gray-100 drop-shadow">
                  {[track.camelot, track.playedBpm ? `${Math.round(track.playedBpm)} BPM` : null]
                    .filter(Boolean)
                    .join(' · ') || 'not analysed'}
                </span>
              </button>
            ))}
            {preview.joins.map((join) => (
              <span
                key={`${join.fromId}-${join.toId}`}
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0"
                style={{
                  left: pct(join.startMs),
                  width: pct(join.overlapMs),
                  minWidth: 2,
                  background: `${VERDICT_COLOUR[join.verdict]}33`,
                  borderLeft: `2px solid ${VERDICT_COLOUR[join.verdict]}`,
                }}
              />
            ))}
          </div>
          <div className="relative h-4 text-[11px] text-gray-500">
            <span className="absolute left-0">{clock(new Date(startedAt))}</span>
            <span className="absolute right-0">{clock(new Date(startedAt + total))}</span>
          </div>
        </div>
      </div>
      {labels.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-400" aria-label="Section colours">
          {labels.map((label) => (
            <li key={label} className="flex items-center gap-1">
              <span className="inline-block h-2 w-3 rounded-sm" style={{ background: sectionColour(label) }} />
              {sectionName(label)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default SetTimeline;
