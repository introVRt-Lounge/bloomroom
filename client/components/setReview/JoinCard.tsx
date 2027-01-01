import React, { useState } from 'react';
import { Button, Tooltip } from '@heroui/react';
import {
  AdjustmentsHorizontalIcon,
  ArrowUturnLeftIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
  MusicalNoteIcon,
  QuestionMarkCircleIcon,
} from '@heroicons/react/24/outline';
import { formatOffsetMs } from '../../../src/audio/listenCue';
import type { PreviewJoin, PreviewTrack } from '../../../src/audio/setPreview';
import { sectionName, VERDICT_COLOUR } from './format';

const TECHNIQUE = {
  blend: 'Blend',
  'short-blend': 'Short blend',
  loop: 'Looped bar',
  echo: 'Echo out',
  cut: 'Clean cut',
};

function place(ms: number, section: string | null): string {
  return section ? `${sectionName(section)} (${formatOffsetMs(ms)})` : formatOffsetMs(ms);
}

/** One glance: good, made to work, still rough, or not known. */
function state(join: PreviewJoin) {
  if (join.verdict === 'unknown') return { Icon: QuestionMarkCircleIcon, word: 'Not analysed yet' };
  if (join.verdict === 'clash') return { Icon: ExclamationTriangleIcon, word: 'Rough join' };
  if (join.technique && join.technique !== 'blend') {
    return { Icon: AdjustmentsHorizontalIcon, word: TECHNIQUE[join.technique] };
  }
  return { Icon: CheckCircleIcon, word: 'Good join' };
}

/** What happens between two tracks, from the plan the bake will run. */
function JoinCard({ join, from, to, shifted, onUndoShift, children }: {
  join: PreviewJoin;
  from: PreviewTrack;
  to: PreviewTrack;
  /** This join was key shifted to make it work. */
  shifted?: boolean;
  onUndoShift: () => void;
  /** The audition control. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { Icon, word } = state(join);
  const colour = VERDICT_COLOUR[join.verdict];
  const toggle = () => setOpen((was) => !was);
  const details = [
    join.summary,
    join.techniqueWhy,
    ...join.warnings,
    join.keyRelation ? `Keys ${join.fromCamelot} → ${join.toCamelot}.` : null,
    join.toSourceBpm && join.toBpm
      ? join.stretchPct === 0
        ? `${join.toBpm} BPM, speed untouched.`
        : `${join.toSourceBpm} → ${join.toBpm} BPM.`
      : null,
    join.verdict === 'cut' || join.technique === 'cut'
      ? null
      : `Overlaps ${join.overlapBeats ? `${join.overlapBeats} beats, ` : ''}${Math.round(join.overlapMs / 1000)}s${join.bassSwap ? ', bass swaps halfway' : ''}.`,
    `Leaves at ${place(from.cueOutMs - join.overlapMs * from.tempoRatio, from.leaveSection)}, enters at ${place(to.cueInMs, to.enterSection)}.`,
  ].filter(Boolean) as string[];

  return (
    <div className="flex flex-wrap items-center gap-1 sm:ml-6" data-testid="join-card">
      <Tooltip content={join.summary}>
        <Button isIconOnly size="sm" variant="light" aria-label={`${word}: details`} aria-expanded={open} onPress={toggle}>
          <Icon className="h-5 w-5" style={{ color: colour }} />
        </Button>
      </Tooltip>
      {shifted && (
        <Tooltip content="Key moved one semitone to stop a clash">
          <Button isIconOnly size="sm" variant="light" aria-label="Key shifted: details" aria-expanded={open} onPress={toggle}>
            <MusicalNoteIcon className="h-4 w-4 text-sky-300" />
          </Button>
        </Tooltip>
      )}
      {children}
      {open && (
        <div className="basis-full pb-1 pl-2 text-sm text-gray-300" data-testid="join-details">
          {details.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {shifted && (
            <p className="flex items-center gap-2">
              Key moved one semitone.
              <Tooltip content="Undo the key shift">
                <Button isIconOnly size="sm" variant="light" aria-label="Undo the key shift" onPress={onUndoShift}>
                  <ArrowUturnLeftIcon className="h-4 w-4" />
                </Button>
              </Tooltip>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default JoinCard;
