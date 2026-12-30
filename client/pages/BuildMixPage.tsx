/**
 * Build a mix: track-first, keyboard-first.
 *
 * The album path answers "what record is this?". This answers "what goes in the
 * set?", which is a different question and was badly served by searching albums
 * and drilling in. Rows are tracks, the genre facet filters them, and the
 * whole thing is driveable without the mouse - type, arrow, Enter.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Autocomplete,
  AutocompleteItem,
  Button,
  Chip,
  Input,
  Progress,
  Select,
  SelectItem,
  Slider,
} from '@heroui/react';
import { BackwardIcon, ForwardIcon, MagnifyingGlassIcon, PlayIcon, StopIcon } from '@heroicons/react/24/outline';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { formatRuntime } from '../formatRuntime';
import { formatSpanMs } from '../../src/audio/listenCue';
import { previewStartSeconds, SKIP_SECONDS } from '../../src/audio/trackPreview';
import { isQuestBrowser } from '../questBrowser';
import { useMixCart } from '../MixCartContext';
import MixCartPanel from '../components/MixCartPanel';
import TrackVersionsModal, { type VersionSubject } from '../components/TrackVersionsModal';
import { useSiteConfig } from '../SiteConfigContext';

type IndexedRow = {
  itemId: string;
  name: string | null;
  artist: string | null;
  album: string | null;
  albumId: string | null;
  genres: string[];
  year: number | null;
  runtimeTicks: number | null;
  playCount: number;
  favorite: boolean;
  copies: number;
  bpm: number | null;
  camelot: string | null;
  keyRelation: string | null;
};

type IndexInfo = {
  status: string;
  trackCount: number;
  builtAt: string | null;
  building?: boolean;
  scanned?: number;
};

/**
 * Put the genre being filtered on first.
 *
 * Genres come back alphabetically, and a track tagged
 * [Christmas Music, House, Pop, Pop Rock] showed its first two - so a House
 * filter looked like it was returning things that are not House. They were.
 */
function orderedGenres(genres: string[], filtered: string): string[] {
  if (!filtered) return genres;
  return [filtered, ...genres.filter((g) => g !== filtered)];
}

const PAGE_SIZE = 60;
const WHEEL_STEP_SECONDS = 5;
/** How long the wheel has to rest before the audio jumps. */
const WHEEL_SETTLE_MS = 250;

/** Each range includes its start and excludes its end, as the server reads it. */
const BPM_RANGES = [
  { key: '-90', label: 'Under 90' },
  { key: '90-105', label: '90-104' },
  { key: '105-115', label: '105-114' },
  { key: '115-123', label: '115-122' },
  { key: '123-128', label: '123-127' },
  { key: '128-133', label: '128-132' },
  { key: '133-140', label: '133-139' },
  { key: '140-160', label: '140-159' },
  { key: '160-', label: '160 and up' },
];

type KeyOption = {
  key: string;
  code: string;
  compatible: Array<{ key: string; code: string; relation: string }>;
};

/** A position in a track, as m:ss. */
function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

const TARGETS = [
  { key: '0', label: 'No target' },
  { key: '1800000', label: '30 minutes' },
  { key: '3600000', label: '1 hour' },
  { key: '7200000', label: '2 hours' },
  { key: '14400000', label: '4 hours' },
];

