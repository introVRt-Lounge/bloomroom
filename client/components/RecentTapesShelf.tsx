/**
 * Recent tapes: the Listen bake history, and the named sets kept out of it.
 *
 * A finished bake used to die with the tab, and an expired link looked exactly
 * like a failed one. Entries outlive their capability so a dead link can
 * explain itself and offer to record the same order again. Naming a tape
 * ("sleep", "afterparty", "last Friday") keeps it past history pruning, and
 * recalling one records the same order through the ordinary bake path.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Button,
  ButtonGroup,
  Card,
  CardBody,
  Input,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  addToast,
} from '@heroui/react';
import { apiFetch, failureReason } from '../../src/httpRetry';
import { useMixCart } from '../MixCartContext';
import AlbumMintModal from './AlbumMintModal';
import CassetteTape from './CassetteTape';

type View = 'cassettes' | 'list';
const VIEW_KEY = 'listen.tapesView.v1';

function storedView(): View {
  try {
    return window.localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'cassettes';
  } catch {
    return 'cassettes';
  }
}

type LedgerTrack = {
  itemId: string;
  name: string | null;
  artist: string | null;
};

type Tape = {
  id: string;
  name: string | null;
  kind: string;
  label: string;
  requested: LedgerTrack[];
  recorded: LedgerTrack[];
  skipped: LedgerTrack[];
  timeline?: { dropped: Array<{ itemId: string; reason: string }> };
  visualize: boolean;
  crossfadeMs: number;
  proxyId: string | null;
  recordedAt: string;
  expiresAt: string | null;
  status: 'live' | 'expired' | 'revoked' | 'failed';
  error?: string;
};

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const sameDay = date.toDateString() === new Date().toDateString();
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return sameDay ? `${time} today` : `${date.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/** A label keeps the calendar date: named tapes outlive the week. */
function labelDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString([], { day: 'numeric', month: 'short', year });
}

function lifeLabel(tape: Tape): string {
  if (tape.status === 'revoked') return 'Killed';
  if (tape.status === 'failed') return tape.error || 'Failed';
  if (tape.status === 'expired') return 'Expired';
  if (!tape.expiresAt) return 'Link live';
  const remainingMs = new Date(tape.expiresAt).getTime() - Date.now();
  if (!Number.isFinite(remainingMs)) return 'Link live';
  const hours = Math.round(remainingMs / 3_600_000);
  if (hours < 1) return 'Expires within the hour';
  if (hours < 48) return `Expires in ${hours} hours`;
  return `Expires ${when(tape.expiresAt)}`;
}

