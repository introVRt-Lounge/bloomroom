/**
 * Genre, then artist, then album (#439). Where you are is kept in the URL, so
 * Back walks up one level and a place can be linked to.
 */
import React, { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import TrackCover from './setReview/TrackCover';
import { AlbumView, type AlbumDetails } from '../pages/AlbumPage';
import { fetchJsonWithRetry } from '../../src/httpRetry';

export type AlbumCard = {
  artistKey: string;
  albumKey: string;
  name: string;
  artist: string;
  year: number | null;
  tracks: number;
  coverId: string;
  coverAlbumId: string | null;
  partial: { have: number; atLeast: number } | null;
};
export type ArtistCard = { key: string; name: string; albums: number; tracks: number };

type Genre = { id: string; name: string; artists: number; tracks: number };
type Lettered = { id: string; name: string; letters: string[]; letter: string };
type GenreView = Lettered & {
  subgenres: Array<{ id: string; name: string; tracks: number }>;
  artists: ArtistCard[];
  compilations: number;
};
type ArtistView = {
  name: string;
  genres: Array<{ id: string; name: string }>;
  albums: AlbumCard[];
  appearsOn: AlbumCard[];
};
type AlbumData = AlbumCard & {
  genreName: string | null;
  list: Array<AlbumDetails['tracks'][number] & { albumId: string | null }>;
};

const many = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const TILE = 'block rounded-lg bg-gray-800 p-3 hover:bg-gray-700';
const TILES = 'grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3';
const COVERS = 'grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3 sm:gap-4';

/** A place in the browser: the genre trail plus whatever is opened under it. */
function useTo() {
  const [params] = useSearchParams();
  const { state } = useLocation();
  return (next: Record<string, string | undefined>) => {
    const out = new URLSearchParams();
    const genre = 'genre' in next ? next.genre : params.get('genre') ?? undefined;
    for (const [key, value] of Object.entries({ ...next, genre })) if (value) out.set(key, value);
    return { to: { search: out.toString() }, state };
  };
}

/** Load one view, waiting out an index that is still being built. */
function useBrowse<T>(url: string) {
  const [result, setResult] = useState<{ url: string; data?: T; error?: string; scanned?: number }>({ url: '' });
  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    const load = async () => {
      try {
        const data = await fetchJsonWithRetry<T & { building?: boolean; scanned?: number }>(url);
        if (cancelled) return;
        if (data.building) {
          setResult({ url, scanned: data.scanned ?? 0 });
          timer = window.setTimeout(load, 5000);
        } else setResult({ url, data });
      } catch (err) {
        console.error('Browse failed:', err);
        const missing = err instanceof Error && err.message === 'HTTP 404';
        if (!cancelled) setResult({ url, error: missing ? 'Not in this library' : 'Failed to load. Please try again later.' });
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [url]);
  // A view from the previous URL is never shown as this one.
  return result.url === url ? result : { url };
}

function Waiting({ error, scanned }: { error?: string; scanned?: number }) {
  if (error) {
    return (
      <p className="text-red-400" role="alert">
        {error}
      </p>
    );
  }
  return (
    <p className="text-gray-400" role="status">
      {scanned === undefined ? 'Loading…' : `Reading the library… ${many(scanned, 'track')} so far`}
    </p>
  );
}

function Trail({ items }: { items: Array<[string, Record<string, string | undefined>?]> }) {
  const to = useTo();
  return (
    <nav aria-label="Breadcrumb" className="mb-4 flex flex-wrap items-center gap-x-2 text-sm">
      {items.map(([label, target], i) => (
        <React.Fragment key={`${i}-${label}`}>
          {i > 0 && <span aria-hidden="true" className="text-gray-500">›</span>}
          {target ? (
            <Link {...to(target)} className="flex min-h-12 items-center text-indigo-300 hover:underline">
              {label}
            </Link>
          ) : (
            <span aria-current="page" className="flex min-h-12 items-center text-gray-300">
              {label}
            </span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

function ArtistTiles({ artists, lead }: { artists: ArtistCard[]; lead?: React.ReactNode }) {
  const to = useTo();
  return (
    <div className={TILES}>
      {lead}
      {artists.map((artist) => (
        <Link key={artist.key} {...to({ artist: artist.key })} className={TILE}>
          <span className="block font-medium">{artist.name}</span>
          <span className="block text-xs text-gray-400">
            {many(artist.albums, 'album')} · {many(artist.tracks, 'track')}
          </span>
        </Link>
      ))}
    </div>
  );
}

function AlbumTiles({ albums, showArtist }: { albums: AlbumCard[]; showArtist?: boolean }) {
  const to = useTo();
  return (
    <div className={COVERS}>
      {albums.map((album) => (
        <Link
          key={`${album.artistKey}/${album.albumKey}`}
          {...to({ artist: album.artistKey, album: album.albumKey })}
          className="block min-w-0 rounded-lg bg-gray-800 hover:bg-gray-700"
        >
          <span className="block aspect-square overflow-hidden rounded-t-lg">
            <TrackCover
              itemId={album.coverId}
              albumId={album.coverAlbumId}
              name={album.name}
              maxSize={400}
              className="h-full w-full text-5xl"
            />
          </span>
          <span className="block p-3">
            <span className="block text-sm font-medium line-clamp-2" title={album.name}>
              {album.name}
            </span>
            <span className="block text-xs text-gray-400">
              {[showArtist ? album.artist : null, album.year].filter(Boolean).join(' · ')}
            </span>
            {album.partial ? (
              <span className="block text-xs text-amber-300">
                {album.partial.have} of at least {album.partial.atLeast} tracks
              </span>
            ) : (
              <span className="block text-xs text-gray-400">{many(album.tracks, 'track')}</span>
            )}
          </span>
        </Link>
      ))}
    </div>
  );
}

export function SearchNames({ artists, albums }: { artists: ArtistCard[]; albums: AlbumCard[] }) {
  return (
    <div className="space-y-8">
      {artists.length > 0 && (
        <section aria-label="Artist results">
          <h2 className="text-lg font-semibold mb-3">Artists</h2>
          <ArtistTiles artists={artists} />
        </section>
      )}
      {albums.length > 0 && (
        <section aria-label="Album results">
          <h2 className="text-lg font-semibold mb-3">Albums</h2>
          <AlbumTiles albums={albums} showArtist />
        </section>
      )}
    </div>
  );
}

function Genres({ libraryId }: { libraryId: string }) {
  const to = useTo();
  const { data, error, scanned } = useBrowse<{ genres: Genre[] }>(`/music/${libraryId}/browse`);
  if (!data) return <Waiting error={error} scanned={scanned} />;
  if (!data.genres.length) return <p className="text-gray-400">This library is empty.</p>;
  return (
    <section aria-label="Genres">
      <h2 className="text-lg font-semibold mb-3">Genres</h2>
      <div className={TILES}>
        {data.genres.map((genre) => (
          <Link key={genre.id} {...to({ genre: genre.id })} className={TILE}>
            <span className="block font-medium">{genre.name}</span>
            <span className="block text-xs text-gray-400">
              {many(genre.artists, 'artist')} · {many(genre.tracks, 'track')}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

const CHIP = 'inline-flex min-h-12 items-center rounded-full border px-4 text-sm';
const chip = (on: boolean) => `${CHIP} ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-gray-600 hover:bg-gray-800'}`;
const CHIPS_SHOWN = 9;

/** Sub-genre and first-letter filters, for artists and compilations alike. */
function Filters({ view, subgenres }: { view: Lettered; subgenres?: GenreView['subgenres'] }) {
  const to = useTo();
  const [params] = useSearchParams();
  const sub = params.get('sub') ?? '';
  const list = params.get('list') ?? undefined;
  const [all, setAll] = useState(false);
  const chips = (subgenres ?? []).filter((s, i) => all || i < CHIPS_SHOWN || s.id === sub);
  return (
    <>
      {chips.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-2" aria-label="Narrower genres">
          <Link {...to({ list })} className={chip(!sub)}>
            All
          </Link>
          {chips.map((s) => (
            <Link key={s.id} {...to({ list, sub: s.id })} className={chip(sub === s.id)}>
              {s.name}
              <span className="ml-1 text-xs opacity-70">{s.tracks.toLocaleString()}</span>
            </Link>
          ))}
          {!all && (subgenres?.length ?? 0) > CHIPS_SHOWN && (
            <button type="button" className={chip(false)} onClick={() => setAll(true)}>
              More…
            </button>
          )}
        </div>
      )}
      <div className="mb-3 flex flex-wrap" aria-label="First letter">
        {view.letters.map((letter) => (
          <Link
            key={letter}
            {...to({ list, sub, letter })}
            replace
            aria-current={letter === view.letter ? 'true' : undefined}
            className={`flex min-h-12 min-w-9 items-center justify-center rounded ${
              letter === view.letter ? 'bg-gray-700 font-semibold' : 'text-gray-400 hover:bg-gray-800'
            }`}
          >
            {letter}
          </Link>
        ))}
      </div>
    </>
  );
}

function Artists({ libraryId, genre }: { libraryId: string; genre: string }) {
  const to = useTo();
  const [params] = useSearchParams();
  const query = new URLSearchParams({ genre, sub: params.get('sub') ?? '', letter: params.get('letter') ?? '' });
  const { data, error, scanned } = useBrowse<GenreView>(`/music/${libraryId}/browse/genre?${query}`);
  if (!data) return <Waiting error={error} scanned={scanned} />;
  return (
    <>
      <Trail items={[['Genres', { genre: undefined }], [data.name]]} />
      <Filters view={data} subgenres={data.subgenres} />
      <ArtistTiles
        artists={data.artists}
        lead={
          data.compilations > 0 && (
            <Link {...to({ list: 'compilations', sub: params.get('sub') ?? undefined })} className={TILE}>
              <span className="block font-medium">Compilations</span>
              <span className="block text-xs text-gray-400">{many(data.compilations, 'various-artist album')}</span>
            </Link>
          )
        }
      />
    </>
  );
}

function Compilations({ libraryId, genre }: { libraryId: string; genre: string }) {
  const [params] = useSearchParams();
  const sub = params.get('sub') ?? '';
  const query = new URLSearchParams({ genre, sub, letter: params.get('letter') ?? '' });
  const { data, error, scanned } = useBrowse<Lettered & { albums: AlbumCard[] }>(
    `/music/${libraryId}/browse/compilations?${query}`,
  );
  if (!data) return <Waiting error={error} scanned={scanned} />;
  return (
    <>
      <Trail items={[['Genres', { genre: undefined }], [data.name, { sub }], ['Compilations']]} />
      <Filters view={data} />
      <AlbumTiles albums={data.albums} />
    </>
  );
}

/** The genre step of the trail, when there is one: search results have none. */
function genreSteps(genre: string | null, name: string | undefined): Array<[string, Record<string, string | undefined>?]> {
  return genre
    ? [['Genres', { genre: undefined }], [name ?? genre.replace(/^./, (c) => c.toUpperCase()), {}]]
    : [['Genres', { genre: undefined }]];
}

function Artist({ libraryId, artist }: { libraryId: string; artist: string }) {
  const to = useTo();
  const [params] = useSearchParams();
  const genre = params.get('genre');
  const { data, error, scanned } = useBrowse<ArtistView>(
    `/music/${libraryId}/browse/artist?${new URLSearchParams({ artist })}`,
  );
  if (!data) return <Waiting error={error} scanned={scanned} />;
  return (
    <>
      <Trail items={[...genreSteps(genre, data.genres.find((g) => g.id === genre)?.name), [data.name]]} />
      <h2 className="text-2xl font-bold">{data.name}</h2>
      {data.genres.length > 0 && (
        <p className="mb-6 flex flex-wrap items-center gap-x-3 text-sm text-gray-400">
          Listed under
          {data.genres.map((g) => (
            <Link key={g.id} {...to({ genre: g.id })} className="flex min-h-12 items-center text-indigo-300 hover:underline">
              {g.name}
            </Link>
          ))}
        </p>
      )}
      {data.albums.length > 0 && (
        <section aria-label="Albums" className="mb-8">
          <h3 className="mb-3 font-semibold">Albums, oldest first</h3>
          <AlbumTiles albums={data.albums} />
        </section>
      )}
      {data.appearsOn.length > 0 && (
        <section aria-label="Appears on">
          <h3 className="mb-3 font-semibold">Appears on {many(data.appearsOn.length, 'compilation')}</h3>
          <AlbumTiles albums={data.appearsOn} />
        </section>
      )}
    </>
  );
}

function Album({ libraryId, artist, album }: { libraryId: string; artist: string; album: string }) {
  const [params] = useSearchParams();
  const genre = params.get('genre');
  const { data, error, scanned } = useBrowse<AlbumData>(
    `/music/${libraryId}/browse/album?${new URLSearchParams({ artist, album, genre: genre ?? '' })}`,
  );
  if (!data) return <Waiting error={error} scanned={scanned} />;
  const details: AlbumDetails = {
    album: {
      itemId: data.coverAlbumId ?? data.coverId,
      name: data.name,
      artist: data.artist,
      year: data.year,
      runtimeTicks: null,
      thumbnailUrl: null,
    },
    tracks: data.list,
    runtimeTicks: data.list.reduce((total, t) => total + (t.runtimeTicks ?? 0), 0),
  };
  return (
    <div className="max-w-3xl">
      <Trail
        items={[
          ...genreSteps(genre, data.genreName ?? undefined),
          [data.artist, artist === '~various' ? { list: 'compilations' } : { artist }],
          [data.name],
        ]}
      />
      <AlbumView details={details} partial={data.partial} combined />
    </div>
  );
}

export default function LibraryBrowser({ libraryId }: { libraryId: string }) {
  const [params] = useSearchParams();
  const genre = params.get('genre');
  const artist = params.get('artist');
  const album = params.get('album');
  if (artist && album) return <Album libraryId={libraryId} artist={artist} album={album} />;
  if (artist) return <Artist libraryId={libraryId} artist={artist} />;
  if (genre && params.get('list') === 'compilations') return <Compilations libraryId={libraryId} genre={genre} />;
  if (genre) return <Artists libraryId={libraryId} genre={genre} />;
  return <Genres libraryId={libraryId} />;
}
