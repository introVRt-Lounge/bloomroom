import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useLocation, useSearchParams } from 'react-router-dom';
import { Input, Card, CardBody, Button } from '@heroui/react';
import { MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { formatRuntime } from '../formatRuntime';
import LibraryBrowser, { SearchNames, type AlbumCard, type ArtistCard } from '../components/LibraryBrowser';
import { fetchUiConfig } from '../uiConfig';
import ListenTabs from '../components/ListenTabs';
import AlbumRequestPanel from '../components/AlbumRequestPanel';
import AlbumReadyToastWatcher from '../components/AlbumReadyToastWatcher';
import YoutubeListenPanel from '../components/YoutubeListenPanel';
import MixCartPanel from '../components/MixCartPanel';
import { useMixCart } from '../MixCartContext';
import { fetchJsonWithRetry } from '../../src/httpRetry';

interface TrackItem {
  itemId: string;
  name: string | null;
  artist: string | null;
  albumId: string | null;
  runtimeTicks: number | null;
}

type SearchResult = { artists: ArtistCard[]; albums: AlbumCard[]; tracks: TrackItem[] };
const NOTHING_FOUND: SearchResult = { artists: [], albums: [], tracks: [] };

function ListenLibraryPage() {
  const { libraryId } = useParams();
  const location = useLocation();
  const navState = (location.state || {}) as { libraryName?: string };
  const cart = useMixCart();

  const [found, setFound] = useState<SearchResult>(NOTHING_FOUND);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * The search lives in the URL, not in component state. Held in state it was
   * lost the moment you opened an album, so Back landed on a blank library page
   * and you had to search again. In the URL, Back restores exactly what you
   * were looking at.
   */
  const [searchParams, setSearchParams] = useSearchParams();
  const searchQuery = searchParams.get('q') ?? '';
  const setSearchQuery = useCallback(
    (value: string) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value) next.set('q', value);
          else next.delete('q');
          // The cart arrives as ?cart= and is consumed on mount; never re-add it.
          next.delete('cart');
          return next;
        },
        // Replace, never push: a history entry per keystroke would make Back
        // walk backwards through the word one letter at a time. Carry the
        // route state along, or typing would drop the library name.
        { replace: true, state: location.state },
      );
    },
    [setSearchParams, location.state],
  );
  const [albumRequestsEnabled, setAlbumRequestsEnabled] = useState(false);
  const [youtubePasteEnabled, setYoutubePasteEnabled] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void fetchUiConfig().then((cfg) => {
      if (!cancelled) {
        setAlbumRequestsEnabled(Boolean(cfg.albumRequestsEnabled));
        setYoutubePasteEnabled(cfg.youtubePasteEnabled !== false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const q = searchQuery.trim();
    setError(null);
    if (!libraryId || !q) {
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const load = async () => {
      try {
        const params = new URLSearchParams({ q });
        const [names, trackData] = await Promise.all([
          fetchJsonWithRetry<Omit<SearchResult, 'tracks'>>(`/music/${libraryId}/browse/search?${params}`),
          fetchJsonWithRetry<{ tracks: TrackItem[] }>(`/music/${libraryId}/tracks?${params}`).catch(() => ({
            tracks: [] as TrackItem[],
          })),
        ]);
        if (cancelled) return;
        setFound({
          artists: names.artists ?? [],
          albums: names.albums ?? [],
          tracks: Array.isArray(trackData.tracks) ? trackData.tracks : [],
        });
      } catch (err) {
        console.error('Search failed:', err);
        if (!cancelled) setError('Failed to search. Please try again later.');
      } finally {
        if (!cancelled) setSearching(false);
      }
    };

    const timer = window.setTimeout(load, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [libraryId, searchQuery]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        const el = document.querySelector<HTMLInputElement>('input[aria-label="Search the library"]');
        el?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const clearSearch = () => setSearchQuery('');
  const title = navState.libraryName || 'Albums';
  const searchingActive = Boolean(searchQuery.trim());
  const { artists, albums, tracks } = found;
  const nothing = !artists.length && !albums.length && !tracks.length;

  return (
    <>
    <ListenTabs libraryId={libraryId} />
    <div className="w-full p-4 sm:p-8">
      <div className="mb-6">
        <h1 className="sr-only">{title}</h1>
        <div className="w-full max-w-md">
          <Input
            type="search"
            aria-label="Search the library"
            placeholder="Search artists, albums, tracks..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') clearSearch();
            }}
            startContent={<MagnifyingGlassIcon className="w-4 h-4" />}
            endContent={
              searchQuery ? (
                <Button isIconOnly size="sm" variant="light" aria-label="Clear search" onPress={clearSearch}>
                  <XMarkIcon className="w-4 h-4" />
                </Button>
              ) : null
            }
          />
          {searchingActive && (
            <p className="text-sm text-gray-400 mt-2" role="status">
              {searching ? 'Searching…' : 'Press Esc or clear to go back to browsing'}
            </p>
          )}
        </div>
      </div>

      {error && (
        <p className="text-red-400" role="alert">
          {error}
        </p>
      )}

      {libraryId && !searchingActive && <LibraryBrowser libraryId={libraryId} />}

      {libraryId && searchingActive && !searching && (
        <>
          <SearchNames artists={artists} albums={albums} />
          {nothing && <p className="text-gray-400 py-12 text-center">Nothing found for “{searchQuery}”</p>}
        </>
      )}

      {searchingActive && !searching && tracks.length > 0 && (
        <section className="mt-10 pt-8 border-t border-gray-800" aria-label="Track results">
          <h2 className="text-lg font-semibold mb-1">Tracks</h2>
          <p className="text-sm text-gray-400 mb-3">
            Add single tracks to your mix, then record it as one tape.
          </p>
          <Card className="bg-gray-800">
            <CardBody>
              <ul className="divide-y divide-gray-700">
                {tracks.map((track) => (
                  <li
                    key={track.itemId}
                    className="py-2 flex items-center justify-between gap-4 text-sm"
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{track.name || 'Untitled'}</span>
                      <span className="block truncate text-xs text-gray-400">
                        {[track.artist, formatRuntime(track.runtimeTicks)]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="light"
                      className="shrink-0"
                      isDisabled={cart.has(track.itemId) || cart.isFull}
                      onPress={() =>
                        cart.add({
                          itemId: track.itemId,
                          name: track.name,
                          artist: track.artist,
                          albumId: track.albumId,
                          runtimeTicks: track.runtimeTicks,
                        })
                      }
                    >
                      {cart.has(track.itemId) ? 'In your mix' : 'Add to your mix'}
                    </Button>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        </section>
      )}

      {albumRequestsEnabled && searchingActive && !searching && (
        <div className="mt-10 pt-8 border-t border-gray-800 max-w-xl mx-auto">
          <AlbumRequestPanel seedQuery={searchQuery} emphasize={albums.length === 0 && artists.length === 0} />
        </div>
      )}

      {youtubePasteEnabled && searchingActive && !searching && (
        <YoutubeListenPanel seedQuery={searchQuery} />
      )}

      {albumRequestsEnabled && <AlbumReadyToastWatcher />}

      <MixCartPanel />
    </div>
    </>
  );
}

export default ListenLibraryPage;
