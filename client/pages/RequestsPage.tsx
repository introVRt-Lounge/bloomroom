import React from 'react';
import AlbumReadyToastWatcher from '../components/AlbumReadyToastWatcher';
import AlbumRequestPanel from '../components/AlbumRequestPanel';
import MovieReadyToastWatcher from '../components/MovieReadyToastWatcher';
import MovieRequestPanel from '../components/MovieRequestPanel';
import WantShelf from '../components/WantShelf';
import { useSiteConfig } from '../SiteConfigContext';

/** One place to ask for something and to see what is still wanted. */
function RequestsPage() {
  const site = useSiteConfig();
  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-8">
      <h1 className="mb-6 text-2xl font-bold sm:text-3xl">Requests</h1>
      {site.movieRequestsEnabled && (
        <section className="mb-10" aria-label="Movie requests">
          <h2 className="mb-2 text-lg font-semibold">Movies</h2>
          <MovieRequestPanel intro="Ask for a movie the library does not have." />
          <WantShelf endpoint="/api/movie-requests" heading="Wanted movies" />
          <MovieReadyToastWatcher />
        </section>
      )}
      {site.albumRequestsEnabled && (
        <section aria-label="Album requests">
          <h2 className="mb-2 text-lg font-semibold">Albums</h2>
          <AlbumRequestPanel intro="Ask for an album the library does not have." />
          <WantShelf endpoint="/api/album-requests" heading="Wanted albums" />
          <AlbumReadyToastWatcher />
        </section>
      )}
    </div>
  );
}

export default RequestsPage;
