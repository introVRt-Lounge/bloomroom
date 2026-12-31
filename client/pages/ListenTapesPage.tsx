import React from 'react';
import { useParams } from 'react-router-dom';
import ListenTabs from '../components/ListenTabs';
import MixCartPanel from '../components/MixCartPanel';
import RecentTapesShelf from '../components/RecentTapesShelf';

function ListenTapesPage() {
  const { libraryId } = useParams();
  return (
    <>
      <ListenTabs libraryId={libraryId} />
      <div className="w-full p-4 sm:p-8">
        <h1 className="sr-only">Tapes</h1>
        <RecentTapesShelf />
        <MixCartPanel />
      </div>
    </>
  );
}

export default ListenTapesPage;
