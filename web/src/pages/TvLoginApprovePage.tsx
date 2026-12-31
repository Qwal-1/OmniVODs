import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Loader2, Tv } from 'lucide-react';
import { api } from '../api/client';
import { DggLogo, DiscordLogo, GoogleLogo } from '../components/BrandLogos';
import { Brand } from '../components/Brand';
import { Eye, SearchingEye } from '../components/Eye';
import { dialogButton, dialogField, dialogTitle } from '../components/library/dialogStyles';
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
    <div className="min-h-dvh bg-(image:--fade) text-zinc-900 dark:text-zinc-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl bg-(--lid-surface) shadow-xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <Link to="/">
            <Brand compact />
          </Link>
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold px-3 py-1 rounded-full bg-(--lid-field)">
            <Tv className="w-3.5 h-3.5" />
            TV Sign-In
          </span>
        </div>

        {loading ? (
          <div className="py-10 flex justify-center">
            <SearchingEye className="late-eye w-24 h-[69px]" />
          </div>
        ) : approved ? (
          <div className="py-6 text-center space-y-3">
            <Eye className="w-28 h-20 mx-auto" />
            <h1 className={dialogTitle}>TV Approved!</h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Your Android TV will sign in as <strong>{user?.displayName}</strong> within a few seconds. You can close this page.
            </p>
          </div>
        ) : !user ? (
          <div className="space-y-4">
            <div>
              <h1 className={dialogTitle}>Sign in to approve your TV</h1>
              <p className="mt-2 text-[15px] leading-snug text-zinc-500 dark:text-zinc-400">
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
                    className={`w-full px-4 py-2.5 rounded-full border font-semibold flex items-center justify-center gap-2 transition-colors ${meta.bg}`}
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
              <h1 className={dialogTitle}>Approve OmniVODs TV</h1>
              <p className="mt-2 text-[15px] leading-snug text-zinc-500 dark:text-zinc-400">
                Signed in as <strong className="text-zinc-900 dark:text-zinc-100">{user.displayName}</strong>. Confirm the code on your TV screen:
              </p>
            </div>

            <div>
              <label htmlFor="tv-code" className="block text-sm font-semibold mb-1.5">
                TV Pairing Code
              </label>
              <input
                id="tv-code"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="ABCD-EFGH"
                autoComplete="off"
                className={`${dialogField} !h-14 !text-2xl font-bold tracking-widest text-center uppercase`}
              />
            </div>

            {error && (
              <div className="text-sm text-red-700 dark:text-red-200 bg-red-500/15 rounded-xl px-3.5 py-2.5">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className={`${dialogButton} w-full`}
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
