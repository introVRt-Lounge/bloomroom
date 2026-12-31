import React, { useSyncExternalStore } from 'react';
import { Button, Slider } from '@heroui/react';
import { SpeakerWaveIcon, SpeakerXMarkIcon } from '@heroicons/react/24/outline';
import { playback, setPlayback, subscribePlayback } from '../playbackVolume';

/** Mute and a slider big enough to hit with a controller. */
function VolumeControl({ className = '' }: { className?: string }) {
  const { level, muted } = useSyncExternalStore(subscribePlayback, playback);
  return (
    <div className={`flex w-full max-w-md items-center gap-3 ${className}`} data-testid="volume-control">
      <Button
        isIconOnly
        size="lg"
        variant={muted ? 'solid' : 'flat'}
        color={muted ? 'danger' : 'default'}
        aria-label={muted ? 'Unmute playback' : 'Mute playback'}
        aria-pressed={muted}
        onPress={() => setPlayback({ muted: !muted })}
      >
        {muted ? <SpeakerXMarkIcon className="h-6 w-6" /> : <SpeakerWaveIcon className="h-6 w-6" />}
      </Button>
      <div className="flex h-14 flex-1 items-center">
        <Slider color="secondary"
          aria-label="Playback volume"
          size="lg"
          minValue={0}
          maxValue={100}
          step={5}
          value={Math.round(level * 100)}
          onChange={(v) => setPlayback({ level: (Array.isArray(v) ? v[0] : v) / 100, muted: false })}
        />
      </div>
      <span className="w-12 text-right text-sm tabular-nums text-gray-300">
        {muted ? 'Off' : `${Math.round(level * 100)}%`}
      </span>
    </div>
  );
}

export default VolumeControl;
