import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  ModalContent,
  ModalHeader,
  ModalBody,
  ModalFooter,
  Button,
  Select,
  SelectItem,
  Checkbox,
} from '@heroui/react';
import { useSiteConfig } from '../SiteConfigContext';
import { fetchUiConfig, type StreamDurationOption } from '../uiConfig';
import { apiFetch, failureReason } from '../../src/httpRetry';
import FrameStrip from './FrameStrip';
import BakeStages from './BakeStages';
import type { BakeStage } from '../../src/audio/bakeStages';

interface AlbumMintModalProps {
  isOpen: boolean;
  onClose: () => void;
  albumId: string;
  albumName: string;
  trackCount: number;
  streamPath?: string;
  heading?: string;
  /** The result is a tape of a mix, so the button says so. */
  record?: boolean;
  previewPath?: string;
  /** Merged into the bake POST body — the mix cart sends its running order here. */
  bakeBody?: Record<string, unknown>;
  /** Running order to show before the bake reports its own track rows. */
  /** Set when the caller has already shown what these options do; no toggles. */
  fixedOptions?: { crossfade: boolean; beatmatch: boolean; continuous: boolean; reorder: boolean; keyShift: boolean };
  initialTracks?: BakeTrack[];
  /** What this set does, as the review screen told it; repeated while recording. */
  story?: string[];
  /** Called once the recording has its link; never on failure. */
  onBaked?: () => void;
}

type BakeTrack = {
  itemId: string;
  name: string | null;
  artist: string | null;
  stage?: string;
  percent?: number;
};

type BakeProgress = {
  phase?: string;
  label?: string;
  stages?: BakeStage[];
  etaAt?: string;
};

/** The running order and what was left out, as far as the bake has decided them. */
type BakeOrder = {
  tracks?: Array<{ itemId: string }>;
  dropped?: Array<{ itemId: string; reason: string }>;
};

const STAGE_LABEL: Record<string, string> = {
  waiting: 'Waiting',
  downloading: 'Downloading',
  checking: 'Checking audio',
  normalizing: 'Normalizing',
  ready: 'Ready to join',
  skipped: 'Left out',
  joining: 'Joining',
  done: 'Joined',
};

/** TTL in clock terms. "24 hours" invites a link that dies mid-event. */
function expiryLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const sameDay = date.toDateString() === new Date().toDateString();
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return `${time} today`;
  return `${date.toLocaleDateString([], { weekday: 'long' })} ${time}`;
}

function stageLabel(track: BakeTrack): string {
  const stage = track.stage || 'waiting';
  const base = STAGE_LABEL[stage] || stage;
  if (stage === 'joining' && typeof track.percent === 'number') {
    return `${base} ${Math.max(0, Math.min(100, Math.round(track.percent)))}%`;
  }
  return base;
}

