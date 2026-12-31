import React, { useEffect, useState } from 'react';
import { Button } from '@heroui/react';
import AlbumMintModal from './AlbumMintModal';
import GenrePicker, { fetchGenres, type GenreCount } from './GenrePicker';

/** A radio mix from one genre, as a way to start a mix. */
function GenreRadio({ libraryId }: { libraryId: string }) {
  const [genres, setGenres] = useState<GenreCount[]>([]);
  const [genre, setGenre] = useState('');
  const [open, setOpen] = useState(false);
  const [mixOpen, setMixOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchGenres(libraryId)
      .then((list) => {
        if (!cancelled) setGenres(list);
      })
      .catch((err) => {
        console.error('Error fetching music genres:', err);
        if (!cancelled) setGenres([]);
      });
    return () => {
      cancelled = true;
    };
  }, [libraryId]);

  return (
    <>
      <Button variant="bordered" aria-expanded={open} onPress={() => setOpen((was) => !was)}>
        Genre radio
      </Button>
      {open && (
        <div className="order-last flex w-full max-w-xl flex-col gap-3 sm:flex-row sm:items-center">
          {genres.length > 0 ? (
            <>
              <GenrePicker
                label="Genre mix"
                placeholder="Pick a genre"
                ariaLabel="Genre mix genre"
                genres={genres}
                value={genre}
                onChange={setGenre}
                className="flex-1"
              />
              <Button color="primary" isDisabled={!genre} onPress={() => setMixOpen(true)}>
                Start genre mix
              </Button>
            </>
          ) : (
            <p className="text-sm text-gray-400">No genres found in this library yet.</p>
          )}
        </div>
      )}
      {genre && (
        <AlbumMintModal
          isOpen={mixOpen}
          onClose={() => setMixOpen(false)}
          albumId={genre}
          albumName={`${genre} genre mix`}
          trackCount={20}
          heading="Genre mix radio"
          record
          previewPath={`/music/${libraryId}/genres/${encodeURIComponent(genre)}/mix`}
          streamPath={`/music/${libraryId}/genres/${encodeURIComponent(genre)}/mix`}
        />
      )}
    </>
  );
}

export default GenreRadio;
