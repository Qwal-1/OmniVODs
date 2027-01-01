import { Component, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { SleepyEye } from './Eye';
import { MoodEye } from './MoodEye';
import './error-page.css';

/** What a visitor sees in place of a page that can't be shown. */
export function ErrorPage({ title, text, onRetry, reload = false }: {
  title: string;
  text: string;
  /** Only where trying again can help. */
  onRetry?: () => void;
  /** Loads the library from scratch, for when the app itself broke. */
  reload?: boolean;
}) {
  return (
    <main className="error-page">
      {onRetry ? <MoodEye mood="dizzy" className="error-page-eye" /> : <SleepyEye className="error-page-eye" />}
      <h1>{title}</h1>
      <p>{text}</p>
      <div className="error-page-buttons">
        {onRetry && <button type="button" onClick={onRetry}>Try again</button>}
        {/* A TV remote needs something to start from. */}
        <Link to="/" reloadDocument={reload} autoFocus data-plain={Boolean(onRetry) || undefined}>Back to the library</Link>
      </div>
    </main>
  );
}

export function LoadFailedPage({ onRetry }: { onRetry: () => void }) {
  return (
    <ErrorPage
      title="Something went wrong"
      text="This page couldn't be loaded. Check your connection, or try again in a moment."
      onRetry={onRetry}
    />
  );
}

class Boundary extends Component<{ path: string; children: ReactNode }, { failedPath: string | null }> {
  state = { failedPath: null };

  static getDerivedStateFromError() {
    return { failedPath: '' };
  }

  componentDidCatch() {
    this.setState({ failedPath: this.props.path });
  }

  componentDidUpdate() {
    // Going to another page gives it a fresh start.
    if (this.state.failedPath && this.state.failedPath !== this.props.path) this.setState({ failedPath: null });
  }

  render() {
    if (this.state.failedPath === null) return this.props.children;
    return (
      <ErrorPage
        title="Something went wrong"
        text="OmniVODs ran into a problem on this page. Trying again usually helps."
        onRetry={() => window.location.reload()}
        reload
      />
    );
  }
}

/** Shows an error page when a page breaks, which would otherwise leave the window empty. */
export function PageErrorBoundary({ children }: { children: ReactNode }) {
  return <Boundary path={useLocation().pathname}>{children}</Boundary>;
}