function RecentTapesShelf() {
  const cart = useMixCart();
  const navigate = useNavigate();
  const { libraryId } = useParams();
  /** A tape waiting on what to do with the tracks already in the cart. */
  const [asking, setAsking] = useState<Tape | null>(null);
  const [tapes, setTapes] = useState<Tape[]>([]);
  const [copied, setCopied] = useState('');
  const [namedOnly, setNamedOnly] = useState(false);
  const [naming, setNaming] = useState<{ id: string; value: string } | null>(null);
  const [recall, setRecall] = useState<Tape | null>(null);
  const [view, setView] = useState<View>(storedView);

  const chooseView = (next: View) => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Private browsing: the choice lasts for this visit.
    }
  };

  const load = useCallback(() => {
    const query = namedOnly ? '?limit=20&named=true' : '?limit=8';
    apiFetch(`/listen/ledger/recent${query}`)
      .then((response) => response.json())
      .then((data: { tapes?: Tape[] }) => {
        setTapes(Array.isArray(data.tapes) ? data.tapes : []);
      })
      .catch((err) => {
        setTapes([]);
        addToast({ title: `Could not load recent pressings. ${failureReason(err)}`, color: 'danger' });
      });
  }, [namedOnly]);

  // A recording that just finished empties the cart: show it here too.
  useEffect(load, [load, cart.recorded]);

  if (tapes.length === 0 && !namedOnly) {
    return <p className="text-sm text-gray-400">No tapes yet. Every link you make from a mix is kept here.</p>;
  }

  const saveName = async (id: string, value: string) => {
    await apiFetch(
      `/listen/ledger/${id}/name`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: value }),
      },
      { repeatable: true },
    ).catch((err) => addToast({ title: `Name not saved. ${failureReason(err)}`, color: 'danger' }));
    setNaming(null);
    load();
  };

  const copyLink = async (tape: Tape) => {
    if (!tape.proxyId) return;
    const url = `${window.location.origin}/v/${tape.proxyId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(tape.id);
      setTimeout(() => setCopied(''), 3000);
    } catch {
      window.prompt('Copy this play link', url);
    }
  };

  const revoke = async (tape: Tape) => {
    if (!tape.proxyId) return;
    await apiFetch(`/streams/${tape.proxyId}/revoke`, { method: 'POST' }, { repeatable: true }).catch((err) =>
      addToast({ title: `Link still live. ${failureReason(err)}`, color: 'danger' }),
    );
    load();
  };

  const extend = async (tape: Tape) => {
    if (!tape.proxyId) return;
    try {
      const response = await apiFetch(`/streams/${tape.proxyId}/extend`, { method: 'POST' }, { repeatable: true });
      const { expiresAt } = (await response.json()) as { expiresAt: string };
      addToast({ title: `Link now works until ${when(expiresAt)}`, color: 'success' });
    } catch (err) {
      addToast({ title: `Not extended. ${failureReason(err)}`, color: 'danger' });
    }
    load();
  };

  // The entry holds the order, so editing it is refilling the cart and going to the Mix page.
  const loadTape = (tape: Tape, mode: 'replace' | 'add') => {
    setAsking(null);
    cart.editTape(
      { tapeId: tape.id, title: tape.name || tape.label },
      (tape.requested ?? []).map((track) => ({
        itemId: track.itemId,
        name: track.name,
        artist: track.artist,
      })),
      mode,
    );
    navigate(`/listen/${libraryId}/mix`);
    window.scrollTo(0, 0);
  };

  const editOrder = (tape: Tape) => {
    const wanted = (tape.requested ?? []).map((track) => track.itemId).join(',');
    const have = cart.tracks.map((track) => track.itemId).join(',');
    // Tracks already picked are never thrown away without asking.
    if (have && have !== wanted) setAsking(tape);
    else loadTape(tape, 'replace');
  };

  const actions = (tape: Tape) => (
    <span className="flex flex-wrap gap-1">
      {tape.status === 'live' && (
        <>
          <Button size="sm" variant="light" onPress={() => copyLink(tape)}>
            {copied === tape.id ? 'Copied' : 'Copy link'}
          </Button>
          <Button size="sm" variant="light" onPress={() => extend(tape)}>
            Extend
          </Button>
          <Button
            size="sm"
            variant="light"
            color="danger"
            onPress={() => revoke(tape)}
          >
            Kill
          </Button>
        </>
      )}
      {(tape.requested?.length ?? 0) > 0 && (
        <>
          <Button size="sm" variant="light" onPress={() => editOrder(tape)}>
            Edit this order
          </Button>
          <Button size="sm" variant="flat" onPress={() => setRecall(tape)}>
            {tape.status === 'live' ? 'Make link again' : 'Make link'}
          </Button>
        </>
      )}
      <Button
        size="sm"
        variant="light"
        onPress={() =>
          setNaming({ id: tape.id, value: tape.name || '' })
        }
      >
        {tape.name ? 'Rename' : 'Name this set'}
      </Button>
    </span>
  );

  const nameForm = (tape: Tape) =>
    naming?.id === tape.id && (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Input
          size="sm"
          autoFocus
          aria-label="Set name"
          placeholder="sleep, afterparty, last Friday"
          value={naming.value}
          onValueChange={(value) => setNaming({ id: tape.id, value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void saveName(tape.id, naming.value);
            if (e.key === 'Escape') setNaming(null);
          }}
          className="max-w-xs"
        />
        <Button
          size="sm"
          color="primary"
          onPress={() => void saveName(tape.id, naming.value)}
        >
          Save
        </Button>
        {tape.name && (
          <Button size="sm" variant="light" onPress={() => void saveName(tape.id, '')}>
            Remove name
          </Button>
        )}
        <Button size="sm" variant="light" onPress={() => setNaming(null)}>
          Cancel
        </Button>
      </div>
    );

  const leftOut = (tape: Tape) => (
    <ul className="max-h-24 overflow-auto">
      {(tape.skipped ?? []).map((track) => (
        <li key={track.itemId}>
          "{track.name || 'Untitled'}":{' '}
          {tape.timeline?.dropped.find((drop) => drop.itemId === track.itemId)?.reason ??
            'no reason was recorded'}
        </li>
      ))}
    </ul>
  );

  return (
    <section id="recent-tapes" aria-label="Recent tapes">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{namedOnly ? 'Named sets' : 'Recent tapes'}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <ButtonGroup size="sm" role="group" aria-label="View tapes as">
            {(['cassettes', 'list'] as const).map((option) => (
              <Button
                key={option}
                variant={view === option ? 'solid' : 'flat'}
                color={view === option ? 'primary' : 'default'}
                aria-pressed={view === option}
                onPress={() => chooseView(option)}
              >
                {option === 'list' ? 'List' : 'Cassettes'}
              </Button>
            ))}
          </ButtonGroup>
          <Button size="sm" variant="light" onPress={() => setNamedOnly((only) => !only)}>
            {namedOnly ? 'Show all tapes' : 'Show named sets'}
          </Button>
        </div>
      </div>
      <p className="text-sm text-gray-400 mb-3">
        {namedOnly
          ? 'Named sets are kept even after history rolls over. Make link again records the same order.'
          : 'Every tape is kept here, including the ones whose links have expired. Name one to keep it.'}
      </p>
      {view === 'cassettes' && tapes.length > 0 ? (
        <ul className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))]">
          {tapes.map((tape) => (
            <li key={tape.id} className="flex min-w-0 max-w-md flex-col gap-2 text-sm">
              <CassetteTape
                id={tape.id}
                name={tape.name}
                label={tape.label}
                trackCount={tape.recorded?.length ?? 0}
                date={labelDate(tape.recordedAt)}
                life={tape.status === 'expired' || tape.status === 'revoked' ? 'No longer plays' : lifeLabel(tape)}
                state={tape.status}
                visuals={tape.visualize}
                crossfaded={tape.crossfadeMs > 0}
              />
              {actions(tape)}
              {nameForm(tape)}
              {(tape.skipped?.length ?? 0) > 0 && (
                <details className="text-xs text-amber-300">
                  <summary className="cursor-pointer py-1">Recorded without: {tape.skipped.length}</summary>
                  {leftOut(tape)}
                </details>
              )}
            </li>
          ))}
        </ul>
      ) : (
      <Card className="bg-gray-800">
        <CardBody>
          {tapes.length === 0 ? (
            <p className="text-sm text-gray-400">
              No named sets yet. Name a tape below to keep it as a set.
            </p>
          ) : (
            <ul className="divide-y divide-gray-700">
              {tapes.map((tape) => (
                <li key={tape.id} className="py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block truncate">
                        {tape.name ? (
                          <>
                            <span className="font-medium">{tape.name}</span>
                            <span className="text-gray-500"> · {tape.label}</span>
                          </>
                        ) : (
                          tape.label
                        )}
                      </span>
                      <span className="block truncate text-xs text-gray-400">
                        {[
                          `${(tape.recorded?.length ?? 0)} ${
                            (tape.recorded?.length ?? 0) === 1 ? 'track' : 'tracks'
                          }`,
                          when(tape.recordedAt),
                          lifeLabel(tape),
                          tape.visualize ? 'visuals' : null,
                          tape.crossfadeMs > 0 ? 'crossfaded' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {actions(tape)}
                  </div>

                  {nameForm(tape)}

                  {(tape.skipped?.length ?? 0) > 0 && (
                    <div className="mt-1 text-xs text-amber-300">
                      <p>Recorded without:</p>
                      {leftOut(tape)}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
      )}

      <Modal isOpen={Boolean(asking)} onClose={() => setAsking(null)}>
        <ModalContent>
          <ModalHeader>Your mix cart already has tracks</ModalHeader>
          <ModalBody>
            <p className="text-sm">
              It holds {cart.count} {cart.count === 1 ? 'track' : 'tracks'}. Replace them with “
              {asking?.name || asking?.label}”, or add the tape’s tracks after them? Undo brings back
              what you had.
            </p>
          </ModalBody>
          <ModalFooter className="flex-wrap">
            <Button variant="light" onPress={() => setAsking(null)}>
              Cancel
            </Button>
            <Button variant="flat" onPress={() => asking && loadTape(asking, 'add')}>
              Add after them
            </Button>
            <Button color="primary" onPress={() => asking && loadTape(asking, 'replace')}>
              Replace them
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Recall mints the same kind of capability as any other mix bake. */}
      <AlbumMintModal
        isOpen={Boolean(recall)}
        onClose={() => {
          setRecall(null);
          load();
        }}
        albumId={recall?.id || 'named-set'}
        albumName={recall?.name || recall?.label || 'Set'}
        trackCount={recall?.requested.length || 0}
        streamPath="/listen/cart/stream"
        heading={recall?.name ? `Make link for "${recall.name}"` : 'Make link for this set'}
        bakeBody={{ trackIds: (recall?.requested || []).map((track) => track.itemId) }}
        initialTracks={(recall?.requested || []).map((track) => ({
          itemId: track.itemId,
          name: track.name,
          artist: track.artist,
        }))}
      />
    </section>
  );
}

export default RecentTapesShelf;
