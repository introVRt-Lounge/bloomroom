import React from 'react';
import { Autocomplete, AutocompleteItem } from '@heroui/react';
import { apiFetch } from '../../src/httpRetry';

export interface GenreCount {
  genre: string;
  tracks: number;
}

/** The one genre list: the library index, most tracks first. */
export async function fetchGenres(libraryId: string): Promise<GenreCount[]> {
  const response = await apiFetch(`/music/${libraryId}/index/genres`);
  const data = (await response.json()) as { genres?: GenreCount[] };
  return Array.isArray(data.genres) ? data.genres : [];
}

/** Type to filter: a library has hundreds of genres. */
function GenrePicker({ genres, value, onChange, label, placeholder, ariaLabel, className }: {
  genres: GenreCount[];
  value: string;
  onChange: (genre: string) => void;
  label: string;
  placeholder: string;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <Autocomplete
      label={label}
      placeholder={placeholder}
      aria-label={ariaLabel}
      className={className}
      defaultItems={genres}
      selectedKey={value || null}
      onSelectionChange={(key) => onChange(key ? String(key) : '')}
      allowsCustomValue={false}
    >
      {(item: GenreCount) => (
        <AutocompleteItem key={item.genre} textValue={item.genre}>
          {item.genre}
          <span className="ml-2 text-xs text-gray-500">{item.tracks}</span>
        </AutocompleteItem>
      )}
    </Autocomplete>
  );
}

export default GenrePicker;
