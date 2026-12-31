import React from 'react';
import { Button } from '@heroui/react';
import { formatOffsetMs } from '../../../src/audio/listenCue';
import type { PreviewJoin, PreviewTrack } from '../../../src/audio/setPreview';
import { sectionName, VERDICT_COLOUR } from './format';

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] uppercase tracking-wider text-gray-500">{label}</dt>
      <dd className="text-sm text-gray-100">{value}</dd>
    </div>
  );
}

const TECHNIQUE = {
  blend: 'Blend',
  'short-blend': 'Short blend',
  loop: 'Looped bar',
  echo: 'Echo out',
  cut: 'Clean cut',
};

/** Judged by ear (#404): usable, but the listener should know before recording. */
const NOT_RECOMMENDED: ReadonlyArray<keyof typeof TECHNIQUE> = ['loop', 'echo'];

function place(ms: number, section: string | null): string {
  return section ? `${sectionName(section)} (${formatOffsetMs(ms)})` : formatOffsetMs(ms);
}

/** What happens between two tracks, from the plan the bake will run. */
function JoinCard({ join, from, to, onSwap, onKeyShift, onRemove, onBetterSpot, onBridge, onShiftJoin, joinShifted, children }: {
  join: PreviewJoin;
  from: PreviewTrack;
  to: PreviewTrack;
  onSwap: () => void;
  /** Absent when key shift is already on or this mix style cannot shift. */
  onKeyShift?: () => void;
  onRemove: (itemId: string) => void;
  /** Absent when there is nowhere else for either track to go. */
  onBetterSpot?: () => void;
  /** Absent when the cart cannot take another track. */
  onBridge?: () => void;
  /** Key shift for this join alone; absent when the style or the mix-wide switch rules it out. */
  onShiftJoin?: () => void;
  joinShifted?: boolean;
  /** The audition controls. */
  children?: React.ReactNode;
}) {
  const colour = VERDICT_COLOUR[join.verdict];
  const stretch =
    join.stretchPct === 0 ? 'tempo untouched' : `${join.stretchPct > 0 ? '+' : ''}${join.stretchPct}% speed`;
  const relation = {
    same: 'same key',
    relative: 'relative major/minor',
    adjacent: 'neighbours',
    diagonal: 'diagonal move',
    boost: 'energy lift',
    clash: 'clash',
  };
  const risky = join.verdict === 'clash';

  return (
    <div
      className="my-1 rounded border border-gray-700 bg-black/30 px-1.5 py-3 sm:ml-6 sm:px-3"
      style={{ borderLeft: `4px solid ${colour}` }}
      data-testid="join-card"
    >
      <p className="text-sm font-semibold" style={{ color: colour }}>
        {join.summary}
      </p>
      {join.technique && (
        <p
          className={`mt-1 text-sm ${join.technique === 'blend' ? 'text-gray-400' : 'text-amber-300'}`}
          data-testid="join-technique"
        >
          <span className="font-semibold">
            {join.technique === 'blend' ? '' : NOT_RECOMMENDED.includes(join.technique) ? 'Not recommended: ' : 'Compromise: '}
            {TECHNIQUE[join.technique]}.
          </span>{' '}
          {join.techniqueWhy}
          {NOT_RECOMMENDED.includes(join.technique) && ' You can still use it.'}
        </p>
      )}
      {join.verdict !== 'cut' && (
        <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
          <Fact
            label="Keys"
            value={
              join.keyRelation
                ? `${join.fromCamelot} → ${join.toCamelot}, ${relation[join.keyRelation]}${
                    to.keyShift ? ` (shifted ${to.keyShift > 0 ? '+1' : '-1'} semitone)` : ''
                  }`
                : 'not known'
            }
          />
          <Fact
            label="Incoming tempo"
            value={
              join.toSourceBpm && join.toBpm
                ? join.stretchPct === 0
                  ? `${join.toBpm} BPM, ${stretch}`
                  : `${join.toSourceBpm} → ${join.toBpm} BPM (${stretch})`
                : 'not known'
            }
          />
          <Fact
            label="Overlap"
            value={
              join.technique === 'cut'
                ? 'none'
                : `${join.overlapBeats ? `${join.overlapBeats} beats, ` : ''}${Math.round(join.overlapMs / 1000)}s`
            }
          />
          <Fact
            label="Bass"
            value={
              join.bassSwap
                ? 'swaps halfway'
                : join.technique === 'echo' || join.technique === 'cut'
                  ? 'no fade: the next track enters at full level'
                  : 'both fade together'
            }
          />
          <Fact label="Leaves" value={place(from.cueOutMs - join.overlapMs * from.tempoRatio, from.leaveSection)} />
          <Fact label="Enters" value={place(to.cueInMs, to.enterSection)} />
        </dl>
      )}
      {join.warnings.map((warning) => (
        <p key={warning} className="mt-2 text-sm text-amber-300">
          {warning}
        </p>
      ))}
      {children}
      {onShiftJoin && (joinShifted || join.keyRelation === 'clash') && (
        <Button className="mr-2 mt-2" size="sm" variant="flat" onPress={onShiftJoin}>
          {joinShifted ? 'Undo key shift for this join' : 'Key shift this join only'}
        </Button>
      )}
      {joinShifted && !to.keyShift && (
        <p className="mt-1 text-sm text-amber-300">One semitone does not fix these keys without breaking the next join.</p>
      )}
      {onBetterSpot && (join.verdict === 'clash' || join.verdict === 'workable') && (
        <Button className="mr-2 mt-2" size="sm" variant="flat" onPress={onBetterSpot}>
          Find a better spot
        </Button>
      )}
      {onBridge && (join.verdict === 'clash' || join.verdict === 'workable') && (
        <Button className="mr-2 mt-2" size="sm" variant="flat" onPress={onBridge}>
          Add a bridge song
        </Button>
      )}
      {risky && (
        <div className="mt-2 flex flex-wrap gap-2">
          {onKeyShift && join.keyRelation === 'clash' && (
            <Button size="sm" variant="flat" onPress={onKeyShift}>
              Key shift the whole mix
            </Button>
          )}
          <Button size="sm" variant="flat" onPress={onSwap}>
            Play these two the other way round
          </Button>
          <Button size="sm" variant="flat" onPress={() => onRemove(from.itemId)}>
            Remove {from.name || 'the first'}
          </Button>
          <Button size="sm" variant="flat" onPress={() => onRemove(to.itemId)}>
            Remove {to.name || 'the second'}
          </Button>
        </div>
      )}
    </div>
  );
}

export default JoinCard;
