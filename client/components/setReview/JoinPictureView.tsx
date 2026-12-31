import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@heroui/react';
import { PauseIcon, PlayIcon } from '@heroicons/react/24/solid';
import type { JoinPicture, PictureDeck } from '../../../src/audio/joinPicture';
import { sectionColour, sectionName, trackTitle } from './format';

/** Low, mid, high: one hue per deck, deep to pale, so decks never blur together. */
const DECK_COLOURS = [
  ['#2a6fd0', '#6da7ec', '#cde2fb'],
  ['#c24a1b', '#ec8a5f', '#ffd9c7'],
];
const SECTION_H = 16;

/** Each pixel column's low, mid and high peaks, after the mixer's gains. */
function bandColumns(deck: PictureDeck, pxPerMs: number, count: number): number[][] {
  const { data, channels, length, samples_per_pixel: per, sample_rate: rate } = deck.waveform;
  const stepMs = (per / rate) * 1000;
  return Array.from({ length: count }, (_, column) => {
    const first = Math.floor(column / pxPerMs / stepMs);
    const last = Math.min(length, Math.max(first + 1, Math.floor((column + 1) / pxPerMs / stepMs)));
    return Array.from({ length: channels }, (__, band) => {
      let peak = 0;
      for (let point = first; point < last; point += 1) {
        const at = (point * channels + band) * 2;
        const gain = band === 0 ? deck.bass[point] : deck.level[point];
        peak = Math.max(peak, Math.max(-data[at], data[at + 1]) * gain);
      }
      return peak;
    });
  });
}

function draw(canvas: HTMLCanvasElement, picture: JoinPicture) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const context = canvas.getContext('2d');
  if (!context || !width || !height) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  context.setTransform(scale, 0, 0, scale, 0, 0);

  const x = (ms: number) => (width * ms) / picture.durationMs;
  const axis = height / 2;
  const lane = axis - SECTION_H - 2;
  const vline = (at: number, from: number, to: number, colour: string, thick = 1) => {
    context.fillStyle = colour;
    context.fillRect(at - thick / 2, Math.min(from, to), thick, Math.abs(to - from));
  };

  context.fillStyle = 'rgba(255,255,255,0.07)';
  context.fillRect(x(picture.overlap.startMs), 0, x(picture.overlap.endMs) - x(picture.overlap.startMs), height);

  const decks = picture.decks.map((deck) => ({ deck, columns: bandColumns(deck, x(1), Math.ceil(x(deck.lengthMs))) }));
  // One scale for both decks, so the louder one looks louder.
  const loudest = Math.max(1, ...decks.flatMap((d) => d.columns.map(([low, mid, high]) => low + mid + high)));

  decks.forEach(({ deck, columns }, i) => {
    // The outgoing track stands on the axis, the incoming one hangs from it.
    const up = i === 0 ? -1 : 1;
    const stepMs = (deck.waveform.samples_per_pixel / deck.waveform.sample_rate) * 1000;
    // Stacked outwards from the axis: bass first, so the swap moves at the middle.
    columns.forEach((bands, column) => {
      let from = axis;
      bands.forEach((peak, band) => {
        const size = (peak / loudest) * lane;
        context.fillStyle = DECK_COLOURS[i][band];
        context.fillRect(x(deck.offsetMs) + column, up < 0 ? from - size : from, 1, size);
        from += up * size;
      });
    });

    for (const beat of deck.beatsMs) vline(x(beat), axis, axis + up * 7, 'rgba(255,255,255,0.65)');
    for (const bar of deck.downbeatsMs) {
      vline(x(bar), axis, axis + up * lane, 'rgba(255,255,255,0.22)');
      vline(x(bar), axis, axis + up * 13, '#ffffff', 2);
    }

    const curve = (gains: number[], dash: number[], colour: string) => {
      context.beginPath();
      context.setLineDash(dash);
      context.strokeStyle = colour;
      context.lineWidth = 2;
      gains.forEach((gain, point) => {
        const at = x(deck.offsetMs + (point + 0.5) * stepMs);
        const y = axis + up * gain * (lane - 2);
        if (point) context.lineTo(at, y);
        else context.moveTo(at, y);
      });
      context.stroke();
      context.setLineDash([]);
    };
    curve(deck.level, [], '#ffffff');
    if (picture.bassSwapMs != null) curve(deck.bass, [5, 4], '#facc15');

    const top = i === 0 ? 0 : height - SECTION_H;
    context.font = '11px system-ui, sans-serif';
    context.textBaseline = 'middle';
    for (const section of deck.sections) {
      const from = x(section.startMs);
      const wide = x(section.endMs) - from;
      context.fillStyle = sectionColour(section.label);
      context.fillRect(from, top, Math.max(0, wide - 2), SECTION_H);
      context.save();
      context.beginPath();
      context.rect(from, top, Math.max(0, wide - 2), SECTION_H);
      context.clip();
      context.fillStyle = '#ffffff';
      context.fillText(sectionName(section.label), from + 3, top + SECTION_H / 2 + 0.5);
      context.restore();
    }
  });

  vline(width / 2, axis, axis, '#000000');
  context.fillStyle = 'rgba(255,255,255,0.5)';
  context.fillRect(0, axis - 0.5, width, 1);
  if (picture.bassSwapMs != null) vline(x(picture.bassSwapMs), 0, height, '#facc15', 2);
}

function deckFacts(deck: PictureDeck): string {
  const stretch = Math.round((deck.tempoRatio - 1) * 1000) / 10;
  return [
    deck.bpm ? `${Math.round(deck.bpm * 10) / 10} BPM` : null,
    stretch ? `${stretch > 0 ? 'sped up' : 'slowed'} ${Math.abs(stretch)}%` : null,
    deck.keyShift ? `pitch ${deck.keyShift > 0 ? '+' : ''}${deck.keyShift}` : null,
    deck.camelot,
  ]
    .filter(Boolean)
    .join(' · ');
}

