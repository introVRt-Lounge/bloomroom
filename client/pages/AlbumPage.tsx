import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button, Card, CardBody } from '@heroui/react';
import AlbumMintModal from '../components/AlbumMintModal';
import MixCartPanel from '../components/MixCartPanel';
import ListenTabs from '../components/ListenTabs';
import TrackCover from '../components/setReview/TrackCover';
import { useMixCart } from '../MixCartContext';
import { formatRuntime } from '../formatRuntime';
import { fetchJsonWithRetry } from '../../src/httpRetry';

export type AlbumDetails = {
  album: {
    itemId: string;
    name: string | null;
    artist: string | null;
    year: number | null;
    runtimeTicks: number | null;
    thumbnailUrl: string | null;
  };
  tracks: Array<{
    itemId: string;
    name: string | null;
    index: number | null;
    disc: number | null;
    runtimeTicks: number | null;
    artist: string | null;
    /** Set when the album's tracks are filed under more than one Jellyfin album. */
    albumId?: string | null;
  }>;
  runtimeTicks: number;
};

type Track = AlbumDetails['tracks'][number];
/** A line of the listing: a track, a disc heading, or numbers that are missing. */
type Line = { track: Track; at: number } | { note: string; heading?: boolean };

/**
 * The listing with its holes shown. A disc that carries on numbering from the
 * one before is not missing its opening tracks (same rule as the server's).
 */
function albumLines(tracks: Track[], showGaps: boolean): Line[] {
  if (!showGaps) return tracks.map((track, at) => ({ track, at }));
  const lines: Line[] = [];
  const several = new Set(tracks.map((t) => t.disc || 1)).size > 1;
  let disc = 0;
  let previous = 0;
  tracks.forEach((track, at) => {
    const number = track.index ?? 0;
    if ((track.disc || 1) !== disc) {
      disc = track.disc || 1;
      if (several) lines.push({ note: `Disc ${disc}`, heading: true });
      previous = previous && number === previous + 1 ? previous : 0;
    }
    if (number - previous > 1) {
      const [from, to] = [previous + 1, number - 1];
      lines.push({ note: from === to ? `Track ${from} not in the library` : `Tracks ${from}–${to} not in the library` });
    }
    previous = number;
    lines.push({ track, at });
  });
  return lines;
}

