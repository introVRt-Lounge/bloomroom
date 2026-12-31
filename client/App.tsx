import React, { useEffect, useState } from 'react';
import { Navigate, Routes, Route } from 'react-router-dom';
import LibrariesPage from './pages/LibrariesPage';
import LibraryPage from './pages/LibraryPage';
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
import BrandBar from './components/BrandBar';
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
        <div className="app-shell min-h-screen bg-gray-900 text-white">
          <BrandBar />
          <Routes>
            <Route path="/" element={<LibrariesPage />} />
            <Route path="/library/:libraryId" element={<LibraryPage />} />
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
              path="/album/:albumId"
              element={listenOn ? <AlbumPage /> : <Navigate to="/" replace />}
            />
            <Route path="/w/:sessionId" element={<WatchTogetherPage />} />
            <Route path="/w/:sessionId/host" element={<WatchTogetherPage />} />
          </Routes>
        </div>
      </MixCartProvider>
    </SiteConfigProvider>
  );
}

export default App;
