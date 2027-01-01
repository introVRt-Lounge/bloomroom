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
  Button,
  Input,
  Progress,
  Select,
  SelectItem,
  Slider,
  Spinner,
} from '@heroui/react';
import { BackwardIcon, ForwardIcon, MagnifyingGlassIcon, StopIcon } from '@heroicons/react/24/outline';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { formatRuntime } from '../formatRuntime';
import { formatSpanMs } from '../../src/audio/listenCue';
import { previewStartSeconds, SKIP_SECONDS } from '../../src/audio/trackPreview';
import type { SectionMark } from '../../src/audio/sectionMarks';
import { isQuestBrowser } from '../questBrowser';
import { useMixCart, type MixCartTrack } from '../MixCartContext';
import GenrePicker, { fetchGenres, type GenreCount } from '../components/GenrePicker';
import SongRow, { type CartState, type IndexedRow } from '../components/SongRow';
import MixCartPanel, { storedStyle } from '../components/MixCartPanel';
import { mixOptions } from '../components/setReview/useSetPreview';
import EditHintNote from '../components/EditHintNote';
import VolumeControl from '../components/VolumeControl';
import ListenTabs from '../components/ListenTabs';
import GenreRadio from '../components/GenreRadio';
import MixCartPastePanel from '../components/MixCartPastePanel';
import { followPlayback } from '../playbackVolume';
import { mediaFailure, reportPlaybackFailure } from '../mediaFailure';
import TrackVersionsModal, { type VersionSubject } from '../components/TrackVersionsModal';
import { useSiteConfig } from '../SiteConfigContext';
import { unplayable } from '../unplayable';
import { apiFetch, failureReason } from '../../src/httpRetry';

type IndexInfo = {
  status: string;
  trackCount: number;
  builtAt: string | null;
  building?: boolean;
  scanned?: number;
};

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

