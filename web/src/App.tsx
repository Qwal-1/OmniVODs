import { Suspense, lazy } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { importChatOnlyPage, importWatchPage } from './lib/preload';
import { HomePage } from './pages/HomePage';

const WatchPage = lazy(() => importWatchPage().then((m) => ({ default: m.WatchPage })));
const ChatOnlyPage = lazy(() => importChatOnlyPage().then((m) => ({ default: m.ChatOnlyPage })));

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
        <BrowserRouter>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/chat" element={<ChatOnlyPage />} />
              <Route path="/watch/custom/:source/:externalId" element={<WatchPage />} />
              <Route path="/watch/:source/:externalId" element={<WatchPage />} />
              <Route path="/watch/:id" element={<WatchPage />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
