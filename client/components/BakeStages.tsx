import React from 'react';
import type { BakeStage } from '../../src/audio/bakeStages';

const MARK = { done: '✓', current: '▶', todo: '○' } as const;
const STATE_WORD = { done: 'done', current: 'in progress', todo: 'to come' } as const;

function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

function count(stage: BakeStage): string {
  if (stage.done == null || stage.total == null) return '';
  return stage.unit === 'time'
    ? `${clock(stage.done)} of ${clock(stage.total)}`
    : `${stage.done} of ${stage.total} tracks`;
}

function finishLine(etaAt: string | undefined): string {
  const at = etaAt ? new Date(etaAt).getTime() : NaN;
  if (!Number.isFinite(at)) return 'Finish time not known yet.';
  const minutes = Math.round((at - Date.now()) / 60_000);
  const when = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return minutes < 1 ? 'Should finish within a minute.' : `Should finish about ${when} (${minutes} min).`;
}

/** The steps of a bake: done, under way and to come, and when it should finish. */
function BakeStages({ stages, etaAt }: { stages: BakeStage[]; etaAt?: string }) {
  return (
    <div className="space-y-1">
      <ol className="space-y-1 text-sm" aria-label="Bake steps">
        {stages.map((stage) => (
          <li
            key={stage.id}
            aria-current={stage.state === 'current' ? 'step' : undefined}
            className={`flex justify-between gap-3 ${
              stage.state === 'current' ? 'text-blue-100' : stage.state === 'done' ? 'text-gray-400' : 'text-gray-500'
            }`}
          >
            <span>
              <span aria-hidden="true">{MARK[stage.state]} </span>
              {stage.label}
              <span className="sr-only">, {STATE_WORD[stage.state]}</span>
            </span>
            <span className="shrink-0 tabular-nums">{count(stage)}</span>
          </li>
        ))}
      </ol>
      <p className="text-sm text-gray-300">{finishLine(etaAt)}</p>
    </div>
  );
}

export default BakeStages;