function AlbumMintModal({
  isOpen,
  onClose,
  albumId,
  albumName,
  trackCount,
  streamPath,
  heading,
  record,
  previewPath,
  bakeBody,
  initialTracks,
  story,
  fixedOptions,
  onBaked,
}: AlbumMintModalProps) {
  const { visualsEnabled, djAnalyzerEnabled } = useSiteConfig();
  const [generatedUrl, setGeneratedUrl] = useState('');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The track list failing to load is not the bake failing. They shared one
  // slot, so a dead preview read as a dead bake while the bake ran on fine.
  const [previewError, setPreviewError] = useState<string | null>(null);
  // A bake that finished without something you asked for is not an error, but
  // you still have to be told which thing you did not get.
  const [warning, setWarning] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [progress, setProgress] = useState<BakeProgress | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [frames, setFrames] = useState<string[]>([]);
  /** What the last bake was of, so reopening it still shows its link and frames. */
  const baked = useRef('');
  const [durations, setDurations] = useState<StreamDurationOption[]>([
    { id: '24h', label: '24 hours', hours: 24, extended: false },
  ]);
  const [ttlHours, setTtlHours] = useState(24);
  const [extendedGated, setExtendedGated] = useState(false);
  const [mixTracks, setMixTracks] = useState<BakeTrack[]>([]);
  const [mixSeed, setMixSeed] = useState('');
  const [mixCount, setMixCount] = useState(20);
  const [mixCanExtend, setMixCanExtend] = useState(false);
  const [mixMax, setMixMax] = useState(100);
  const [extending, setExtending] = useState(false);
  const [visualize, setVisualize] = useState(false);
  const [crossfade, setCrossfade] = useState(false);
  const [beatmatch, setBeatmatch] = useState(false);
  const [continuous, setContinuous] = useState(false);
  const [reorder, setReorder] = useState(true);
  const [keyShift, setKeyShift] = useState(false);
  const [proxyId, setProxyId] = useState('');
  const [revoking, setRevoking] = useState(false);
  const [revoked, setRevoked] = useState(false);

  const [order, setOrder] = useState<BakeOrder | null>(null);
  const skipped = mixTracks.filter((track) => track.stage === 'skipped');
  const dropReasons = Object.fromEntries((order?.dropped ?? []).map((drop) => [drop.itemId, drop.reason]));
  // Once the mix is planned, list it as it plays, with what was left out last.
  const played = new Map((order?.tracks ?? []).map((track, at) => [track.itemId, at]));
  const listed = played.size
    ? [...mixTracks].sort((a, b) => (played.get(a.itemId) ?? played.size) - (played.get(b.itemId) ?? played.size))
    : mixTracks;
  const inMix = mixTracks.length - skipped.length;

  const copyPlayLink = async () => {
    try {
      await navigator.clipboard.writeText(generatedUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {
      window.prompt('Copy this link', generatedUrl);
    }
  };

  /** A link pasted into the wrong room stays public until its TTL without this. */
  const killLink = async () => {
    if (!proxyId) return;
    setRevoking(true);
    try {
      await apiFetch(`/streams/${proxyId}/revoke`, { method: 'POST' }, { repeatable: true });
      setRevoked(true);
      setGeneratedUrl('');
      setProxyId('');
    } catch (err) {
      setError(`Could not turn off this link. ${failureReason(err)}`);
    } finally {
      setRevoking(false);
    }
  };

  const loadMix = async (seed: string, count: number, cancelled: () => boolean) => {
    if (!previewPath) return;
    const url = `${previewPath}?seed=${encodeURIComponent(seed)}&count=${count}`;
    const response = await apiFetch(url);
    const data = (await response.json().catch(() => ({}))) as {
      tracks?: Array<{ itemId: string; name: string | null; artist: string | null }>;
      seed?: string;
      count?: number;
      canExtend?: boolean;
      max?: number;
      error?: string;
    };
    if (cancelled()) return;
    if (!Array.isArray(data.tracks)) {
      throw new Error(data.error || 'Could not build this mix');
    }
    setPreviewError(null);
    setMixTracks(data.tracks);
    setMixSeed(typeof data.seed === 'string' ? data.seed : seed);
    setMixCount(typeof data.count === 'number' ? data.count : data.tracks.length);
    setMixCanExtend(Boolean(data.canExtend));
    if (typeof data.max === 'number') setMixMax(data.max);
  };

  const target = JSON.stringify([albumId, previewPath, bakeBody, fixedOptions]);

  useEffect(() => {
    if (!isOpen) return;
    if (baked.current === target && (loading || generatedUrl)) return;
    setFrames([]);
    setGeneratedUrl('');
    setExpiresAt(null);
    setError(null);
    setPreviewError(null);
    setCopied(false);
    setProgress(null);
    setMixTracks(initialTracks || []);
    setOrder(null);
    setMixCanExtend(false);
    setMixCount(20);
    setVisualize(false);
    setCrossfade(fixedOptions?.crossfade ?? false);
    setBeatmatch(fixedOptions?.beatmatch ?? false);
    setContinuous(fixedOptions?.continuous ?? false);
    setReorder(fixedOptions?.reorder ?? true);
    setKeyShift(fixedOptions?.keyShift ?? false);
    setProxyId('');
    setRevoked(false);
    let cancelled = false;
    fetchUiConfig().then((cfg) => {
      if (cancelled) return;
      setDurations(cfg.streamUrlDurations);
      setTtlHours(cfg.streamUrlDefaultHours);
      setExtendedGated(cfg.streamUrlExtendedRoleGated);
    });
    if (previewPath) {
      const seed = `mix${Math.random().toString(36).slice(2, 10)}`;
      setMixSeed(seed);
      loadMix(seed, 20, () => cancelled).catch((err) => {
        if (!cancelled) {
          setPreviewError(`Could not build this mix. ${failureReason(err)}`);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [isOpen, albumId, previewPath]);

  const extendMix = async () => {
    if (!mixSeed || !mixCanExtend) return;
    setExtending(true);
    setError(null);
    try {
      await loadMix(mixSeed, mixCount + 20, () => false);
    } catch (err) {
      setPreviewError(`Could not extend this mix. ${failureReason(err)}`);
    } finally {
      setExtending(false);
    }
  };

  const handleBake = async () => {
    setWarning(null);
    setLoading(true);
    setError(null);
    setPreview(null);
    setFrames([]);
    setOrder(null);
    baked.current = target;
    setProgress({ phase: 'queued', label: 'Starting…' });
    try {
      const response = await apiFetch(streamPath || `/albums/${albumId}/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          previewPath
            ? { ttlHours, seed: mixSeed, count: mixCount, visualize, crossfade, beatmatch, continuous, reorder, keyShift, ...bakeBody }
            : { ttlHours, visualize, crossfade, beatmatch, continuous, reorder, keyShift, ...bakeBody },
        ),
      });
      let data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const statusUrl =
        typeof data.statusUrl === 'string'
          ? data.statusUrl
          : `/albums/jobs/${String(data.jobId || '')}`;
      const deadline = Date.now() + 60 * 60 * 1000;
      const showFrames = () => {
        if (Array.isArray(data.frames)) {
          setFrames(data.frames.map((n) => `${statusUrl}/frames/${n}.jpg`));
        }
      };
      while (Date.now() < deadline) {
        const status = typeof data.status === 'string' ? data.status : '';
        if (status === 'ready' && typeof data.proxyId === 'string') {
          if (Array.isArray(data.tracks)) {
            setMixTracks(data.tracks as BakeTrack[]);
          }
          break;
        }
        if (status === 'failed') {
          throw new Error(
            (typeof data.error === 'string' && data.error) || 'Could not make the link',
          );
        }
        const rawProgress = data.progress;
        if (rawProgress && typeof rawProgress === 'object') {
          const p = rawProgress as BakeProgress;
          setProgress({
            phase: typeof p.phase === 'string' ? p.phase : status,
            label: typeof p.label === 'string' ? p.label : 'Working…',
            stages: Array.isArray(p.stages) ? p.stages : undefined,
            etaAt: typeof p.etaAt === 'string' ? p.etaAt : undefined,
          });
        } else {
          setProgress({
            phase: status,
            label: status === 'baking' ? 'Preparing tracks for the MP4…' : 'Queued…',
          });
        }
        if (data.timeline) setOrder(data.timeline as BakeOrder);
        if (Array.isArray(data.tracks)) {
          setMixTracks(data.tracks as BakeTrack[]);
        }
        showFrames();
        setPreview(
          typeof data.previewSeq === 'number' ? `${statusUrl}/preview.jpg?n=${data.previewSeq}` : null,
        );
        await new Promise((r) => setTimeout(r, 800));
        const poll = await apiFetch(statusUrl);
        data = (await poll.json().catch(() => ({}))) as Record<string, unknown>;
      }
      if (data.status !== 'ready' || typeof data.proxyId !== 'string') {
        throw new Error('Timed out while making the link');
      }
      showFrames();
      if (data.timeline) setOrder(data.timeline as BakeOrder);
      setWarning(typeof data.warning === 'string' && data.warning ? data.warning : null);
      const url = `${window.location.origin}/v/${data.proxyId}`;
      setGeneratedUrl(url);
      setProxyId(data.proxyId);
      onBaked?.();
      setExpiresAt(typeof data.expiresAt === 'string' ? data.expiresAt : null);
      setProgress({ phase: 'ready', label: 'Ready' });
      if (Array.isArray(data.tracks)) {
        setMixTracks(data.tracks as BakeTrack[]);
      }
      if (navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 3000);
        } catch {
          // Keep the minted URL on screen when the clipboard is blocked.
        }
      }
    } catch (err) {
      console.error('Album mint failed:', err);
      setProgress(null);
      setError(err instanceof Error ? err.message : 'Could not make the link');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="lg">
      <ModalContent>
        <ModalHeader>{heading || 'Make link'}</ModalHeader>
        <ModalBody>
          <p className="text-gray-300">
            {albumName} · {skipped.length ? `${inMix} of ${mixTracks.length}` : mixTracks.length || trackCount}{' '}
            {(mixTracks.length || trackCount) === 1 ? 'track' : 'tracks'} joined into one MP4.
            The headset gets one link, the same paste flow as movies.
          </p>
          {mixTracks.length > 0 && (
            <ol className="max-h-56 overflow-auto text-sm text-gray-300 space-y-1">
              {listed.map((track, index) => (
                <li
                  key={track.itemId}
                  className={`flex items-start justify-between gap-3 rounded px-2 py-1 ${
                    track.stage === 'joining' ? 'bg-blue-950/60 text-blue-100' : ''
                  }`}
                >
                  <span>
                    {track.stage === 'skipped' ? '– ' : `${index + 1}. `}
                    {track.artist ? `${track.artist} - ` : ''}
                    {track.name || 'Untitled'}
                  </span>
                  <span className="shrink-0 text-xs text-gray-400">{stageLabel(track)}</span>
                </li>
              ))}
            </ol>
          )}
          {previewPath && mixCanExtend && !generatedUrl && (
            <div className="rounded border border-gray-700 p-3">
              <p className="text-sm text-gray-300">
                Add another 20 tracks to this mix? This mix can grow to {mixMax} tracks.
              </p>
              <Button className="mt-2" size="sm" variant="flat" isLoading={extending} onPress={extendMix}>
                Add another 20
              </Button>
            </div>
          )}
          <Checkbox color="secondary"
            isSelected={visualize}
            isDisabled={!visualsEnabled}
            onValueChange={setVisualize}
            size="sm"
            classNames={{ label: 'text-sm text-gray-200' }}
          >
            Add visualizations
          </Checkbox>
          {!visualsEnabled && (
            <p className="text-xs text-gray-400">
              Visuals are off: this server has no visual renderer set up.
            </p>
          )}
          {!fixedOptions && (mixTracks.length || trackCount) > 1 && (
            <Checkbox color="secondary"
              isSelected={crossfade}
              onValueChange={setCrossfade}
              size="sm"
              classNames={{ label: 'text-sm text-gray-200' }}
            >
              DJ join: crossfade tracks into one
            </Checkbox>
          )}
          {!fixedOptions && (mixTracks.length || trackCount) > 1 && crossfade && (
            <Checkbox color="secondary"
              isSelected={beatmatch}
              isDisabled={!djAnalyzerEnabled}
              onValueChange={setBeatmatch}
              size="sm"
              className="ml-6"
              classNames={{ label: 'text-sm text-gray-200' }}
            >
              Beat-match tempos before the join
            </Checkbox>
          )}
          {!fixedOptions && (mixTracks.length || trackCount) > 1 && crossfade && (
            <Checkbox color="secondary"
              isSelected={continuous}
              isDisabled={!djAnalyzerEnabled}
              onValueChange={setContinuous}
              size="sm"
              className="ml-6"
              classNames={{ label: 'text-sm text-gray-200' }}
            >
              Continuous mix: cut intros and outros, switch on a phrase
            </Checkbox>
          )}
          {!fixedOptions && (mixTracks.length || trackCount) > 2 && crossfade && continuous && (
            <Checkbox color="secondary"
              isSelected={reorder}
              onValueChange={setReorder}
              size="sm"
              className="ml-12"
              classNames={{ label: 'text-sm text-gray-200' }}
            >
              Let the mix choose the track order from key and tempo
            </Checkbox>
          )}
          {!fixedOptions && (mixTracks.length || trackCount) > 1 && crossfade && (beatmatch || continuous) && (
            <Checkbox color="secondary"
              isSelected={keyShift}
              isDisabled={!djAnalyzerEnabled}
              onValueChange={setKeyShift}
              size="sm"
              className="ml-6"
              classNames={{ label: 'text-sm text-gray-200' }}
            >
              Key shift: move a track one semitone when that fixes a key clash (keys are detected, so check by ear)
            </Checkbox>
          )}
          {!djAnalyzerEnabled && !fixedOptions && crossfade && (
            <p className="ml-6 text-xs text-gray-400">
              Tempo matching is off: this server has no DJ analyser set up.
            </p>
          )}
          <Select
            label="Link lifetime"
            selectedKeys={new Set([String(ttlHours)])}
            onSelectionChange={(keys) => {
              const first = Array.from(keys)[0];
              const hours = Number(first);
              if (Number.isFinite(hours)) setTtlHours(hours);
            }}
          >
            {durations.map((opt) => (
              <SelectItem key={String(opt.hours)} textValue={opt.label}>
                {opt.label}
                {opt.extended && extendedGated ? ' (admin)' : ''}
              </SelectItem>
            ))}
          </Select>
          {progress && (
            <div className="space-y-2">
              {progress.stages && progress.phase !== 'ready' && (
                <BakeStages stages={progress.stages} etaAt={progress.etaAt} />
              )}
              <p className="text-sm text-blue-300">{progress?.label}</p>
              {story && story.length > 0 && progress.phase !== 'ready' && (
                <ul className="space-y-1 text-sm text-gray-300" aria-label="What is being recorded">
                  {story.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
              {preview && progress.phase !== 'ready' && (
                <figure className="space-y-1">
                  <img
                    src={preview}
                    alt="Latest frame of your video as it renders"
                    className="aspect-video w-full rounded-lg bg-black object-cover"
                  />
                  <figcaption className="lounge-eyebrow">Rendering now</figcaption>
                </figure>
              )}
            </div>
          )}
          {previewError && (
            <p className="text-sm text-amber-400" role="status">
              Track list unavailable: {previewError}
              {progress ? ' — it is still being made.' : ''}
            </p>
          )}
          {error && (
            <p className="text-sm text-red-400" role="alert">
              {error}
            </p>
          )}
          {/* The bake succeeded; it just could not do everything asked of it. */}
          {warning && (
            <p className="text-sm text-amber-400" role="status">
              {warning}
            </p>
          )}
          {/* A dropped track used to be a per-track stage that scrolled past. State the delta. */}
          {generatedUrl && skipped.length > 0 && (
            <div className="text-sm text-amber-300" role="status">
              <p>
                This tape has {inMix} of {mixTracks.length} tracks. Left
                out:
              </p>
              <ul className="mt-1 max-h-40 space-y-1 overflow-auto">
                {skipped.map((track) => (
                  <li key={track.itemId}>
                    "{track.name || 'Untitled'}": {dropReasons[track.itemId] ?? 'no reason was recorded'}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {generatedUrl && (
            <div>
              <p className="text-sm text-gray-400 mb-1">Paste into the VRChat video player</p>
              <input
                className="w-full rounded bg-gray-900 px-3 py-2 text-sm"
                readOnly
                value={generatedUrl}
                aria-label="Your link"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button size="sm" color="primary" onPress={copyPlayLink}>
                  {copied ? 'Copied' : 'Copy link'}
                </Button>
                <Button
                  size="sm"
                  variant="light"
                  color="danger"
                  isLoading={revoking}
                  onPress={killLink}
                >
                  Turn off link
                </Button>
              </div>
              {expiresAt && (
                <p className="text-xs text-gray-500 mt-2">
                  Anyone with this link can play it until {expiryLabel(expiresAt)}. After that it
                  stops working.
                </p>
              )}
              {revoked && (
                <p className="text-xs text-red-300 mt-1" role="status">
                  Link turned off. The file is gone; record it again to make a new one.
                </p>
              )}
            </div>
          )}
          <FrameStrip frames={frames} />
        </ModalBody>
        <ModalFooter>
          <Button variant="light" onPress={onClose}>
            Close
          </Button>
          <Button color="primary" isLoading={loading} onPress={handleBake}>
            {record
              ? generatedUrl ? 'Record again' : 'Record and get link'
              : generatedUrl ? 'Make link again' : 'Make link'}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}

export default AlbumMintModal;
