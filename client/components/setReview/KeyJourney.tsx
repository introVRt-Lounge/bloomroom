import React from 'react';
import type { KeyRelation } from '../../../src/audio/camelot';
import type { SetPreview } from '../../../src/audio/setPreview';
import { VERDICT_COLOUR } from './format';

/** Each relation in words, and how safe the join is to the ear. */
const RELATIONS: Record<KeyRelation, { label: string; tone: 'smooth' | 'workable' | 'clash' }> = {
  same: { label: 'same key', tone: 'smooth' },
  relative: { label: 'relative', tone: 'smooth' },
  adjacent: { label: 'neighbour', tone: 'smooth' },
  diagonal: { label: 'diagonal', tone: 'workable' },
  boost: { label: 'two steps', tone: 'workable' },
  clash: { label: 'clash', tone: 'clash' },
};

const TONES = [
  { tone: 'smooth', label: 'In key', dash: undefined },
  { tone: 'workable', label: 'Stretch', dash: '7 4' },
  { tone: 'clash', label: 'Clash', dash: '2 4' },
] as const;

const SIZE = 320;
const C = SIZE / 2;
const OUTER = 154;
const MIDDLE = 112;
const INNER = 70;

/** Twelve o'clock is 12, and the numbers run clockwise, as on the printed wheel. */
function point(number: number, radius: number) {
  const a = (number * Math.PI) / 6;
  return { x: C + radius * Math.sin(a), y: C - radius * Math.cos(a) };
}

function sector(number: number, from: number, to: number) {
  const edge = (offset: number, radius: number) => point(number + offset, radius);
  const [a, b, c, d] = [edge(-0.5, to), edge(0.5, to), edge(0.5, from), edge(-0.5, from)];
  return `M${a.x},${a.y} A${to},${to} 0 0 1 ${b.x},${b.y} L${c.x},${c.y} A${from},${from} 0 0 0 ${d.x},${d.y} Z`;
}

/** A is the minor ring inside, B the major ring outside. */
function spot(code: string) {
  return point(Number.parseInt(code, 10), code.endsWith('A') ? (INNER + MIDDLE) / 2 : (MIDDLE + OUTER) / 2);
}

const toneDash = (tone: string) => TONES.find((t) => t.tone === tone)?.dash;

/**
 * The keys of the running order on a Camelot wheel (#370): a short hop is in
 * key, a line across the wheel is a clash.
 */
function KeyJourney({ preview, names }: { preview: SetPreview; names: string[] }) {
  // Tracks sharing a key share a marker.
  const stops = new Map<string, number[]>();
  preview.tracks.forEach((t, i) => {
    if (t.camelot) stops.set(t.camelot, [...(stops.get(t.camelot) ?? []), i + 1]);
  });

  return (
    <div>
      <p className="text-xs text-gray-400">Keys (Camelot wheel)</p>
      <div className="mt-1 flex flex-wrap items-center gap-4">
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className="w-full max-w-xs shrink-0"
          role="img"
          data-testid="key-wheel"
          aria-label={`Keys in order: ${preview.tracks.map((t, i) => `${names[i]} ${t.camelot ?? 'unknown'}`).join(', ')}`}
        >
          {Array.from({ length: 12 }, (_, i) => i + 1).map((n) =>
            (['A', 'B'] as const).map((ring) => {
              const code = `${n}${ring}`;
              const used = stops.has(code);
              const at = spot(code);
              return (
                <g key={code}>
                  <path
                    d={ring === 'A' ? sector(n, INNER, MIDDLE) : sector(n, MIDDLE, OUTER)}
                    fill={used ? 'var(--color-indigo-300, #6eb8ff)' : 'transparent'}
                    fillOpacity={used ? 0.18 : 1}
                    stroke="var(--color-gray-600, #4b5563)"
                  />
                  {!used && (
                    <text x={at.x} y={at.y + 3.5} textAnchor="middle" className="fill-gray-500 text-[10px]">
                      {code}
                    </text>
                  )}
                </g>
              );
            }),
          )}
          {preview.joins.map((join, i) => {
            const from = preview.tracks[i]?.camelot;
            const to = preview.tracks[i + 1]?.camelot;
            const relation = join.keyRelation && RELATIONS[join.keyRelation];
            if (!from || !to || !relation || from === to) return null;
            const a = spot(from);
            const b = spot(to);
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
            const colour = VERDICT_COLOUR[relation.tone];
            return (
              <g key={`${join.fromId}-${join.toId}`}>
                <title>{`${from} to ${to}: ${relation.label}`}</title>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={colour} strokeWidth="2.5" strokeDasharray={toneDash(relation.tone)} />
                <path d="M-4,-5 L5,0 L-4,5 Z" fill={colour} transform={`translate(${mid.x} ${mid.y}) rotate(${angle})`} />
              </g>
            );
          })}
          {[...stops].map(([code, order]) => {
            const at = spot(code);
            return (
              <g key={code} data-testid="key-stop">
                <title>{`${code}: ${order.map((n) => `${n}. ${names[n - 1]}`).join(', ')}`}</title>
                <circle cx={at.x} cy={at.y} r="13" fill="#6eb8ff" />
                <text x={at.x} y={at.y + 4} textAnchor="middle" fill="#071c19" className="text-[11px] font-bold">
                  {order.length > 2 ? `${order[0]}+` : order.join(',')}
                </text>
                <text x={at.x} y={at.y + 24} textAnchor="middle" className="fill-gray-100 text-[10px]">
                  {code}
                </text>
              </g>
            );
          })}
        </svg>
        <div className="min-w-0 flex-1 space-y-2">
          <ol className="flex flex-wrap items-center gap-1 text-xs">
            {preview.tracks.map((track, i) => {
              const relation = preview.joins[i]?.keyRelation;
              const info = relation ? RELATIONS[relation] : null;
              return (
                <li key={track.itemId} className="flex items-center gap-1">
                  <span className="rounded border border-gray-600 px-1.5 py-0.5 text-gray-100" title={names[i]}>
                    {i + 1} · {track.camelot ?? '?'}
                  </span>
                  {preview.joins[i] && (
                    <span style={{ color: VERDICT_COLOUR[info?.tone ?? 'unknown'] }}>
                      {info ? `${info.tone === 'clash' ? '✕' : '→'} ${info.label}` : '→ unknown'}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          <ul className="flex flex-wrap gap-3 text-xs text-gray-400" aria-label="Line key">
            {TONES.map((t) => (
              <li key={t.tone} className="flex items-center gap-1">
                <svg width="24" height="6" aria-hidden="true">
                  <line x1="0" y1="3" x2="24" y2="3" stroke={VERDICT_COLOUR[t.tone]} strokeWidth="2.5" strokeDasharray={t.dash} />
                </svg>
                {t.label}
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500">
            Neighbouring slices are a fifth apart and mix cleanly; the further a line reaches, the more the two keys pull against each other.
          </p>
        </div>
      </div>
    </div>
  );
}

export default KeyJourney;
