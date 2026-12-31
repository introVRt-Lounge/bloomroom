import React from 'react';
import { useLocation } from 'react-router-dom';
import { isListenLibrary } from '../../src/jellyfin/libraryModes';
import { useLibraries } from '../LibrariesContext';
import SectionTabs from './SectionTabs';

/** Albums, Mix and Tapes for one music library. */
function ListenTabs({ libraryId }: { libraryId?: string }) {
  const { pathname } = useLocation();
  const music = useLibraries().libraries.filter((lib) => isListenLibrary(lib.type));
  // An album link names no library, so its tabs lead to the first one.
  const id = libraryId ?? music[0]?.itemId;
  if (!id) return null;
  const name = music.find((lib) => lib.itemId === id)?.name;
  const state = { libraryName: name };
  const base = `/listen/${id}`;
  const tab = (label: string, to: string) => ({ label, to, state, current: pathname.replace(/\/$/, '') === to });

  return (
    <SectionTabs
      label="Listen"
      tabs={[
        { ...tab('Albums', base), current: pathname.startsWith('/album/') || pathname.replace(/\/$/, '') === base },
        tab('Mix', `${base}/mix`),
        tab('Tapes', `${base}/tapes`),
        ...(music.length > 1 ? [{ label: 'Change library', to: '/listen', current: false }] : []),
      ]}
    />
  );
}

export default ListenTabs;
