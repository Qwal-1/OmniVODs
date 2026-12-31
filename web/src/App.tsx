import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { TvModeProvider, useTvMode } from './context/TvModeContext';
import { importChatOnlyPage, importWatchPage } from './lib/preload';
import { HomePage } from './pages/HomePage';

const WatchPage = lazy(() => importWatchPage().then((m) => ({ default: m.WatchPage })));
const ChatOnlyPage = lazy(() => importChatOnlyPage().then((m) => ({ default: m.ChatOnlyPage })));
const ClipPage = lazy(() => import('./pages/ClipPage').then((m) => ({ default: m.ClipPage })));
const TvHomePage = lazy(() =>
  import('./pages/TvHomePage').then((m) => ({ default: m.TvHomePage }))
);
const LiveDggPage = lazy(() =>
  import('./pages/LiveDggPage').then((m) => ({ default: m.LiveDggPage }))
);
const TvLoginApprovePage = lazy(() =>
  import('./pages/TvLoginApprovePage').then((m) => ({ default: m.TvLoginApprovePage }))
);

function HomeRoute() {
  const { isTvMode } = useTvMode();
  return isTvMode ? <TvHomePage /> : <HomePage />;
}

function LiveRoute() {
  const { isTvMode } = useTvMode();
  return isTvMode ? <LiveDggPage /> : <Navigate to="/" replace />;
}

function RouteFallback() {
  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-[#0b0c0e] flex items-center justify-center">
      <div className="w-6 h-6 rounded-full border-2 border-zinc-300 dark:border-zinc-700 border-t-sky-500 animate-spin" />
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <TvModeProvider>
          <BrowserRouter>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<HomeRoute />} />
                <Route path="/tv" element={<HomeRoute />} />
                <Route path="/live" element={<LiveRoute />} />
                <Route path="/chat" element={<ChatOnlyPage />} />
                <Route path="/tv-login" element={<TvLoginApprovePage />} />
                <Route path="/watch/custom/:source/:externalId" element={<WatchPage />} />
                <Route path="/watch/:source/:externalId" element={<WatchPage />} />
                <Route path="/clip/:source/:externalId" element={<ClipPage />} />
                <Route path="/watch/:id" element={<WatchPage />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </TvModeProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
