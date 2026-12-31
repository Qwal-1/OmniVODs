import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Loader2, Tv } from 'lucide-react';
import { api } from '../api/client';
import { DggLogo, DiscordLogo, GoogleLogo } from '../components/BrandLogos';
import { Eye } from '../components/Eye';
import { useAuth } from '../context/AuthContext';

const PROVIDER_META: Record<string, { label: string; bg: string; icon: ReactNode }> = {
  dgg: {
    label: 'Continue with Destiny.gg',
    bg: 'bg-[#1a2230] hover:bg-[#222d40] border-sky-500/40 text-sky-100',
    icon: <DggLogo className="w-4 h-4 shrink-0" />,
  },
  discord: {
    label: 'Continue with Discord',
    bg: 'bg-[#5865F2]/90 hover:bg-[#5865F2] border-[#5865F2] text-white',
    icon: <DiscordLogo className="w-4 h-4 shrink-0" />,
  },
  google: {
    label: 'Continue with Google',
    bg: 'bg-zinc-100 hover:bg-white border-zinc-300 text-zinc-900',
    icon: <GoogleLogo className="w-4 h-4 shrink-0" />,
  },
};

export function TvLoginApprovePage() {
  const [searchParams] = useSearchParams();
  const { user, providers, loading } = useAuth();
  const [code, setCode] = useState(() => (searchParams.get('code') || '').toUpperCase());
  const [submitting, setSubmitting] = useState(false);
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const returnTo = `/tv-login${code.trim() ? `?code=${encodeURIComponent(code.trim())}` : ''}`;

  const handleApprove = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = code.trim();
    if (!cleaned) {
      setError('Enter the pairing code shown on your TV.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.approveDeviceLogin(cleaned);
      setApproved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired pairing code');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-page text-zinc-900 dark:text-zinc-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-raised border border-zinc-200 dark:border-zinc-800 shadow-xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-2 font-semibold text-base">
            <Eye follow className="w-12 h-9" />
            <span>OmniVODs</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-500/30">
            <Tv className="w-3.5 h-3.5" />
            TV Sign-In
          </span>
        </div>

        {loading ? (
          <div className="py-10 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-sky-500" />
          </div>
        ) : approved ? (
          <div className="py-6 text-center space-y-3">
            <CheckCircle2 className="w-12 h-12 text-emerald-500 mx-auto" />
            <h1 className="text-lg font-semibold">TV Approved!</h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Your Android TV will sign in as <strong>{user?.displayName}</strong> within a few seconds. You can close this page.
            </p>
          </div>
        ) : !user ? (
          <div className="space-y-4">
            <div>
              <h1 className="text-lg font-semibold">Sign in to approve your TV</h1>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
                Sign in on this device first, then confirm the code shown on your TV.
              </p>
            </div>
            <div className="space-y-2.5">
              {providers.map((p) => {
                const meta = PROVIDER_META[p];
                if (!meta) return null;
                return (
                  <a
                    key={p}
                    href={`/api/auth/login/${encodeURIComponent(p)}?returnTo=${encodeURIComponent(returnTo)}`}
                    className={`w-full px-4 py-2.5 rounded-xl border text-sm font-medium flex items-center justify-center gap-2 transition-colors ${meta.bg}`}
                  >
                    {meta.icon}
                    <span>{meta.label}</span>
                  </a>
                );
              })}
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleApprove(e)} className="space-y-4">
            <div>
              <h1 className="text-lg font-semibold">Approve OmniVODs TV</h1>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
                Signed in as <strong className="text-zinc-900 dark:text-zinc-100">{user.displayName}</strong>. Confirm the code on your TV screen:
              </p>
            </div>

            <div>
              <label htmlFor="tv-code" className="block text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-1.5">
                TV Pairing Code
              </label>
              <input
                id="tv-code"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="ABCD-EFGH"
                autoComplete="off"
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 font-mono text-lg tracking-widest text-center uppercase focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            {error && (
              <div className="text-sm text-red-500 dark:text-red-400 bg-red-500/10 border border-red-500/25 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-xl bg-go hover:bg-go-hover disabled:opacity-60 text-on-go font-medium text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              Approve TV Sign-In
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
