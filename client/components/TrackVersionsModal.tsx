import React, { useCallback, useEffect, useState } from 'react';
import { Button, Modal, ModalBody, ModalContent, ModalHeader, Spinner, addToast } from '@heroui/react';
import {
  ALBUM_READY_WATCH_STORAGE_KEY,
  parseAlbumReadyWatch,
  serializeAlbumReadyWatch,
  upsertAlbumReadyWatch,
} from '../../src/request/albumReadyNotify';
import { formatRuntime } from '../formatRuntime';
import { apiFetch, failureReason } from '../../src/httpRetry';

const TICKS_PER_SECOND = 10_000_000;
const STATUS_POLL_MS = 15_000;

export interface VersionSubject {
  /** Set instead of a held track when looking for a song the library lacks. */
  search?: string;
  itemId: string;
  name: string;
  artist: string;
  runtimeTicks: number;
}

interface Version {
  id: string;
  title: string;
  note: string | null;
  seconds: number;
  releaseTitle: string;
  releaseArtist: string;
  year: number | null;
  kind: string;
  held: boolean;
  /** Song searches only. */
  artist?: string;
}

interface Held {
  itemId: string;
  name: string | null;
  artist: string | null;
  seconds: number;
}

interface Fetch {
  id: string;
  title: string;
  seconds: number;
  message: string;
}

const length = (seconds: number) => formatRuntime(seconds * TICKS_PER_SECOND);

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

function watchForReady(id: string, title: string) {
  try {
    const list = parseAlbumReadyWatch(window.localStorage.getItem(ALBUM_READY_WATCH_STORAGE_KEY));
    window.localStorage.setItem(
      ALBUM_READY_WATCH_STORAGE_KEY,
      serializeAlbumReadyWatch(upsertAlbumReadyWatch(list, { requestId: id, title, artist: null })),
    );
  } catch {
    /* no storage, no toast - the status list still reports it */
  }
}

/** Longer versions of one track: what is held, what exists, and fetching one. */
function TrackVersionsModal({
  libraryId,
  track,
  onClose,
}: {
  libraryId: string;
  track: VersionSubject | null;
  onClose: () => void;
}) {
  const [data, setData] = useState<{ held: Held[]; versions: Version[] } | null>(null);
  const [fetches, setFetches] = useState<Fetch[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const search = track?.search;
  const subject = track && !search ? {
    itemId: track.itemId,
    title: track.name,
    artist: track.artist,
    seconds: String(Math.round(track.runtimeTicks / TICKS_PER_SECOND)),
    libraryId,
  } : null;
  const source = search
    ? `/api/song-requests?${new URLSearchParams({ q: search })}`
    : subject
      ? `/api/track-versions?${new URLSearchParams(subject)}`
      : '';

  const readFetches = useCallback(() => {
    apiFetch(`/api/track-versions/fetches?libraryId=${encodeURIComponent(libraryId)}`)
      .then((res) => readJson<{ fetches: Fetch[] }>(res))
      .then((body) => setFetches(body.fetches))
      .catch(() => undefined);
  }, [libraryId]);

  useEffect(() => {
    setData(null);
    setError('');
    if (!source) return;
    let cancelled = false;
    apiFetch(source)
      .then((res) => readJson<{ held: Held[]; versions: Version[] }>(res))
      .then((body) => !cancelled && setData(body))
      .catch((err: unknown) => !cancelled && setError(failureReason(err)));
    readFetches();
    const timer = window.setInterval(readFetches, STATUS_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [source, readFetches]);

  const get = async (version: Version) => {
    setBusy(version.id);
    setError('');
    try {
      const body = await apiFetch('/api/track-versions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(search ? { q: search } : subject), versionId: version.id }),
      }).then((res) => readJson<{ message: string; requestId: string }>(res));
      watchForReady(body.requestId, version.title);
      addToast({ title: body.message, color: 'success' });
      readFetches();
    } catch (err) {
      setError(failureReason(err));
    } finally {
      setBusy('');
    }
  };

  return (
    <Modal isOpen={Boolean(track)} onClose={onClose} size="2xl" scrollBehavior="inside">
      <ModalContent>
        <ModalHeader>{search ? `Get “${search}”` : `Longer versions of ${track?.name}`}</ModalHeader>
        <ModalBody className="pb-6 text-sm">
          {error && (
            <p className="text-amber-300" role="alert">
              {error}
            </p>
          )}
          {!data && !error && <Spinner label="Looking for versions…" />}
          {data && (
            <>
              {!search && <h3 className="font-semibold">In the library</h3>}
              <ul>
                {data.held.map((copy) => (
                  <li key={copy.itemId} className="flex gap-3">
                    <span className="min-w-0 flex-1 truncate">
                      {copy.name} · {copy.artist}
                    </span>
                    <span className="text-gray-400">{length(copy.seconds)}</span>
                  </li>
                ))}
              </ul>
              <h3 className="mt-2 font-semibold">{search ? 'Releases with this song' : 'Released longer'}</h3>
              {data.versions.length === 0 ? (
                <p>
                  {search
                    ? 'No release with this song can be fetched. Try the title with the artist.'
                    : 'No longer version of this track is listed. There is nothing to fetch.'}
                </p>
              ) : (
                <ul>
                  {data.versions.map((v) => (
                    <li key={v.id} className="flex items-center gap-3 border-b border-gray-800 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">
                          {v.artist ? `${v.artist} - ${v.title}` : v.title}
                          {v.note && <span className="text-gray-500"> · {v.note}</span>}
                        </span>
                        <span className="block truncate text-xs text-gray-500">
                          {[v.releaseArtist, v.releaseTitle, v.year, v.kind].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="shrink-0 text-gray-400">{length(v.seconds)}</span>
                      <Button
                        size="sm"
                        variant="flat"
                        isLoading={busy === v.id}
                        isDisabled={v.held || Boolean(busy)}
                        onPress={() => void get(v)}
                      >
                        {v.held ? 'Held' : 'Get'}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {fetches.length > 0 && (
            <>
              <h3 className="mt-2 font-semibold">Your recent fetches</h3>
              <ul data-testid="version-fetches">
                {fetches.map((f) => (
                  <li key={f.id}>
                    {f.title} ({length(f.seconds)}) · <span className="text-gray-400">{f.message}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}

export default TrackVersionsModal;
