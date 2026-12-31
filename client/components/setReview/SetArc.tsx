import React from 'react';
import { Button } from '@heroui/react';
import { setStory } from '../../../src/audio/setStory';
import type { SetPreview } from '../../../src/audio/setPreview';
import { trackTitle, VERDICT_COLOUR } from './format';

const WIDTH = 600;
const HEIGHT = 64;
const EDGE = 18;

/** One measure across the running order. A track without it leaves a gap. */
function Trend({ label, values, names, format, colour }: {
  label: string;
  values: Array<number | null>;
  names: string[];
  format: (v: number) => string;
  colour: string;
}) {
  const known = values.filter((v): v is number => v != null);
  // A line that never moves says nothing the sentence above has not.
  if (known.length < 2 || known.every((v) => format(v) === format(known[0]))) return null;
  const low = Math.min(...known);
  const high = Math.max(...known);
  const x = (i: number) => EDGE + (i * (WIDTH - 2 * EDGE)) / Math.max(1, values.length - 1);
  const y = (v: number) => HEIGHT - 8 - ((v - low) / (high - low || 1)) * (HEIGHT - 28);
  const path = values
    .map((v, i) => (v == null ? '' : `${i === 0 || values[i - 1] == null ? 'M' : 'L'}${x(i)},${y(v)}`))
    .join(' ');
  // Every point of a short set; the ends and extremes of a long one.
  const labelled = (v: number, i: number) =>
    values.length <= 10 || i === 0 || i === values.length - 1 || v === low || v === high;

  return (
    <figure>
      <figcaption className="text-xs text-gray-400">{label}</figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="w-full max-w-3xl" role="img" aria-label={`${label}: ${values.map((v, i) => `${names[i]} ${v == null ? 'unknown' : format(v)}`).join(', ')}`}>
        <path d={path} fill="none" stroke={colour} strokeWidth="2" />
        {values.map((v, i) =>
          v == null ? null : (
            <g key={i}>
              <title>{`${i + 1}. ${names[i]}: ${format(v)}`}</title>
              <circle cx={x(i)} cy={y(v)} r="12" fill="transparent" />
              <circle cx={x(i)} cy={y(v)} r="4" fill={colour} />
              {labelled(v, i) && (
                <text x={x(i)} y={y(v) - 8} textAnchor="middle" className="fill-gray-200 text-[11px]">
                  {format(v)}
                </text>
              )}
            </g>
          ),
        )}
      </svg>
    </figure>
  );
}

/** Where the set goes: tempo, loudness and keys over the running order (#305). */
function SetArc({ preview, onCopy, copied }: {
  preview: SetPreview;
  onCopy: () => void;
  copied: boolean;
}) {
  const names = preview.tracks.map(trackTitle);
  const story = setStory(preview);

  return (
    <section aria-label="Set journey" data-testid="set-arc" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="lounge-eyebrow">The journey</p>
        <Button size="sm" variant="flat" onPress={onCopy}>
          {copied ? 'Copied' : 'Copy liner notes'}
        </Button>
      </div>
      {story.length > 0 && (
        <ul className="space-y-1 text-sm text-gray-200">
          {story.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <Trend
        label="Tempo (BPM)"
        values={preview.tracks.map((t) => t.playedBpm)}
        names={names}
        format={(v) => String(Math.round(v))}
        colour="var(--lounge-accent)"
      />
      <Trend
        label="Loudness as mastered (LUFS, higher is louder)"
        values={preview.tracks.map((t) => t.loudnessLufs)}
        names={names}
        format={(v) => v.toFixed(1)}
        colour="var(--lounge-violet)"
      />
      {preview.tracks.some((t) => t.camelot) && (
        <div>
          <p className="text-xs text-gray-400">Keys (Camelot)</p>
          <ol className="mt-1 flex flex-wrap items-center gap-1 text-xs">
            {preview.tracks.map((track, i) => {
              const join = preview.joins[i];
              return (
                <li key={track.itemId} className="flex items-center gap-1">
                  <span className="rounded border border-gray-600 px-1.5 py-0.5 text-gray-100" title={names[i]}>
                    {track.camelot ?? '?'}
                  </span>
                  {join && (
                    <span aria-label={join.keyRelation ?? 'unknown'} title={join.keyRelation ?? 'unknown'} style={{ color: VERDICT_COLOUR[join.keyRelation === 'clash' ? 'clash' : 'unknown'] }}>
                      {join.keyRelation === 'clash' ? '✕ clash' : '→'}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}

export default SetArc;
