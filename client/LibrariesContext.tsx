import React, { createContext, useContext, useEffect, useState } from 'react';
import { fetchJsonWithRetry } from '../src/httpRetry';

export interface Library {
  itemId: string;
  name: string | null;
  type: string;
  thumbnailUrl: string | null;
}

interface LibrariesState {
  libraries: Library[];
  loading: boolean;
  error: boolean;
}

const LibrariesContext = createContext<LibrariesState>({ libraries: [], loading: true, error: false });

/** One library list for the whole app: the section tabs need it on every page. */
export function LibrariesProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<LibrariesState>({ libraries: [], loading: true, error: false });

  useEffect(() => {
    let cancelled = false;
    fetchJsonWithRetry<Library[]>('/libraries')
      .then((libraries) => {
        if (cancelled) return;
        const ok = Array.isArray(libraries);
        setState({ libraries: ok ? libraries : [], loading: false, error: !ok });
      })
      .catch((err) => {
        console.error('Error fetching libraries:', err);
        if (!cancelled) setState({ libraries: [], loading: false, error: true });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return <LibrariesContext.Provider value={state}>{children}</LibrariesContext.Provider>;
}

export function useLibraries(): LibrariesState {
  return useContext(LibrariesContext);
}
