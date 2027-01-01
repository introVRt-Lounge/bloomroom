import React from 'react';
import {
  Button,
  Chip,
  Dropdown,
  DropdownItem,
  DropdownMenu,
  DropdownSection,
  DropdownTrigger,
  Tooltip,
} from '@heroui/react';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisVerticalIcon,
  ForwardIcon,
  PlayIcon,
  StarIcon,
} from '@heroicons/react/24/outline';
import { StarIcon as StarSolidIcon } from '@heroicons/react/24/solid';
import { formatRuntime } from '../formatRuntime';
import { SKIP_SECONDS } from '../../src/audio/trackPreview';

/** A search result (a song) or one of its versions; both are pickable tracks. */
export type IndexedRow = {
  itemId: string;
  /** Equal for every version of one song. */
  song: string;
  name: string | null;
  artist: string | null;
  album: string | null;
  albumId: string | null;
  genres?: string[];
  year: number | null;
  runtimeTicks: number | null;
  playCount: number;
  favorite?: boolean;
  bpm: number | null;
  camelot: string | null;
  keyRelation: string | null;
  /** The operator's favourite version of this song. */
  songFavourite?: boolean;
  /** Song rows only: how many versions the library holds. */
  versions?: number;
  /** Song rows only: versions answering the search when this row does not. */
  matchedVersions?: Array<{ itemId: string; name: string | null; bpm: number | null; camelot: string | null }>;
};

export type CartState = 'add' | 'in' | 'other-version';

type Props = {
  row: IndexedRow;
  /** 1 for a song, 2 for a version inside an opened song. */
  level: 1 | 2;
  expanded: boolean;
  isPlaying: boolean;
  isMatch: boolean;
  quest: boolean;
  genre: string;
  cartState: CartState;
  cartFull: boolean;
  /** Set while the operator is choosing the song another track belongs to. */
  joining: boolean;
  showLonger: boolean;
  onToggle: () => void;
  onAudition: () => void;
  onAdd: () => void;
  onGenre: (genre: string) => void;
  onLonger: () => void;
  onFavourite: () => void;
  onSplit: () => void;
  onStartJoin: () => void;
  onMakeMix: () => void;
  onJoinHere: () => void;
};

const metres = (bpm: number | null, camelot: string | null) =>
  [bpm ? `${Math.round(bpm)} BPM` : null, camelot].filter(Boolean).join(' · ');