function DeckName({ deck, index }: { deck: PictureDeck; index: number }) {
  return (
    <p className="flex min-w-0 items-center gap-2 text-xs">
      <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: DECK_COLOURS[index][1] }} />
      <span className="truncate text-gray-100">
        {index === 0 ? 'Out: ' : 'In: '}
        {trackTitle(deck)}
      </span>
      <span className="shrink-0 text-gray-400">{deckFacts(deck)}</span>
    </p>
  );
}

const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** The join on one timeline, which is also the player for `audio`. */
function JoinPictureView({ picture, audio }: {
  picture: JoinPicture;
  audio: React.RefObject<HTMLAudioElement | null>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  /** The pointer that is down, and whether it is scrubbing yet. */
  const press = useRef<{ x: number; y: number; scrubbing: boolean } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [second, setSecond] = useState(0);
  const [now, setNow] = useState('');
  const length = picture.durationMs / 1000;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    draw(canvas, picture);
    const observer = new ResizeObserver(() => draw(canvas, picture));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [picture]);

  useEffect(() => {
    let frame = 0;
    const follow = () => {
      const ms = (audio.current?.currentTime ?? 0) * 1000;
      if (headRef.current) headRef.current.style.left = `${Math.min(100, (100 * ms) / picture.durationMs)}%`;
      const { startMs, endMs } = picture.overlap;
      setPlaying(Boolean(audio.current && !audio.current.paused && !audio.current.ended));
      setSecond(Math.floor(ms / 1000));
      setNow(ms < startMs ? 'Outgoing track alone' : ms < endMs ? 'Both playing' : 'Incoming track alone');
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [picture, audio]);

  const toggle = () => {
    const player = audio.current;
    if (!player) return;
    // A refused play leaves it paused, and the button says so.
    if (player.paused) void player.play().catch(() => undefined);
    else player.pause();
  };

  const seekTo = (seconds: number) => {
    if (audio.current) audio.current.currentTime = Math.min(length, Math.max(0, seconds));
  };

  const seekAt = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    seekTo(((event.clientX - box.left) / box.width) * length);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const at = audio.current?.currentTime ?? 0;
    const to: Record<string, number> = {
      ArrowLeft: at - 1,
      ArrowDown: at - 1,
      ArrowRight: at + 1,
      ArrowUp: at + 1,
      PageDown: at - 5,
      PageUp: at + 5,
      Home: 0,
      End: length,
    };
    if (event.key === ' ' || event.key === 'Enter') toggle();
    else if (event.key in to) seekTo(to[event.key]);
    else return;
    event.preventDefault();
  };

  return (
    <figure className="mt-2 rounded border border-gray-700 bg-[#0b0f1a] p-1 sm:p-2" data-testid="join-picture">
      <DeckName deck={picture.decks[0]} index={0} />
      {/* pan-y: a swipe up or down still scrolls the page on a touch screen. */}
      <div
        className="relative my-1 cursor-pointer touch-pan-y select-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#5EEAB0]"
        role="slider"
        tabIndex={0}
        aria-label="Position in the join. Space plays or pauses."
        aria-valuemin={0}
        aria-valuemax={Math.round(length)}
        aria-valuenow={second}
        aria-valuetext={`${mmss(second)} of ${mmss(length)}, ${now}`}
        data-testid="join-seek"
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          // A finger may be starting a scroll: wait for it to lift or slide sideways.
          const scrubbing = e.pointerType !== 'touch';
          press.current = { x: e.clientX, y: e.clientY, scrubbing };
          if (scrubbing) seekAt(e);
        }}
        onPointerMove={(e) => {
          const down = press.current;
          if (!down) return;
          const across = Math.abs(e.clientX - down.x);
          down.scrubbing ||= across > 12 && across > 2 * Math.abs(e.clientY - down.y);
          if (down.scrubbing) seekAt(e);
        }}
        onPointerUp={(e) => {
          if (press.current) seekAt(e);
          press.current = null;
        }}
        onPointerCancel={() => {
          press.current = null;
        }}
      >
        <canvas
          ref={canvasRef}
          className="block h-64 w-full sm:h-80"
          role="img"
          aria-label={`Waveforms of the join: ${trackTitle(picture.decks[0])} hands over to ${trackTitle(picture.decks[1])} over ${Math.round((picture.overlap.endMs - picture.overlap.startMs) / 1000)} seconds`}
        />
        <div
          ref={headRef}
          data-testid="join-playhead"
          className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[#5EEAB0] shadow-[0_0_6px_#5EEAB0]"
        />
      </div>
      <DeckName deck={picture.decks[1]} index={1} />
      <div className="mt-1 flex items-center gap-3">
        <Button
          isIconOnly
          radius="full"
          color="primary"
          aria-label={playing ? 'Pause' : 'Play'}
          onPress={toggle}
        >
          {playing ? <PauseIcon className="h-5 w-5" /> : <PlayIcon className="h-5 w-5" />}
        </Button>
        <span className="font-mono text-sm text-gray-100">
          {mmss(second)} / {mmss(length)}
        </span>
        <span className="text-xs font-semibold text-gray-100">{now}</span>
      </div>
      <figcaption className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px] text-gray-400">
        <span>From the centre out: bass, middle, treble</span>
        <span>White line: level</span>
        {picture.bassSwapMs != null && <span className="text-yellow-300">Yellow: bass level and swap</span>}
        <span>Ticks: beats, tall ones bars</span>
      </figcaption>
    </figure>
  );
}

export default JoinPictureView;
