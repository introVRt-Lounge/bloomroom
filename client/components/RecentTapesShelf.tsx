/**
 * Recent tapes: the Listen recording history, and the named tapes kept out of it.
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
import { useNavigate, useParams } from 'react-router-dom';
import { apiFetch, failureReason } from '../../src/httpRetry';
import type { TapeContributor } from '../../src/audio/tapeContributors';
import Contributors from './Contributors';
import { useMixCart } from '../MixCartContext';
import AlbumMintModal from './AlbumMintModal';
import { useSiteConfig } from '../SiteConfigContext';
import CassetteTape from './CassetteTape';

type View = 'cassettes' | 'list';
const VIEW_KEY = 'listen.tapesView.v1';

const SHOW_DEAD_KEY = 'listen.showDeadTapes.v1';

function storedShowDead(): boolean {
  try {
    return window.localStorage.getItem(SHOW_DEAD_KEY) === 'yes';
  } catch {
    return false;
  }
}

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
  /** Set while the tape is shown in the Discord Activity. */
  inDiscordAt?: string | null;
  proxyId: string | null;
  recordedAt: string;
  expiresAt: string | null;
  status: 'live' | 'expired' | 'revoked' | 'failed';
  error?: string;
  contributors?: TapeContributor[];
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
  if (tape.status === 'revoked') return 'Link off';
  if (tape.status === 'failed') return tape.error || 'Failed';
  if (tape.status === 'expired') return 'Expired';
  if (!tape.expiresAt) return 'Link live';
  const remainingMs = new Date(tape.expiresAt).getTime() - Date.now();
  if (!Number.isFinite(remainingMs)) return 'Link live';
  const hours = Math.round(remainingMs / 3_600_000);
  if (hours < 1) return 'Expires within the hour';
  if (hours < 48) return `Expires in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return `Expires ${when(tape.expiresAt)}`;
}

function RecentTapesShelf() {
  const { discordActivityEnabled } = useSiteConfig();
  const cart = useMixCart();
  const navigate = useNavigate();
  const { libraryId } = useParams();
  /** A tape waiting on what to do with the tracks already in the cart. */
  const [asking, setAsking] = useState<Tape | null>(null);
  const [tapes, setTapes] = useState<Tape[]>([]);
  const [canDelete, setCanDelete] = useState(false);
  const [deleting, setDeleting] = useState<Tape | null>(null);
  const [copied, setCopied] = useState('');
  const [namedOnly, setNamedOnly] = useState(false);
  const [naming, setNaming] = useState<{ id: string; value: string } | null>(null);
  const [recall, setRecall] = useState<Tape | null>(null);
  const [view, setView] = useState<View>(storedView);

  const [showDead, setShowDead] = useState(storedShowDead);

  const chooseShowDead = (next: boolean) => {
    setShowDead(next);
    try {
      window.localStorage.setItem(SHOW_DEAD_KEY, next ? 'yes' : 'no');
    } catch {
      // Private browsing: the choice lasts for this visit.
    }
  };

  const chooseView = (next: View) => {
    setView(next);
    try {
      window.localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Private browsing: the choice lasts for this visit.
    }
  };

  const load = useCallback(() => {
    // As far back as the server gives: hiding dead tapes must not hide older live ones.
    const query = namedOnly ? '?limit=50&named=true' : '?limit=50';
    apiFetch(`/listen/ledger/recent${query}`)
      .then((response) => response.json())
      .then((data: { tapes?: Tape[]; canDelete?: boolean }) => {
        setCanDelete(data.canDelete === true);
        setTapes(Array.isArray(data.tapes) ? data.tapes : []);
      })
      .catch((err) => {
        setTapes([]);
        addToast({ title: `Could not load your tapes. ${failureReason(err)}`, color: 'danger' });
      });
  }, [namedOnly]);

  // A recording that just finished empties the cart: show it here too.
  useEffect(load, [load, cart.recorded]);

  if (tapes.length === 0 && !namedOnly) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-gray-400">No tapes yet. Every tape you record from a mix is kept here.</p>
        <Button color="primary" onPress={() => navigate(`/listen/${libraryId}/mix`)}>
          Build a mix
        </Button>
      </div>
    );
  }

  // A killed, expired or failed tape is hidden until asked for, never removed.
  // Named sets show all of theirs: that is where a kept tape is looked up.
  const dead = tapes.filter((tape) => tape.status !== 'live');
  const shown = namedOnly || showDead ? tapes : tapes.filter((tape) => tape.status === 'live');
  const hiddenNamed = !namedOnly && !showDead && dead.some((tape) => tape.name);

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
    await apiFetch(`/streams/${tape.proxyId}/revoke`, { method: 'POST' }, { repeatable: true })
      .then(() => {
        if (!showDead && !namedOnly) addToast({ title: 'Link turned off. The tape is under Show dead tapes.' });
      })
      .catch((err) => addToast({ title: `Link still live. ${failureReason(err)}`, color: 'danger' }));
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

  const share = async (tape: Tape, on: boolean) => {
    await apiFetch(
      `/listen/ledger/${tape.id}/share`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) },
      { repeatable: true },
    ).catch((err) => addToast({ title: `${on ? 'Not showing' : 'Still showing'} in Discord. ${failureReason(err)}`, color: 'danger' }));
    load();
  };

  const deleteTape = async (tape: Tape) => {
    setDeleting(null);
    await apiFetch(`/listen/ledger/${tape.id}`, { method: 'DELETE' })
      .then(() => addToast({ title: 'Tape deleted' }))
      .catch((err) => addToast({ title: `Not deleted. ${failureReason(err)}`, color: 'danger' }));
    load();
  };

  // A row of its own under the other actions, kept blank where there is nothing to show there.
  const discordRow = (tape: Tape, aligned: boolean) => {
    if (!discordActivityEnabled) return null;
    const shared = Boolean(tape.inDiscordAt);
    if (!shared && tape.status !== 'live') {
      return aligned ? <span className="col-span-3 h-8" aria-hidden="true" /> : null;
    }
    return (
      <span className={`${aligned ? 'col-span-3 justify-center' : ''} flex min-h-8 flex-wrap items-center gap-2`}>
        {shared && (
          <span className={tape.status === 'live' ? 'text-emerald-300' : 'text-amber-300'}>
            {tape.status === 'live' ? 'Showing in Discord' : 'Expired: not showing in Discord'}
          </span>
        )}
        <Button size="sm" variant={shared ? 'light' : 'flat'} onPress={() => share(tape, !shared)}>
          {shared ? 'Hide from Discord' : 'Show in Discord'}
        </Button>
      </span>
    );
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

  // Under a cassette every button keeps its own cell, so a rack lines up
  // whatever state its tapes are in.
  const actions = (tape: Tape, aligned = false) => {
    const cell = aligned ? 'min-w-0 px-1' : '';
    const orderable = (tape.requested?.length ?? 0) > 0;
    return (
      <span className={aligned ? 'grid grid-cols-3 gap-1' : 'flex flex-wrap gap-1'}>
        {tape.status === 'live' ? (
          <>
            <Button size="sm" variant="light" className={cell} onPress={() => copyLink(tape)}>
              {copied === tape.id ? 'Copied' : 'Copy link'}
            </Button>
            <Button size="sm" variant="light" className={cell} onPress={() => extend(tape)}>
              Extend
            </Button>
            <Button size="sm" variant="light" color="danger" className={cell} onPress={() => revoke(tape)}>
              Turn off link
            </Button>
          </>
        ) : (
          aligned && <span className="col-span-3 h-8" aria-hidden="true" />
        )}
        {orderable ? (
          <>
            <Button size="sm" variant="light" className={cell} onPress={() => editOrder(tape)}>
              Edit a copy
            </Button>
            <Button size="sm" variant="flat" className={cell} onPress={() => setRecall(tape)}>
              Record again
            </Button>
          </>
        ) : (
          aligned && <span className="col-span-2" aria-hidden="true" />
        )}
        <Button
          size="sm"
          variant="light"
          className={cell}
          onPress={() => setNaming({ id: tape.id, value: tape.name || '' })}
        >
          {tape.name ? 'Rename' : 'Name this tape'}
        </Button>
        {discordRow(tape, aligned)}
        {canDelete && (
          <Button
            size="sm"
            variant="light"
            color="danger"
            className={aligned ? 'col-span-3 justify-self-center' : ''}
            onPress={() => setDeleting(tape)}
          >
            Delete this tape
          </Button>
        )}
      </span>
    );
  };

  const nameForm = (tape: Tape) =>
    naming?.id === tape.id && (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Input
          size="sm"
          autoFocus
          aria-label="Tape name"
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
        <h2 className="text-lg font-semibold">{namedOnly ? 'Named tapes' : 'Recent tapes'}</h2>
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
            {namedOnly ? 'Show all tapes' : 'Show named tapes'}
          </Button>
        </div>
      </div>
      <p className="text-sm text-gray-400 mb-3">
        {namedOnly
          ? 'Named tapes are kept even as older ones drop away. Record again uses the same track order.'
          : 'Every tape is kept, including dead ones. Name one to keep it.'}
      </p>
      {!namedOnly && dead.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-gray-400">
          <Button size="sm" variant="flat" aria-pressed={showDead} onPress={() => chooseShowDead(!showDead)}>
            {showDead ? 'Hide' : 'Show'} dead tapes ({dead.length})
          </Button>
          {hiddenNamed && <span>Named ones are also under Show named tapes.</span>}
        </div>
      )}
      {view === 'cassettes' && shown.length > 0 ? (
        <ul className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))]">
          {shown.map((tape) => (
            <li key={tape.id} className="flex min-w-0 max-w-md flex-col gap-2 text-sm">
              <CassetteTape
                id={tape.id}
                name={tape.name}
                contributors={tape.contributors}
                label={tape.label}
                trackCount={tape.recorded?.length ?? 0}
                date={labelDate(tape.recordedAt)}
                life={
                  tape.status === 'live'
                    ? lifeLabel(tape)
                    : tape.status === 'failed'
                      ? 'Recording failed'
                      : 'No longer plays'
                }
                state={tape.status}
                visuals={tape.visualize}
                crossfaded={tape.crossfadeMs > 0}
                previewUrl={tape.proxyId ? `/v/${tape.proxyId}` : undefined}
              />
              {actions(tape, true)}
              {nameForm(tape)}
              {tape.status === 'failed' && tape.error && (
                <details className="text-xs text-amber-300">
                  <summary className="cursor-pointer py-1">Why it failed</summary>
                  <p className="break-words">{tape.error}</p>
                </details>
              )}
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
          {shown.length === 0 ? (
            <p className="text-sm text-gray-400">
              {namedOnly ? 'No named tapes yet. Name a tape to keep it.' : 'No live tapes right now.'}
            </p>
          ) : (
            <ul className="divide-y divide-gray-700">
              {shown.map((tape) => (
                <li key={tape.id} className="py-2 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Contributors contributors={tape.contributors} />
                    <span className="min-w-0 flex-1">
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

      <Modal isOpen={Boolean(deleting)} onClose={() => setDeleting(null)}>
        <ModalContent>
          <ModalHeader>Delete this tape?</ModalHeader>
          <ModalBody>
            <p className="text-sm">
              “{deleting?.name || deleting?.label}” goes for everyone: its link stops working, it leaves the
              tape list and Discord, and its recording is removed. This can’t be undone.
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="light" onPress={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button color="danger" onPress={() => deleting && void deleteTape(deleting)}>
              Delete
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      <Modal isOpen={Boolean(asking)} onClose={() => setAsking(null)}>
        <ModalContent>
          <ModalHeader>Your mix already has tracks</ModalHeader>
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
        albumName={recall?.name || recall?.label || 'Tape'}
        trackCount={recall?.requested.length || 0}
        streamPath="/listen/cart/stream"
        heading={recall?.name ? `Record "${recall.name}" again` : 'Record this tape again'}
        bakeBody={{ trackIds: (recall?.requested || []).map((track) => track.itemId), from: recall?.id }}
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
