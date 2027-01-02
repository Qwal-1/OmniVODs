import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ErrorPage, PageErrorBoundary } from './components/ErrorPage';
import { SearchingEye } from './components/Eye';
import { FlyingEye } from './components/FlyingEye';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { TvModeProvider, useTvMode } from './context/TvModeContext';
import { useAccountLook } from './hooks/useAccountLook';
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

function AccountLook() {
  useAccountLook();
  return null;
}

function HomeRoute() {
  const { isTvMode } = useTvMode();
  return isTvMode ? <TvHomePage /> : <HomePage />;
}

function LiveRoute() {
  const { isTvMode } = useTvMode();
  return isTvMode ? <LiveDggPage /> : <Navigate to="/" replace />;
}

function RouteFallback() {
  const { isTvMode } = useTvMode();
  if (!isTvMode) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-(image:--fade)" role="status" aria-label="Loading">
        <SearchingEye className="late-eye w-24 h-[69px]" />
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-page flex items-center justify-center">
      <div className="w-6 h-6 rounded-full border-2 border-zinc-300 dark:border-zinc-700 border-t-sky-500 animate-spin" />
    </div>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <TvModeProvider>
          <AccountLook />
          <BrowserRouter>
            <PageErrorBoundary>
              <Suspense fallback={<RouteFallback />}>
                {/* The server answers "not found" for other addresses. Add new routes to headFor in internal/api/pagehead.go too. */}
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
                  <Route
                    path="*"
                    element={<ErrorPage title="This page doesn't exist" text="The address may be mistyped, or the page has moved." />}
                  />
                </Routes>
              </Suspense>
            </PageErrorBoundary>
            <FlyingEye />
          </BrowserRouter>
        </TvModeProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}
