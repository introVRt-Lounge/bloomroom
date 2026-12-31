import React, { useEffect, useState } from 'react';
import { Navigate, Routes, Route } from 'react-router-dom';
import WatchPage from './pages/WatchPage';
import ListenTapesPage from './pages/ListenTapesPage';
import RequestsPage from './pages/RequestsPage';
import TVShowPage from './pages/TVShowPage';
import SeasonPage from './pages/SeasonPage';
import ItemPage from './pages/ItemPage';
import ListenLibrariesPage from './pages/ListenLibrariesPage';
import ListenLibraryPage from './pages/ListenLibraryPage';
import BuildMixPage from './pages/BuildMixPage';
import AlbumPage from './pages/AlbumPage';
import WatchTogetherPage from './pages/WatchTogetherPage';
import { SiteConfigProvider } from './SiteConfigContext';
import { MixCartProvider } from './MixCartContext';
import AppHeader, { places } from './components/AppHeader';
import { LibrariesProvider } from './LibrariesContext';
import { siteTitle } from '../src/brand';
import { applyUiTheme, fetchUiConfig, type UiConfig } from './uiConfig';

function App() {
  const [config, setConfig] = useState<UiConfig | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchUiConfig().then((cfg) => {
      if (cancelled) return;
      applyUiTheme(cfg.theme);
      document.title = siteTitle(cfg.productName, cfg.communityName);
      setConfig(cfg);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Wait for the site profile so its name and theme never flash.
  if (!config) {
    return (
      <div
        className="app-shell min-h-screen bg-gray-900 text-white flex items-center justify-center"
        aria-busy="true"
      >
        <p className="lounge-eyebrow">Loading…</p>
      </div>
    );
  }

  const listenOn = config.features.listen;

  return (
    <SiteConfigProvider value={config}>
      <MixCartProvider>
        <LibrariesProvider>
        <div
          className={`app-shell min-h-screen bg-gray-900 text-white pb-[var(--nav-bottom,0px)] ${
            places(config).length ? 'has-bottom-nav' : ''
          }`}
        >
          <AppHeader />
          <Routes>
            <Route path="/" element={<WatchPage />} />
            <Route path="/library/:libraryId" element={<WatchPage />} />
            <Route path="/tvshow/:showId" element={<TVShowPage />} />
            <Route path="/season/:seasonId" element={<SeasonPage />} />
            <Route path="/item/:itemId" element={<ItemPage />} />
            <Route
              path="/listen"
              element={listenOn ? <ListenLibrariesPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/listen/:libraryId"
              element={listenOn ? <ListenLibraryPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/listen/:libraryId/mix"
              element={listenOn ? <BuildMixPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/listen/:libraryId/tapes"
              element={listenOn ? <ListenTapesPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/requests"
              element={config.features.mediaRequests ? <RequestsPage /> : <Navigate to="/" replace />}
            />
            <Route
              path="/album/:albumId"
              element={listenOn ? <AlbumPage /> : <Navigate to="/" replace />}
            />
            <Route path="/w/:sessionId" element={<WatchTogetherPage key="guest" />} />
            <Route path="/w/:sessionId/host" element={<WatchTogetherPage key="host" />} />
          </Routes>
        </div>
        </LibrariesProvider>
      </MixCartProvider>
    </SiteConfigProvider>
  );
}

export default App;