/** A line of the list: a song, or a version inside an opened song. */
type Line = { key: string; row: IndexedRow; level: 1 | 2; parent: IndexedRow };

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
  const [genres, setGenres] = useState<GenreCount[]>([]);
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
  // Opened songs, by song; null while their versions are on the way.
  const [open, setOpen] = useState<Record<string, IndexedRow[] | null>>({});
  const [joining, setJoining] = useState<IndexedRow | null>(null);
  const [corrected, setCorrected] = useState<{ text: string; ids: string[] } | null>(null);
  // Bumped when a correction moves tracks between songs, to search again.
  const [revision, setRevision] = useState(0);
  const [songError, setSongError] = useState('');
  const [loadError, setLoadError] = useState('');
  const { albumRequestsEnabled, djAnalyzerEnabled } = useSiteConfig();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const unfollowRef = useRef<() => void>(() => undefined);
  const positionRef = useRef(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  // Bumped on every new search, so a late page from the old one is dropped.
  const generation = useRef(0);
  const loadingRef = useRef(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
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

  const lines = useMemo<Line[]>(
    () =>
      rows.flatMap((row) => [
        { key: row.song, row, level: 1 as const, parent: row },
        ...(open[row.song] ?? []).map((version) => ({
          key: `${row.song}/${version.itemId}`,
          row: version,
          level: 2 as const,
          parent: row,
        })),
      ]),
    [rows, open],
  );

  useEffect(() => {
    if (!libraryId) return;
    const mine = ++generation.current;
    setBusy(true);
    setMoreError(false);
    setLoadingMore(false);
    loadingRef.current = false;
    const timer = window.setTimeout(() => {
      apiFetch(searchUrl(0))
        .then((response) => response.json())
        .then((data: { tracks?: IndexedRow[]; total?: number; index?: IndexInfo }) => {
          if (mine !== generation.current) return;
          setLoadError('');
          setRows(Array.isArray(data.tracks) ? data.tracks : []);
          setRowsFor(searchUrl(0));
          setTotal(typeof data.total === 'number' ? data.total : 0);
          if (data.index) setIndex(data.index);
          setCursor(0);
          setOpen({});
          // A new result set starts at its top, not wherever the old one was read to.
          const top = (listRef.current?.offsetTop ?? 0) - (headerRef.current?.offsetHeight ?? 0);
          if (window.scrollY > top) window.scrollTo({ top: Math.max(0, top) });
        })
        .catch((err) => {
          if (mine !== generation.current) return;
          setLoadError(`Search failed. ${failureReason(err)}`);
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
  }, [libraryId, searchUrl, revision]);

  const hasMore = rows.length < total;

  const loadMore = useCallback(() => {
    if (loadingRef.current) return;
    const mine = generation.current;
    loadingRef.current = true;
    setLoadingMore(true);
    setMoreError(false);
    apiFetch(searchUrl(rows.length))
      .then((response) => response.json())
      .then((data: { tracks?: IndexedRow[]; total?: number }) => {
        if (mine !== generation.current) return;
        const seen = new Set(rows.map((r) => r.itemId));
        const fresh = (data.tracks ?? []).filter((r) => !seen.has(r.itemId));
        setRows([...rows, ...fresh]);
        // Nothing new means the end, whatever the count said.
        setTotal(fresh.length ? (data.total ?? 0) : rows.length);
      })
      .catch((err) => {
        if (mine !== generation.current) return;
        setMoreError(true);
        setLoadError(`Could not load more tracks. ${failureReason(err)}`);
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
    count: lines.length,
    estimateSize: () => 57,
    overscan: 10,
    scrollMargin: listTop,
    scrollPaddingStart: headerRef.current?.offsetHeight ?? 0,
    getItemKey: (i) => lines[i].key,
  });
  const virtualRows = virtualizer.getVirtualItems();
  const lastLine = virtualRows.length ? lines[virtualRows[virtualRows.length - 1].index] : undefined;
  const lastShown = lastLine ? rows.indexOf(lastLine.parent) : 0;

  useEffect(() => {
    if (rowsFor !== searchUrl(0)) return;
    if (!busy && hasMore && !moreError && lastShown >= rows.length - 15) loadMore();
  }, [busy, hasMore, moreError, lastShown, rows.length, loadMore, rowsFor, searchUrl]);

  useEffect(() => {
    if (!libraryId) return;
    fetchGenres(libraryId)
      .then(setGenres)
      .catch((err) => {
        setGenres([]);
        setLoadError(`Could not load genres. ${failureReason(err)}`);
      });
  }, [libraryId, index?.trackCount]);

  useEffect(() => {
    apiFetch('/music/keys')
      .then((response) => response.json())
      .then((data: { keys?: KeyOption[] }) =>
        setKeys(
          [...(data.keys ?? [])].sort(
            (a, b) => parseInt(a.code, 10) - parseInt(b.code, 10) || a.code.localeCompare(b.code),
          ),
        ),
      )
      .catch((err) => {
        setKeys([]);
        setLoadError(`Could not load keys. ${failureReason(err)}`);
      });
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
    unfollowRef.current();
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
      const failed = (rejection?: unknown) => {
        if (audioRef.current !== audio) return;
        // Read before stop(), which clears the element.
        const reason = mediaFailure(audio, rejection);
        reportPlaybackFailure(row.itemId, audio, reason);
        stop();
        const failure = `Could not preview ${row.name || 'that track'} (browser: ${reason}).`;
        // An audio element keeps its reason to itself, so ask the server for one.
        void apiFetch(`/tracks/${row.itemId}/file`, {}, { attempts: 1 }).then(
          () => setPreviewError(`${failure} The server could not play it.`),
          (err) => setPreviewError(`${failure} ${failureReason(err)}`),
        );
      };
      audio.addEventListener('timeupdate', () => {
        if (audioRef.current === audio) moveTo(at + audio.currentTime);
      });
      audio.addEventListener('ended', () => {
        if (audioRef.current === audio) stop();
      });
      audio.addEventListener('error', () => failed());
      audioRef.current = audio;
      unfollowRef.current();
      unfollowRef.current = followPlayback(audio);
      moveTo(at);
      setPlaying(row);
      void audio.play().catch(failed);
    },
    [stop],
  );

  // Keyed by track, so a seek within it keeps its buttons.
  const playingId = playing?.itemId;
  const [sections, setSections] = useState<{ itemId: string; marks: SectionMark[] }>({ itemId: '', marks: [] });
  useEffect(() => {
    if (!playingId) return;
    let cancelled = false;
    apiFetch(`/tracks/${playingId}/sections`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { sections?: SectionMark[] } | null) => {
        if (!cancelled) setSections({ itemId: playingId, marks: data?.sections ?? [] });
      })
      // The buttons are a shortcut; the seek bar still works without them.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [playingId]);
  const marks = sections.itemId === playingId ? sections.marks : [];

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

  const cartState = (row: IndexedRow, level: 1 | 2): CartState => {
    if (cart.has(row.itemId)) return 'in';
    if (!cart.versionOf(row.song)) return 'add';
    // A song row does not quietly replace the version already chosen.
    return level === 2 ? 'other-version' : 'in';
  };

  const addRow = (row: IndexedRow, level: 1 | 2) => {
    const state = cartState(row, level);
    if (state === 'in') return;
    const track = {
      itemId: row.itemId,
      name: row.name,
      artist: row.artist,
      albumId: row.albumId,
      song: row.song,
      runtimeTicks: row.runtimeTicks,
    };
    if (state === 'other-version') cart.swapVersion(track);
    else cart.add(track);
  };

  const [mixing, setMixing] = useState('');
  const [mixError, setMixError] = useState('');
  /** Replaces the cart (undoably) and opens Review; nothing is recorded. */
  const makeMix = async (row: IndexedRow) => {
    if (mixing) return;
    const seedName = row.name || 'Untitled';
    setMixing(seedName);
    setMixError('');
    try {
      const why = await unplayable(row.itemId);
      if (why) {
        setMixError(`Could not make a mix from “${seedName}”. ${why}`);
        return;
      }
      const style = storedStyle();
      const options = mixOptions(djAnalyzerEnabled ? style : style === 'cut' ? 'cut' : 'crossfade', false, false);
      const response = await apiFetch('/listen/cart/from-song', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: row.itemId, ...options }),
      });
      const mix = (await response.json()) as { tracks: MixCartTrack[]; reachedTarget: boolean };
      cart.replaceWithMix(mix.tracks, { seedName, reachedTarget: mix.reachedTarget });
    } catch (err) {
      setMixError(`Could not make a mix from “${seedName}”. ${failureReason(err)}`);
    } finally {
      setMixing('');
    }
  };

  const loadVersions = async (song: IndexedRow): Promise<IndexedRow[]> => {
    const params = new URLSearchParams(keyParam ? { key: keyParam } : {});
    const response = await apiFetch(`/music/song/${song.itemId}?${params}`);
    return ((await response.json()) as { versions: IndexedRow[] }).versions;
  };

  const expand = (song: IndexedRow, show: boolean) => {
    if (!show) {
      setOpen(({ [song.song]: _closed, ...rest }) => rest);
      return;
    }
    if ((song.versions ?? 1) < 2 || song.song in open) return;
    const mine = generation.current;
    setSongError('');
    setOpen((current) => ({ ...current, [song.song]: null }));
    loadVersions(song)
      .then((versions) => {
        if (mine === generation.current) {
          setOpen((current) => (song.song in current ? { ...current, [song.song]: versions } : current));
        }
      })
      .catch((err) => {
        setSongError(`Could not open ${song.name || 'that song'}. ${failureReason(err)}`);
        setOpen(({ [song.song]: _failed, ...rest }) => rest);
      });
  };

  const change = async (path: string, method: string, body?: unknown) => {
    setSongError('');
    try {
      await apiFetch(path, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      setSongError(`That change was not saved. ${failureReason(err)}`);
      throw err;
    }
  };

  const toggleFavourite = async (version: IndexedRow, song: IndexedRow) => {
    const favour = !version.songFavourite;
    await change(`/music/song/${version.itemId}/favourite`, favour ? 'PUT' : 'DELETE');
    const versions = await loadVersions(song);
    setOpen((current) => ({ ...current, [song.song]: versions }));
    // The song's own row now stands for the favourite.
    const chosen = versions.find((v) => v.songFavourite);
    setRows((current) =>
      current.map((row) =>
        row.song !== song.song
          ? row
          : chosen
            ? { ...row, ...chosen, genres: row.genres, versions: row.versions, matchedVersions: [] }
            : { ...row, songFavourite: false },
      ),
    );
  };

  const split = async (version: IndexedRow) => {
    await change(`/music/song/${version.itemId}/split`, 'POST');
    setCorrected({ text: `${version.name || 'Track'} now stands alone.`, ids: [version.itemId] });
    setRevision((n) => n + 1);
  };

  const joinInto = async (target: IndexedRow) => {
    if (!joining || joining.song === target.song) return setJoining(null);
    const moving = open[joining.song]?.map((v) => v.itemId) ?? [joining.itemId];
    await change(`/music/song/${joining.itemId}/join`, 'POST', { joinItemId: target.itemId });
    setCorrected({ text: `${joining.name || 'Track'} joined ${target.name || 'that song'}.`, ids: moving });
    setJoining(null);
    setRevision((n) => n + 1);
  };

  const undoCorrection = async () => {
    if (!corrected) return;
    for (const id of corrected.ids) await change(`/music/song/${id}/correction`, 'DELETE');
    setCorrected(null);
    setRevision((n) => n + 1);
  };

  const moveCursor = (next: number) => {
    setCursor(next);
    if (next >= 0) virtualizer.scrollToIndex(next, { align: 'auto' });
  };

  /** Tree keys: Right opens a song, Left closes it and returns to its row. */
  const treeKey = (key: string, at: number): boolean => {
    const line = lines[at];
    if (!line) return false;
    if (key === 'ArrowRight' && line.level === 1 && (line.row.versions ?? 1) > 1) {
      expand(line.row, true);
      return true;
    }
    if (key === 'ArrowLeft' && line.parent.song in open) {
      expand(line.parent, false);
      moveCursor(lines.findIndex((l) => l.level === 1 && l.row === line.parent));
      return true;
    }
    return false;
  };

  const onSearchKey = (e: React.KeyboardEvent) => {
    const input = e.target as HTMLInputElement;
    // Left and Right still edit the text; they work the tree from its end.
    // (A search input reports no caret in some browsers: treat that as the end.)
    const atEnd = input.selectionStart == null || input.selectionStart === input.value.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveCursor(Math.min(lines.length - 1, cursor + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveCursor(Math.max(0, cursor - 1));
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && atEnd) {
      if (treeKey(e.key, cursor)) e.preventDefault();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // The rows still on screen answer the previous search.
      if (busy) return;
      const line = lines[cursor];
      // Ctrl/Cmd+Enter auditions instead of adding; plain Enter is the hot path.
      if (line && (e.ctrlKey || e.metaKey)) preview(line.row);
      else if (line) addRow(line.row, line.level);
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
    <>
    <ListenTabs libraryId={libraryId} />
    <div className="w-full p-4 sm:p-8">
      <header className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold">Build a mix</h1>
        <VolumeControl className="ml-auto sm:w-80" />
      </header>
      {cart.editing && (
        <section
          aria-label="Editing a tape"
          className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-primary bg-gray-800 p-3"
        >
          <p id="editing-tape" className="min-w-0 flex-1 basis-64 text-sm" role="status">
            <span className="block break-words font-semibold">Editing “{cart.editing.title}”</span>
            <span className="text-gray-300">
              The original tape and its link stay as they are. Finishing makes a new tape.
            </span>
          </p>
          <Button size="sm" variant="flat" onPress={cart.stopEditing}>
            Stop editing, keep these tracks
          </Button>
        </section>
      )}
      <p className="hidden sm:block text-sm text-gray-400 mb-3">
        Type to find tracks, not albums. Arrow keys move, Right and Left open and close a song's versions, Enter adds, Ctrl+Enter auditions from
        30% in. While a track plays, its button skips {SKIP_SECONDS} seconds.
        {!quest && ' Scroll over the seek bar, or Shift + scroll anywhere, to scrub.'}
      </p>

      {libraryId && (
        <div className="mb-4 flex flex-wrap items-start gap-2">
          <GenreRadio libraryId={libraryId} />
          <MixCartPastePanel libraryId={libraryId} />
          <Button
            variant="bordered"
            className="sm:hidden"
            aria-expanded={filtersOpen}
            aria-controls="mix-filters"
            onPress={() => setFiltersOpen((open) => !open)}
          >
            Filters
          </Button>
        </div>
      )}

      {index?.building && (
        <div className="mb-4 rounded border border-blue-900 bg-blue-950/40 p-3">
          <p className="text-sm text-blue-200">
            Indexing this library — {index.scanned ?? 0} tracks scanned. Search gets fast once this
            finishes, and it only happens again when you ask.
          </p>
          <Progress color="secondary" aria-label="Indexing" isIndeterminate className="mt-2" size="sm" />
        </div>
      )}

      <div className="flex flex-col gap-4 lg:flex-row">
        {/* Facet column: 828 genres needs typing, not a dropdown. */}
        <aside
          id="mix-filters"
          className={`w-full shrink-0 lg:w-64 ${filtersOpen ? '' : 'max-sm:hidden'}`}
        >
          <GenrePicker
            label="Genre"
            placeholder="Any genre"
            ariaLabel="Filter by genre"
            genres={genres}
            value={genre}
            onChange={(g) => patchParams({ genre: g })}
          />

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
                  void apiFetch(`/music/${libraryId}/index`, { method: 'POST' })
                    .then((r) => r.json())
                    .then((d: IndexInfo) => setIndex({ ...d, building: true }))
                    .catch((err) => setLoadError(`Rescan did not start. ${failureReason(err)}`));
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
            aria-describedby={cart.editing ? 'editing-tape edit-hint-search' : undefined}
            placeholder="Track, artist or album…"
            value={q}
            onChange={(e) => patchParams({ q: e.target.value })}
            onKeyDown={onSearchKey}
            startContent={<MagnifyingGlassIcon className="w-4 h-4" />}
          />
          <EditHintNote hint="search" point="up" className="mt-2">
            1. Search and add more tracks for your mix, with the Add button on each song.
          </EditHintNote>
          <p className="mt-2 text-sm text-gray-400">
            {busy
              ? 'Searching…'
              : hasMore
                ? `${rows.length.toLocaleString()} of ${total.toLocaleString()} songs, scroll for more`
                : `${rows.length.toLocaleString()} ${rows.length === 1 ? 'song' : 'songs'}`}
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
                <Slider color="secondary"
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
          {playing && marks.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Jump to section">
              {marks.map((mark, i) => {
                const current = position >= mark.start - 0.5 && !(position >= (marks[i + 1]?.start ?? Infinity) - 0.5);
                return (
                  <Button
                    key={mark.start}
                    size={quest ? 'lg' : 'sm'}
                    variant={current ? 'solid' : 'flat'}
                    color={current ? 'primary' : 'default'}
                    aria-pressed={current}
                    onPress={() => playFrom(playing, mark.start)}
                  >
                    <span className="capitalize">{mark.label}</span>
                    <span className="text-xs tabular-nums opacity-70">{clock(mark.start)}</span>
                  </Button>
                );
              })}
            </div>
          )}
          {previewError && (
            <p className="mt-1 text-sm text-amber-300" role="alert" data-testid="preview-error">
              {previewError}
            </p>
          )}

          {loadError && (
            <p className="mt-1 text-sm text-amber-300" role="alert" data-testid="load-error">
              {loadError}
            </p>
          )}

          {joining && (
            <p className="mt-2 text-sm text-sky-200" role="status">
              Choose the song that {joining.name || 'this track'} is a version of.{' '}
              <button type="button" className="underline" onClick={() => setJoining(null)}>
                Cancel
              </button>
            </p>
          )}
          {corrected && (
            <p className="mt-2 text-sm text-gray-300" role="status">
              {corrected.text}{' '}
              <button
                type="button"
                className="underline"
                onClick={() => void undoCorrection().catch(() => undefined)}
              >
                Undo
              </button>
            </p>
          )}
          {songError && (
            <p className="mt-1 text-sm text-amber-300" role="alert">
              {songError}
            </p>
          )}

          </div>

          {/* Old results are about to be replaced: covered and inert until then (#358). */}
          <div ref={listRef} className={`relative mt-1 ${busy ? 'min-h-48' : ''}`} aria-busy={busy}>
          {busy && (
            <div className="absolute inset-0 z-20 bg-background/70" data-testid="searching">
              <div className="sticky top-48 flex justify-center pt-8">
                <Spinner size="lg" label="Searching…" />
              </div>
            </div>
          )}
          <ul inert={busy} className="relative" style={{ height: virtualizer.getTotalSize() }}>
            {virtualRows.map((item) => {
              const i = item.index;
              const { row, level, parent } = lines[i];
              const isPlaying = playing?.itemId === row.itemId;
              return (
                <li
                  key={item.key}
                  data-index={i}
                  data-level={level}
                  aria-level={level}
                  ref={virtualizer.measureElement}
                  className={`absolute left-0 top-0 flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-1 sm:flex-nowrap border-b border-gray-800 py-2 text-sm ${
                    i === cursor ? 'bg-gray-800/70' : ''
                  }`}
                  style={{ transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)` }}
                  onMouseEnter={() => setCursor(i)}
                  onFocus={() => setCursor(i)}
                  onKeyDown={(e) => {
                    if (treeKey(e.key, i)) e.preventDefault();
                  }}
                >
                  <SongRow
                    row={row}
                    level={level}
                    expanded={parent.song in open}
                    isPlaying={isPlaying}
                    isMatch={Boolean(parent.matchedVersions?.some((m) => m.itemId === row.itemId))}
                    quest={quest}
                    genre={genre}
                    cartState={cartState(row, level)}
                    cartFull={cart.isFull}
                    joining={Boolean(joining) && joining!.song !== row.song}
                    showLonger={Boolean(
                      albumRequestsEnabled && row.name && row.artist && row.runtimeTicks,
                    )}
                    onToggle={() => expand(row, !(row.song in open))}
                    onAudition={() => (isPlaying ? skip(SKIP_SECONDS) : preview(row))}
                    onAdd={() => addRow(row, level)}
                    onMakeMix={() => void makeMix(row)}
                    onGenre={(g) => patchParams({ genre: g })}
                    onLonger={() =>
                      setVersionsOf({
                        itemId: row.itemId,
                        name: row.name!,
                        artist: row.artist!,
                        runtimeTicks: row.runtimeTicks!,
                      })
                    }
                    onFavourite={() => void toggleFavourite(row, parent).catch(() => undefined)}
                    onSplit={() => void split(row).catch(() => undefined)}
                    onStartJoin={() => setJoining(row)}
                    onJoinHere={() => void joinInto(row).catch(() => undefined)}
                  />
                </li>
              );
            })}
          </ul>
          </div>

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
            <div className="py-10 text-center text-gray-400">
              <p>{q || genre || bpm || keyParam ? 'Nothing matches that.' : 'Start typing to find tracks.'}</p>
              {/* Only for words alone: with a filter on, the library may well have it. */}
              {albumRequestsEnabled && q.trim().length > 2 && !genre && !bpm && !keyParam && (
                <Button
                  variant="light"
                  size={quest ? 'lg' : 'sm'}
                  className="mt-2 text-gray-400"
                  onPress={() =>
                    setVersionsOf({ search: q.trim(), itemId: '', name: q.trim(), artist: '', runtimeTicks: 0 })
                  }
                >
                  Go and get “{q.trim()}”
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {(mixing || mixError) && (
        <div
          role={mixError ? 'alert' : 'status'}
          className="fixed inset-x-0 top-20 z-50 mx-auto w-fit max-w-[90vw] rounded-lg border border-gray-600 bg-gray-900 px-4 py-3 text-sm shadow-lg"
        >
          {mixing ? `Making a mix from “${mixing}”…` : mixError}
          {mixError && (
            <Button size="sm" variant="light" className="ml-3" onPress={() => setMixError('')}>
              Dismiss
            </Button>
          )}
        </div>
      )}
      <MixCartPanel />
      <TrackVersionsModal
        libraryId={libraryId || ''}
        track={versionsOf}
        onClose={() => setVersionsOf(null)}
      />
    </div>
    </>
  );
}

export default BuildMixPage;
