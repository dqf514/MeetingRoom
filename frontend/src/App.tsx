import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { PageTitleProvider } from './components/PageTitle';
import { TopBar } from './components/TopBar';
import GuidePage from './pages/GuidePage';
import HomePage from './pages/HomePage';
import MeetingPage from './pages/MeetingPage';
import RecordingsPage from './pages/RecordingsPage';

export default function App() {
  return (
    <BrowserRouter>
      <PageTitleProvider>
        <div className="flex h-full min-h-0 flex-col bg-bg text-ink">
          <TopBar />
          <main className="min-h-0 flex-1 overflow-auto">
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/m/:code" element={<MeetingPage />} />
              <Route path="/recordings" element={<RecordingsPage />} />
              <Route path="/guide" element={<GuidePage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>
        </div>
      </PageTitleProvider>
    </BrowserRouter>
  );
}