function BuildMixPage() {
  const { libraryId } = useParams();
  const navigate = useNavigate();
  const cart = useMixCart();

  // Search and facet live in the URL, so Back returns to the same shortlist.
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') ?? '';
  const genreParam = searchParams.get('genre') ?? '';
  const sort = searchParams.get('sort') ?? 'relevance';
  const targetMs = Number(searchParams.get('target') ?? '0') || 0;
  const bpm = searchParams.get('bpm') ?? '';
  const keyParam = searchParams.get('key') ?? '';

  const patchParams = useCallback(
    (patch: Record<string, string>) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(patch)) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          next.delete('cart');
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const [rows, setRows] = useState<IndexedRow[]>([]);
  const [total, setTotal] = useState(0);
  const [index, setIndex] = useState<IndexInfo | null>(null);
  const [genres, setGenres] = useState<Array<{ genre: string; tracks: number }>>([]);
  const [keys, setKeys] = useState<KeyOption[]>([]);
  const chosenKey = keys.find((k) => k.key === keyParam);
  // Old links may spell it differently ("house"); show the merged spelling.
  const genre =
    genres.find((g) => g.genre.toLowerCase() === genreParam.toLowerCase())?.genre ?? genreParam;
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [playing, setPlaying] = useState<IndexedRow | null>(null);
  const [position, setPosition] = useState(0);
  const [dragged, setDragged] = useState<number | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [versionsOf, setVersionsOf] = useState<VersionSubject | null>(null);
  const { albumRequestsEnabled } = useSiteConfig();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const positionRef = useRef(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  // Bumped on every new search, so a late page from the old one is dropped.
  const generation = useRef(0);
  const loadingRef = useRef(false);
  const quest = useMemo(() => isQuestBrowser(navigator.userAgent, window.location.search), []);
  const seekRef = useRef<HTMLDivElement | null>(null);
  const wheelTimer = useRef(0);
  const wheelTarget = useRef<number | null>(null);
  const wheelTravel = useRef(0);
  // Which search the rows on screen answer; the next page may only extend that one.
  const [rowsFor, setRowsFor] = useState('');

  const searchUrl = useCallback(
    (offset: number) => {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) });
      if (q) params.set('q', q);
      if (genre) params.set('genre', genre);
      if (sort !== 'relevance') params.set('sort', sort);
      if (bpm) params.set('bpm', bpm);
      if (keyParam) params.set('key', keyParam);
      return `/music/${libraryId}/search?${params}`;
    },
    [libraryId, q, genre, sort, bpm, keyParam],
  );

  useEffect(() => {
    if (!libraryId) return;
    const mine = ++generation.current;
    setBusy(true);
    setMoreError(false);
    setLoadingMore(false);
    loadingRef.current = false;
    const timer = window.setTimeout(() => {
      fetch(searchUrl(0))
        .then((response) => (response.ok ? response.json() : { tracks: [] }))
        .then((data: { tracks?: IndexedRow[]; total?: number; index?: IndexInfo }) => {
          if (mine !== generation.current) return;
          setRows(Array.isArray(data.tracks) ? data.tracks : []);
          setRowsFor(searchUrl(0));
          setTotal(typeof data.total === 'number' ? data.total : 0);
          if (data.index) setIndex(data.index);
          setCursor(0);
          // A new result set starts at its top, not wherever the old one was read to.
          const top = (listRef.current?.offsetTop ?? 0) - (headerRef.current?.offsetHeight ?? 0);
          if (window.scrollY > top) window.scrollTo({ top: Math.max(0, top) });
        })
        .catch(() => {
          if (mine !== generation.current) return;
          setRows([]);
          setTotal(0);
        })
        .finally(() => {
          if (mine === generation.current) setBusy(false);
        });
      // Short debounce only: the index answers locally, so this is about
      // coalescing keystrokes, not about protecting a slow backend.
    }, 90);
    return () => window.clearTimeout(timer);
  }, [libraryId, searchUrl]);

  const hasMore = rows.length < total;

  const loadMore = useCallback(() => {
    if (loadingRef.current) return;
    const mine = generation.current;
    loadingRef.current = true;
    setLoadingMore(true);
    setMoreError(false);
    fetch(searchUrl(rows.length))
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      })
      .then((data: { tracks?: IndexedRow[]; total?: number }) => {
        if (mine !== generation.current) return;
        const seen = new Set(rows.map((r) => r.itemId));
        const fresh = (data.tracks ?? []).filter((r) => !seen.has(r.itemId));
        setRows([...rows, ...fresh]);
        // Nothing new means the end, whatever the count said.
        setTotal(fresh.length ? (data.total ?? 0) : rows.length);
      })
      .catch(() => {
        if (mine === generation.current) setMoreError(true);
      })
      .finally(() => {
        if (mine !== generation.current) return;
        loadingRef.current = false;
        setLoadingMore(false);
      });
  }, [rows, searchUrl]);

  // Only the rows on screen are in the DOM, so a 40,000-track scroll stays light.
  const [listTop, setListTop] = useState(0);
  useLayoutEffect(() => {
    setListTop(listRef.current?.offsetTop ?? 0);
  });
  const virtualizer = useWindowVirtualizer({
    count: rows.length,
    estimateSize: () => 57,
    overscan: 10,
    scrollMargin: listTop,
    scrollPaddingStart: headerRef.current?.offsetHeight ?? 0,
    getItemKey: (i) => rows[i].itemId,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const lastShown = virtualRows.length ? virtualRows[virtualRows.length - 1].index : 0;

  useEffect(() => {
    if (rowsFor !== searchUrl(0)) return;
    if (!busy && hasMore && !moreError && lastShown >= rows.length - 15) loadMore();
  }, [busy, hasMore, moreError, lastShown, rows.length, loadMore, rowsFor, searchUrl]);

  useEffect(() => {
    if (!libraryId) return;
    fetch(`/music/${libraryId}/index/genres`)
      .then((response) => (response.ok ? response.json() : { genres: [] }))
      .then((data: { genres?: Array<{ genre: string; tracks: number }> }) =>
        setGenres(Array.isArray(data.genres) ? data.genres : []),
      )
      .catch(() => setGenres([]));
  }, [libraryId, index?.trackCount]);

  useEffect(() => {
    fetch('/music/keys')
      .then((response) => (response.ok ? response.json() : { keys: [] }))
      .then((data: { keys?: KeyOption[] }) =>
        setKeys(
          [...(data.keys ?? [])].sort(
            (a, b) => parseInt(a.code, 10) - parseInt(b.code, 10) || a.code.localeCompare(b.code),
          ),
        ),
      )
      .catch(() => setKeys([]));
  }, []);

  // While the first build runs, keep asking - it is a long job by design.
  useEffect(() => {
    if (!libraryId || !index?.building) return;
    const timer = window.setInterval(() => {
      fetch(`/music/${libraryId}/index`)
        .then((response) => (response.ok ? response.json() : null))
        .then((data: IndexInfo | null) => data && setIndex(data))
        .catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [libraryId, index?.building]);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const stop = useCallback(() => {
    window.clearTimeout(wheelTimer.current);
    wheelTarget.current = null;
    wheelTravel.current = 0;
    const audio = audioRef.current;
    audioRef.current = null;
    if (audio) {
      audio.pause();
      // Drop the source so the download, and the server's transcode, end now.
      audio.removeAttribute('src');
      audio.load();
    }
    setPlaying(null);
    setDragged(null);
  }, []);

  const playFrom = useCallback(
    (row: IndexedRow, at: number) => {
      stop();
      setPreviewError('');
      const audio = new Audio(`/tracks/${row.itemId}/preview?at=${at.toFixed(2)}`);
      // The stream begins at `at`, so the element's clock is relative to it.
      const moveTo = (seconds: number) => {
        positionRef.current = seconds;
        setPosition(seconds);
      };
      // A silent revert to the play icon is indistinguishable from a dead button,
      // which is exactly how the broken preview looked for a week. Say it failed.
      const failed = () => {
        if (audioRef.current !== audio) return;
        stop();
        setPreviewError(`Could not preview ${row.name || 'that track'}.`);
      };
      audio.addEventListener('timeupdate', () => {
        if (audioRef.current === audio) moveTo(at + audio.currentTime);
      });
      audio.addEventListener('ended', () => {
        if (audioRef.current === audio) stop();
      });
      audio.addEventListener('error', failed);
      audioRef.current = audio;
      moveTo(at);
      setPlaying(row);
      void audio.play().catch(failed);
    },
    [stop],
  );

  /** Play from the Wadsworth point, or stop if this row is already playing. */
  const preview = useCallback(
    (row: IndexedRow) => {
      if (playing?.itemId === row.itemId) stop();
      else playFrom(row, previewStartSeconds(row.runtimeTicks));
    },
    [playing, playFrom, stop],
  );

  const skip = useCallback(
    (seconds: number) => {
      if (!playing) return;
      const length = (playing.runtimeTicks || 0) / 10_000_000;
      const next = Math.max(0, positionRef.current + seconds);
      if (length && next >= length - 1) stop();
      else playFrom(playing, next);
    },
    [playing, playFrom, stop],
  );

  // Wheel over the seek bar scrubs; Shift+wheel scrubs from anywhere, leaving
  // the plain wheel to scroll the list. Each seek is a new transcode, so the
  // audio only jumps once the wheel rests. Native listener because React's is
  // passive and cannot stop the page scrolling.
  useEffect(() => {
    if (!playing?.runtimeTicks) return;
    const last = Math.floor(playing.runtimeTicks / 10_000_000) - 1;
    const onWheel = (e: WheelEvent) => {
      const overBar = seekRef.current?.contains(e.target as Node);
      if (e.ctrlKey || (!e.shiftKey && !overBar)) return;
      e.preventDefault();
      // Some browsers turn Shift+wheel into horizontal scroll. Line-mode
      // wheels report about 3 per notch, pixel-mode about 100.
      const delta = e.deltaY || e.deltaX;
      wheelTravel.current += delta / (e.deltaMode === 1 ? 3 : 100);
      const notches = Math.trunc(wheelTravel.current);
      if (!notches) return;
      wheelTravel.current -= notches;
      // Wheel up is forward, as in VLC.
      const from = wheelTarget.current ?? positionRef.current;
      const next = Math.min(last, Math.max(0, from - notches * WHEEL_STEP_SECONDS));
      wheelTarget.current = next;
      setDragged(Math.floor(next));
      window.clearTimeout(wheelTimer.current);
      wheelTimer.current = window.setTimeout(() => playFrom(playing, next), WHEEL_SETTLE_MS);
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [playing, playFrom]);

  useEffect(() => stop, [stop]);

  const addRow = useCallback(
    (row: IndexedRow) => {
      cart.add({
        itemId: row.itemId,
        name: row.name,
        artist: row.artist,
        albumId: row.albumId,
        runtimeTicks: row.runtimeTicks,
      });
    },
    [cart],
  );

  const moveCursor = (next: number) => {
    setCursor(next);
    if (next >= 0) virtualizer.scrollToIndex(next, { align: 'auto' });
  };

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveCursor(Math.min(rows.length - 1, cursor + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveCursor(Math.max(0, cursor - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = rows[cursor];
      // Ctrl/Cmd+Enter auditions instead of adding; plain Enter is the hot path.
      if (row && (e.ctrlKey || e.metaKey)) preview(row);
      else if (row) addRow(row);
    } else if (e.key === 'Escape') {
      patchParams({ q: '' });
    }
  };

  const remainingMs = targetMs ? targetMs - cart.totalMs : 0;
  const fits = useMemo(
    () => (remainingMs > 0 ? rows.filter((r) => (r.runtimeTicks || 0) / 10_000 <= remainingMs).length : 0),
    [rows, remainingMs],
  );

  return (
    <div className="p-4 sm:p-8 max-w-7xl mx-auto">
      <Button variant="ghost" className="mb-4" onPress={() => navigate(`/listen/${libraryId}`)}>
        ← Albums
      </Button>
      <h1 className="text-2xl sm:text-3xl font-bold mb-1">Build a mix</h1>
      <p className="text-sm text-gray-400 mb-4">
        Type to find tracks, not albums. Arrow keys move, Enter adds, Ctrl+Enter auditions from
        30% in. While a track plays, its button skips {SKIP_SECONDS} seconds.
        {!quest && ' Scroll over the seek bar, or Shift + scroll anywhere, to scrub.'}
      </p>

      {index?.building && (
        <div className="mb-4 rounded border border-blue-900 bg-blue-950/40 p-3">
          <p className="text-sm text-blue-200">
            Indexing this library — {index.scanned ?? 0} tracks scanned. Search gets fast once this
            finishes, and it only happens again when you ask.
          </p>
          <Progress aria-label="Indexing" isIndeterminate className="mt-2" size="sm" />
        </div>
      )}

      <div className="flex flex-col gap-4 lg:flex-row">
        {/* Facet column: 828 genres needs typing, not a dropdown. */}
        <aside className="w-full shrink-0 lg:w-64">
          <Autocomplete
            label="Genre"
            placeholder="Any genre"
            aria-label="Filter by genre"
            defaultItems={genres}
            selectedKey={genre || null}
            onSelectionChange={(key) => patchParams({ genre: key ? String(key) : '' })}
            allowsCustomValue={false}
          >
            {(item: { genre: string; tracks: number }) => (
              <AutocompleteItem key={item.genre} textValue={item.genre}>
                {item.genre}
                <span className="ml-2 text-xs text-gray-500">{item.tracks}</span>
              </AutocompleteItem>
            )}
          </Autocomplete>

          <Select
            label="BPM"
            placeholder="Any tempo"
            className="mt-3"
            selectionMode="multiple"
            selectedKeys={new Set(bpm ? bpm.split(',') : [])}
            onSelectionChange={(picked) =>
              patchParams({
                bpm: BPM_RANGES.map((r) => r.key)
                  .filter((key) => Array.from(picked).includes(key))
                  .join(','),
              })
            }
          >
            {BPM_RANGES.map((range) => (
              <SelectItem key={range.key}>{range.label}</SelectItem>
            ))}
          </Select>

          <Select
            label="Key"
            placeholder="Any key"
            className="mt-3"
            selectedKeys={new Set(chosenKey ? [chosenKey.key] : [])}
            onSelectionChange={(picked) => patchParams({ key: String(Array.from(picked)[0] || '') })}
          >
            {keys.map((k) => (
              <SelectItem key={k.key} textValue={`${k.code} ${k.key}`}>
                {k.code} · {k.key}
              </SelectItem>
            ))}
          </Select>
          {chosenKey && (
            <p className="mt-2 text-xs text-gray-400" data-testid="key-matches">
              Showing keys that mix with {chosenKey.code}:{' '}
              {chosenKey.compatible.map((c) => `${c.code} ${c.key} (${c.relation})`).join(', ')}
            </p>
          )}
          {(bpm || chosenKey) && (
            <p className="mt-2 text-xs text-gray-500">
              Only analysed tracks can match tempo or key; the rest are hidden.
            </p>
          )}

          <Select
            label="Order"
            className="mt-3"
            selectedKeys={new Set([sort])}
            onSelectionChange={(keys) => patchParams({ sort: String(Array.from(keys)[0] || '') })}
          >
            <SelectItem key="relevance">Best match</SelectItem>
            <SelectItem key="played">Most played</SelectItem>
            <SelectItem key="recent">Recently added</SelectItem>
          </Select>

          <Select
            label="Target length"
            className="mt-3"
            selectedKeys={new Set([String(targetMs)])}
            onSelectionChange={(keys) => patchParams({ target: String(Array.from(keys)[0] || '') })}
          >
            {TARGETS.map((t) => (
              <SelectItem key={t.key}>{t.label}</SelectItem>
            ))}
          </Select>

          {targetMs > 0 && (
            <p className="mt-2 text-sm text-gray-300" data-testid="slot-budget">
              {formatSpanMs(cart.totalMs)} of {formatSpanMs(targetMs)}
              {remainingMs > 0 ? (
                <>
                  {' · '}
                  {formatSpanMs(remainingMs)} left, {fits} of these fit
                </>
              ) : (
                <span className="text-amber-300"> · full</span>
              )}
            </p>
          )}

          {index && !index.building && (
            <p className="mt-4 text-xs text-gray-500">
              {index.trackCount} tracks indexed.{' '}
              <button
                type="button"
                className="underline"
                onClick={() => {
                  void fetch(`/music/${libraryId}/index`, { method: 'POST' })
                    .then((r) => (r.ok ? r.json() : null))
                    .then((d: IndexInfo | null) => d && setIndex({ ...d, building: true }));
                }}
              >
                Rescan
              </button>
            </p>
          )}
        </aside>

        <div className="min-w-0 flex-1">
          <div ref={headerRef} className="sticky top-0 z-30 bg-background py-2">
          <Input
            ref={searchRef}
            type="search"
            aria-label="Search tracks"
            placeholder="Track, artist or album…"
            value={q}
            onChange={(e) => patchParams({ q: e.target.value })}
            onKeyDown={onSearchKey}
            startContent={<MagnifyingGlassIcon className="w-4 h-4" />}
          />
          <p className="mt-2 text-sm text-gray-400">
            {busy
              ? 'Searching…'
              : hasMore
                ? `${rows.length.toLocaleString()} of ${total.toLocaleString()} tracks, scroll for more`
                : `${rows.length.toLocaleString()} ${rows.length === 1 ? 'track' : 'tracks'}`}
            {genre ? ` in ${genre}` : ''}
          </p>
          {playing && (
            <div className="mt-2 flex items-center gap-3 text-sm" data-testid="now-playing">
              <Button isIconOnly size={quest ? 'lg' : 'sm'} variant="flat" aria-label="Stop" onPress={stop}>
                <StopIcon className={quest ? 'w-6 h-6' : 'w-4 h-4'} />
              </Button>
              <Button
                isIconOnly
                size={quest ? 'lg' : 'sm'}
                variant="flat"
                aria-label={`Back ${SKIP_SECONDS} seconds`}
                onPress={() => skip(-SKIP_SECONDS)}
              >
                <BackwardIcon className={quest ? 'w-6 h-6' : 'w-4 h-4'} />
              </Button>
              <Button
                isIconOnly
                size={quest ? 'lg' : 'sm'}
                variant="flat"
                aria-label={`Forward ${SKIP_SECONDS} seconds`}
                onPress={() => skip(SKIP_SECONDS)}
              >
                <ForwardIcon className={quest ? 'w-6 h-6' : 'w-4 h-4'} />
              </Button>
              <span className="w-1/3 min-w-0 truncate">
                {[playing.name || 'Untitled', playing.artist].filter(Boolean).join(' · ')}
              </span>
              <span className="w-10 text-right tabular-nums text-gray-400">
                {clock(dragged ?? position)}
              </span>
              {playing.runtimeTicks ? (
                <div ref={seekRef} className={`flex flex-1 items-center ${quest ? 'h-14' : 'h-8'}`}>
                <Slider
                  aria-label="Seek"
                  size={quest ? 'lg' : 'sm'}
                  className="flex-1"
                  minValue={0}
                  maxValue={Math.floor(playing.runtimeTicks / 10_000_000)}
                  step={1}
                  value={dragged ?? Math.min(Math.floor(position), Math.floor(playing.runtimeTicks / 10_000_000))}
                  onChange={(v) => setDragged(Array.isArray(v) ? v[0] : v)}
                  onChangeEnd={(v) => playFrom(playing, Array.isArray(v) ? v[0] : v)}
                />
                </div>
              ) : (
                <span className="flex-1" />
              )}
              <span className="w-10 tabular-nums text-gray-400">
                {formatRuntime(playing.runtimeTicks)}
              </span>
            </div>
          )}
          {previewError && (
            <p className="mt-1 text-sm text-amber-300" role="alert" data-testid="preview-error">
              {previewError}
            </p>
          )}

          </div>

          <ul ref={listRef} className="relative mt-1" style={{ height: virtualizer.getTotalSize() }}>
            {virtualRows.map((item) => {
              const i = item.index;
              const row = rows[i];
              const isPlaying = playing?.itemId === row.itemId;
              return (
                <li
                  key={item.key}
                  data-index={i}
                  ref={virtualizer.measureElement}
                  className={`absolute left-0 top-0 flex w-full items-center gap-3 border-b border-gray-800 py-2 text-sm ${
                    i === cursor ? 'bg-gray-800/70' : ''
                  }`}
                  style={{ transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)` }}
                  onMouseEnter={() => setCursor(i)}
                >
                  <Button
                    isIconOnly
                    size={quest ? 'lg' : 'sm'}
                    variant={isPlaying ? 'flat' : 'light'}
                    aria-label={
                      isPlaying
                        ? `Skip ${SKIP_SECONDS} seconds`
                        : `Audition ${row.name || 'track'}`
                    }
                    onPress={() => (isPlaying ? skip(SKIP_SECONDS) : preview(row))}
                  >
                    {isPlaying ? (
                      <ForwardIcon className={quest ? 'w-6 h-6' : 'w-4 h-4'} />
                    ) : (
                      <PlayIcon className={quest ? 'w-6 h-6' : 'w-4 h-4'} />
                    )}
                  </Button>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {row.name || 'Untitled'}
                      {row.favorite && <span className="ml-2 text-amber-300" title="Favourite">★</span>}
                      {row.copies > 1 && (
                        <span className="ml-2 text-xs text-gray-500">{row.copies} copies</span>
                      )}
                    </span>
                    {/* No room for columns on a phone. */}
                    <span className="block truncate text-xs text-gray-400 sm:hidden">
                      {[row.bpm ? `${Math.round(row.bpm)} BPM` : null, row.camelot, row.keyRelation]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <span className="block truncate text-xs text-gray-500">
                      {[row.artist, row.album, row.year, row.playCount ? `played ${row.playCount}x` : null]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span className="hidden shrink-0 gap-1 sm:flex">
                    {orderedGenres(row.genres, genre).slice(0, 2).map((g) => (
                      <Chip
                        key={g}
                        size="sm"
                        variant="flat"
                        className="cursor-pointer"
                        onClick={() => patchParams({ genre: g })}
                      >
                        {g}
                      </Chip>
                    ))}
                  </span>
                  <span
                    className="hidden w-14 shrink-0 text-right tabular-nums text-gray-400 sm:block"
                    title="Beats per minute"
                  >
                    {row.bpm ? Math.round(row.bpm) : '-'}
                    <span className="block text-xs text-gray-600">BPM</span>
                  </span>
                  <span
                    className="hidden w-16 shrink-0 text-right text-gray-400 sm:block"
                    title="Key, in Camelot wheel notation"
                  >
                    {row.camelot ?? '-'}
                    <span className="block text-xs text-gray-600">{row.keyRelation ?? 'key'}</span>
                  </span>
                  <span className="w-12 shrink-0 text-right text-gray-400">
                    {formatRuntime(row.runtimeTicks)}
                  </span>
                  {albumRequestsEnabled && row.name && row.artist && Boolean(row.runtimeTicks) && (
                    <Button
                      size="sm"
                      variant="light"
                      className="shrink-0 text-gray-400"
                      aria-label={`Find a longer version of ${row.name}`}
                      onPress={() =>
                        setVersionsOf({
                          name: row.name!,
                          artist: row.artist!,
                          runtimeTicks: row.runtimeTicks!,
                        })
                      }
                    >
                      Longer
                    </Button>
                  )}
                  <Button
                    size={quest ? 'lg' : 'sm'}
                    variant="light"
                    className="shrink-0"
                    isDisabled={cart.has(row.itemId) || cart.isFull}
                    onPress={() => addRow(row)}
                  >
                    {cart.has(row.itemId) ? 'In cart' : 'Add'}
                  </Button>
                </li>
              );
            })}
          </ul>

          {loadingMore && <p className="py-3 text-center text-sm text-gray-500">Loading more…</p>}
          {moreError && (
            <p className="py-3 text-center text-sm text-amber-300" role="alert">
              Could not load more.{' '}
              <button type="button" className="underline" onClick={loadMore}>
                Retry
              </button>
            </p>
          )}

          {!busy && rows.length === 0 && index && !index.building && (
            <p className="py-10 text-center text-gray-400">
              {q || genre || bpm || keyParam ? 'Nothing matches that.' : 'Start typing to find tracks.'}
            </p>
          )}
        </div>
      </div>

      <MixCartPanel />
      <TrackVersionsModal
        libraryId={libraryId || ''}
        track={versionsOf}
        onClose={() => setVersionsOf(null)}
      />
    </div>
  );
}

export default BuildMixPage;