function SongRow(props: Props) {
  const { row, level, expanded, quest, genre } = props;
  const icon = quest ? 'w-6 h-6' : 'w-4 h-4';
  const size = quest ? 'lg' : 'sm';
  const count = row.versions ?? 1;
  // Put the genre being filtered on first, or a match looks like a mistake.
  const genres = row.genres ?? [];
  const shown = genre ? [genre, ...genres.filter((g) => g !== genre)] : genres;

  // Every genre the library holds for the track, from its file tags.
  const allGenres = genres.length ? genres.join(' · ') : 'No genre tags';

  return (
    <>
      {level === 2 && <span className="ml-4 self-stretch border-l border-gray-700 pl-2" aria-hidden />}
      <Button
        isIconOnly
        size={size}
        variant={props.isPlaying ? 'flat' : 'light'}
        aria-label={props.isPlaying ? `Skip ${SKIP_SECONDS} seconds` : `Audition ${row.name || 'track'}`}
        onPress={props.onAudition}
      >
        {props.isPlaying ? <ForwardIcon className={icon} /> : <PlayIcon className={icon} />}
      </Button>
      <Tooltip content={allGenres} placement="top-start" delay={300} classNames={{ content: 'max-w-sm' }}>
        <span className="min-w-0 grow basis-3/5 sm:basis-0" data-testid="song-row-title">
          <span className="flex items-center gap-2">
            <span className="min-w-0 truncate">
              {row.name || 'Untitled'}
              {row.favorite && <span className="ml-2 text-amber-300" title="Favourite in Jellyfin">★</span>}
              {level === 1 && row.songFavourite && count > 1 && (
                <span className="ml-2 text-xs text-amber-300">favourite version</span>
              )}
              {level === 2 && props.isMatch && <span className="ml-2 text-xs text-sky-300">matches</span>}
            </span>
            {level === 1 && count > 1 && (
              // Negative margins: a target a controller can hit that adds no height to the row.
              <button
                type="button"
                className={`${quest ? '-my-3 h-11 min-w-14' : '-my-2 h-9 min-w-11'} group flex shrink-0 items-center justify-center`}
                aria-expanded={expanded}
                aria-label={`${count} versions of ${row.name || 'this song'}`}
                title={`${count} versions`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onToggle();
                }}
              >
                <span className="flex items-center gap-0.5 rounded-full bg-gray-800 px-1.5 text-xs leading-5 text-gray-300 group-hover:bg-gray-700">
                  {expanded ? <ChevronDownIcon className="h-3 w-3" /> : <ChevronRightIcon className="h-3 w-3" />}
                  {count}
                </span>
              </button>
            )}
          </span>
          {/* No room for columns on a phone. */}
          <span className="block truncate text-xs text-gray-400 sm:hidden">
            {[metres(row.bpm, row.camelot), row.keyRelation].filter(Boolean).join(' · ')}
          </span>
          <span className="block truncate text-xs text-gray-500">
            {[row.artist, row.album, row.year, row.playCount ? `played ${row.playCount}x` : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {level === 1 && row.matchedVersions?.length ? (
            <span className="block truncate text-xs text-sky-300" data-testid="matched-version">
              Matches in: {row.matchedVersions[0].name || 'Untitled'}
              {metres(row.matchedVersions[0].bpm, row.matchedVersions[0].camelot) &&
                ` (${metres(row.matchedVersions[0].bpm, row.matchedVersions[0].camelot)})`}
              {row.matchedVersions.length > 1 && ` and ${row.matchedVersions.length - 1} more`}
            </span>
          ) : null}
        </span>
      </Tooltip>
      <Tooltip content={allGenres} delay={300} classNames={{ content: 'max-w-sm' }}>
        <span className="hidden shrink-0 gap-1 lg:flex">
          {shown.slice(0, 2).map((g) => (
            <Chip key={g} size="sm" variant="flat" className="cursor-pointer" onClick={() => props.onGenre(g)}>
              {g}
            </Chip>
          ))}
        </span>
      </Tooltip>
      <span className="hidden w-14 shrink-0 text-right tabular-nums text-gray-400 sm:block" title="Beats per minute">
        {row.bpm ? Math.round(row.bpm) : '-'}
        <span className="block text-xs text-gray-600">BPM</span>
      </span>
      <span className="hidden w-16 shrink-0 text-right text-gray-400 sm:block" title="Key, in Camelot wheel notation">
        {row.camelot ?? '-'}
        <span className="block text-xs text-gray-600">{row.keyRelation ?? 'key'}</span>
      </span>
      <span className="w-12 shrink-0 text-right text-gray-400">{formatRuntime(row.runtimeTicks)}</span>
      {level === 2 && (
        <Button
          isIconOnly
          size={size}
          variant="light"
          aria-pressed={Boolean(row.songFavourite)}
          aria-label={
            row.songFavourite ? `Stop favouring ${row.name}` : `Make ${row.name} the favourite version`
          }
          onPress={props.onFavourite}
        >
          {row.songFavourite ? (
            <StarSolidIcon className={`${icon} text-amber-300`} />
          ) : (
            <StarIcon className={icon} />
          )}
        </Button>
      )}
      {level === 1 && props.showLonger && (
        <Button
          size={size}
          variant="light"
          className="shrink-0 text-gray-400"
          aria-label={`Find a longer version of ${row.name}`}
          onPress={props.onLonger}
        >
          Longer
        </Button>
      )}
      {props.joining ? (
        <Button size={size} color="primary" variant="flat" className="shrink-0" onPress={props.onJoinHere}>
          Join here
        </Button>
      ) : (
        <Button
          size={size}
          variant="light"
          className="shrink-0"
          isDisabled={props.cartState === 'in' || (props.cartState === 'add' && props.cartFull)}
          onPress={props.onAdd}
        >
          {props.cartState === 'in' ? 'In your mix' : props.cartState === 'other-version' ? 'Swap in' : 'Add'}
        </Button>
      )}
      <Dropdown>
        <DropdownTrigger>
          <Button isIconOnly size={size} variant="light" aria-label={`More for ${row.name || 'track'}`}>
            <EllipsisVerticalIcon className={icon} />
          </Button>
        </DropdownTrigger>
        <DropdownMenu
          aria-label={`More for ${row.name || 'track'}`}
          disabledKeys={level === 2 ? [] : ['split']}
          onAction={(key) => {
            if (key === 'mix') props.onMakeMix();
            else if (key === 'split') props.onSplit();
            else if (key === 'join') props.onStartJoin();
          }}
        >
          <DropdownItem key="mix" description="About 30 minutes, starting with this song">
            Make a mix from this song
          </DropdownItem>
          <DropdownItem key="join">Same song as…</DropdownItem>
          <DropdownItem key="split">Not a version of this song</DropdownItem>
          {/* The same words as the hover tooltip, for touch and Quest. */}
          <DropdownSection title="Genres" className="max-w-64">
            <DropdownItem key="genres" isReadOnly className="cursor-default whitespace-normal">
              {allGenres}
            </DropdownItem>
          </DropdownSection>
        </DropdownMenu>
      </Dropdown>
    </>
  );
}

export default SongRow;
