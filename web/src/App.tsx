import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ChatOnlyPage } from './pages/ChatOnlyPage';
import { HomePage } from './pages/HomePage';
import { WatchPage } from './pages/WatchPage';

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/chat" element={<ChatOnlyPage />} />
            <Route path="/watch/custom/:source/:externalId" element={<WatchPage />} />
            <Route path="/watch/:source/:externalId" element={<WatchPage />} />
            <Route path="/watch/:id" element={<WatchPage />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