function AlbumPage() {
  const { albumId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  /**
   * Step back one place, not out of the app. On a pasted or bookmarked album
   * link there is no history to step into, so fall back to the Listen root.
   */
  const goBack = () => {
    if (location.key === 'default') navigate('/listen');
    else navigate(-1);
  };
  const [details, setDetails] = useState<AlbumDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!albumId) return;
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchJsonWithRetry<AlbumDetails>(`/albums/${albumId}`);
        if (!cancelled) setDetails(data);
      } catch (err) {
        console.error('Album page failed:', err);
        if (!cancelled) {
          const message = err instanceof Error ? err.message : 'Failed to load album';
          setError(message === 'HTTP 404' ? 'Album not found' : message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [albumId]);

  if (loading) {
    return (
      <div className="p-4 sm:p-8 max-w-3xl mx-auto">
        <p className="text-gray-400">Loading album…</p>
      </div>
    );
  }

  if (error || !details) {
    return (
      <div className="p-4 sm:p-8 max-w-3xl mx-auto">
        <Button variant="ghost" className="mb-4" onPress={() => navigate('/listen')}>
          ← Listen
        </Button>
        <p className="text-red-400" role="alert">
          {error || 'Album not found'}
        </p>
      </div>
    );
  }

  return (
    <>
      <ListenTabs />
      <div className="p-4 sm:p-8 max-w-3xl mx-auto">
        <Button variant="ghost" className="mb-4" onPress={goBack}>
          ← Back
        </Button>
        <AlbumView details={details} />
        <MixCartPanel />
      </div>
    </>
  );
}

/** One album: what can be done with it, and what is on it. */
export function AlbumView({
  details,
  partial,
  combined,
}: {
  details: AlbumDetails;
  /** Set when track numbers prove some of the album is missing. */
  partial?: { have: number; atLeast: number } | null;
  /** Grouped by name, so a link is made from the track list rather than one Jellyfin album. */
  combined?: boolean;
}) {
  const cart = useMixCart();
  const [mintOpen, setMintOpen] = useState(false);
  const [mixOpen, setMixOpen] = useState(false);
  const [trackMint, setTrackMint] = useState<{ itemId: string; name: string } | null>(null);
  const { album, tracks } = details;
  const discs = new Set(tracks.map((t) => t.disc || 1));

  // The largest bake a list of tracks may ask for (CART_MAX on the server).
  const linkable = !combined || tracks.length <= 100;

  return (
    <>
      <div className="flex flex-col sm:flex-row gap-6 mb-8">
        <div className="w-40 h-40 shrink-0 rounded-lg overflow-hidden bg-gray-800">
          {combined ? (
            <TrackCover itemId={tracks[0].itemId} albumId={album.itemId} name={album.name} maxSize={400} className="h-full w-full text-5xl" />
          ) : album.thumbnailUrl ? (
            <img src={album.thumbnailUrl} alt="" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-gray-500 text-sm">
              No artwork
            </div>
          )}
        </div>
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold mb-2">{album.name || 'Untitled album'}</h1>
          <p className="text-gray-300 mb-4">
            {[album.artist, album.year, formatRuntime(details.runtimeTicks), `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {partial && (
            <p className="text-amber-300 mb-4">
              Part of an album: {partial.have} of at least {partial.atLeast} tracks
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            {linkable && (
              <Button color="primary" onPress={() => setMintOpen(true)}>
                Make link
              </Button>
            )}
            <Button variant="bordered" onPress={() => setMixOpen(true)}>
              Instant Mix radio
            </Button>
            <Button
              variant="bordered"
              onPress={() =>
                cart.addMany(
                  tracks.map((track) => ({
                    itemId: track.itemId,
                    name: track.name,
                    artist: track.artist,
                    albumId: track.albumId ?? album.itemId,
                    runtimeTicks: track.runtimeTicks,
                  })),
                )
              }
            >
              Add album to your mix
            </Button>
          </div>
        </div>
      </div>

      <Card className="bg-gray-800">
        <CardBody>
          <ol className="divide-y divide-gray-700">
            {albumLines(tracks, Boolean(partial)).map((line, row) => {
              if ('note' in line) {
                return (
                  <li key={`${row}-${line.note}`} className={`py-2 text-sm ${line.heading ? 'font-semibold' : 'italic text-gray-400'}`}>
                    {line.note}
                  </li>
                );
              }
              const { track, at: i } = line;
              return (
              <li key={track.itemId} className="py-2 flex justify-between gap-4 text-sm items-center">
                <span>
                  {!partial && discs.size > 1 && track.disc ? `${track.disc}.` : ''}
                  {track.index ?? i + 1}. {track.name || 'Untitled'}
                  {track.artist && track.artist !== album.artist && (
                    <span className="text-gray-400"> · {track.artist}</span>
                  )}
                </span>
                <span className="flex items-center gap-3 shrink-0">
                  <span className="text-gray-400">{formatRuntime(track.runtimeTicks)}</span>
                  <Button
                    size="sm"
                    className="min-h-12"
                    variant="light"
                    isDisabled={cart.has(track.itemId) || cart.isFull}
                    onPress={() =>
                      cart.add({
                        itemId: track.itemId,
                        name: track.name,
                        artist: track.artist,
                        albumId: track.albumId ?? album.itemId,
                        runtimeTicks: track.runtimeTicks,
                      })
                    }
                  >
                    {cart.has(track.itemId) ? 'In your mix' : 'Add to your mix'}
                  </Button>
                  <Button
                    size="sm"
                    className="min-h-12"
                    variant="light"
                    onPress={() =>
                      setTrackMint({ itemId: track.itemId, name: track.name || 'Untitled' })
                    }
                  >
                    Make link
                  </Button>
                </span>
              </li>
              );
            })}
          </ol>
        </CardBody>
      </Card>

      <AlbumMintModal
        isOpen={mintOpen}
        onClose={() => setMintOpen(false)}
        albumId={album.itemId}
        albumName={album.name || 'Untitled album'}
        trackCount={tracks.length}
        {...(combined
          ? { streamPath: '/listen/cart/stream', bakeBody: { trackIds: tracks.map((t) => t.itemId), reorder: false, asAlbum: true } }
          : {})}
      />
      <AlbumMintModal
        isOpen={mixOpen}
        onClose={() => setMixOpen(false)}
        albumId={album.itemId}
        albumName={`${album.name || 'Untitled album'} Instant Mix`}
        trackCount={20}
        streamPath={`/albums/${album.itemId}/mix`}
        previewPath={`/albums/${album.itemId}/mix`}
        heading="Instant Mix radio"
        record
      />
      <AlbumMintModal
        isOpen={Boolean(trackMint)}
        onClose={() => setTrackMint(null)}
        albumId={trackMint?.itemId || ''}
        albumName={trackMint?.name || 'Track'}
        trackCount={1}
        streamPath={trackMint ? `/tracks/${trackMint.itemId}/stream` : undefined}
        heading="Make link for this track"
      />
    </>
  );


}

export default AlbumPage;
