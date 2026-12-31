import React from 'react';
import { useParams } from 'react-router-dom';
import { Button } from '@heroui/react';
import { isWatchLibrary } from '../../src/jellyfin/libraryModes';
import { useLibraries } from '../LibrariesContext';
import SectionTabs from '../components/SectionTabs';
import LibraryPage from './LibraryPage';

/** Watch opens on titles; the libraries are tabs above them. */
function WatchPage() {
  const { libraryId: routeId } = useParams();
  const { libraries, loading, error } = useLibraries();
  const watch = libraries
    .filter((lib) => isWatchLibrary(lib.type))
    .sort((a, b) => Number(b.type === 'movies') - Number(a.type === 'movies'));
  const libraryId = routeId ?? watch[0]?.itemId;
  const library = watch.find((lib) => lib.itemId === libraryId);

  return (
    <>
      <SectionTabs
        label="Watch"
        tabs={watch.map((lib) => ({
          label: lib.name || 'Unnamed library',
          to: `/library/${lib.itemId}`,
          current: lib.itemId === libraryId,
        }))}
      />
      {/* Waits for the list so the catalogue is fetched once, with its type known. */}
      {libraryId && !loading ? (
        <LibraryPage
          key={libraryId}
          libraryId={libraryId}
          libraryName={library?.name ?? undefined}
          libraryType={library?.type}
        />
      ) : (
        <div className="p-4 sm:p-8 text-center text-gray-400">
          {error ? (
            <div role="alert">
              <p className="text-red-400">Failed to load libraries. Please try again later.</p>
              <Button className="mt-4" color="primary" onPress={() => window.location.reload()}>
                Retry
              </Button>
            </div>
          ) : (
            <p>{loading ? 'Loading…' : 'No movie or TV libraries found on this Jellyfin account.'}</p>
          )}
        </div>
      )}
    </>
  );
}

export default WatchPage;
