import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Loader2, RefreshCw, Smartphone, X } from 'lucide-react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useTvKeyHandler, useTvMode } from '../../context/TvModeContext';
import { generateQrMatrix, qrToSvgPath } from '../../lib/qrSvg';

interface DeviceSession {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresAtMs: number;
  intervalMs: number;
}

export function TvLoginModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { refreshAuth } = useAuth();
  const { pushFocusScope, focusCurrentScope, flushCookies } = useTvMode();
  const modalRef = useRef<HTMLDivElement | null>(null);

  const [session, setSession] = useState<DeviceSession | null>(null);
  const [status, setStatus] = useState<'loading' | 'pending' | 'approved' | 'expired' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [remainingSec, setRemainingSec] = useState(0);

  const startPairing = useCallback(async () => {
    setStatus('loading');
    setErrorMsg(null);
    try {
      const res = await api.startDeviceLogin();
      setSession({
        deviceCode: res.deviceCode,
        userCode: res.userCode,
        verificationUrl: res.verificationUrl,
        expiresAtMs: Date.now() + res.expiresIn * 1000,
        intervalMs: Math.max(2, res.interval || 3) * 1000,
      });
      setRemainingSec(res.expiresIn);
      setStatus('pending');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not start TV login');
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void startPairing();
  }, [open, startPairing]);

  // Focus-trap modal in TV mode
  useEffect(() => {
    if (!open || !modalRef.current) return;
    const pop = pushFocusScope(modalRef.current);
    const t = window.setTimeout(() => focusCurrentScope(), 50);
    return () => {
      window.clearTimeout(t);
      pop();
    };
  }, [open, pushFocusScope, focusCurrentScope, status]);

  useTvKeyHandler(
    (action) => {
      if (action === 'back') {
        onClose();
        return true;
      }
      return false;
    },
    open
  );

  // Countdown timer
  useEffect(() => {
    if (!open || !session || status !== 'pending') return;
    const id = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((session.expiresAtMs - Date.now()) / 1000));
      setRemainingSec(left);
      if (left <= 0) {
        setStatus('expired');
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, session, status]);

  // Poll backend for phone approval
  useEffect(() => {
    if (!open || !session || status !== 'pending') return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await api.pollDeviceLogin(session.deviceCode);
        if (cancelled) return;
        if (res.status === 'approved') {
          setStatus('approved');
          flushCookies();
          await refreshAuth();
          window.setTimeout(() => {
            if (!cancelled) onClose();
          }, 900);
        } else if (res.status === 'expired') {
          setStatus('expired');
        }
      } catch {
        // Ignore transient network hiccups during polling
      }
    };
    const id = window.setInterval(() => void poll(), session.intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [open, session, status, refreshAuth, flushCookies, onClose]);

  const qrSvg = useMemo(() => {
    if (!session?.verificationUrl) return null;
    try {
      return qrToSvgPath(generateQrMatrix(session.verificationUrl), 2);
    } catch {
      return null;
    }
  }, [session?.verificationUrl]);

  if (!open) return null;

  const mins = Math.floor(remainingSec / 60);
  const secs = String(remainingSec % 60).padStart(2, '0');

  return createPortal(
    <div
      className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Sign in to OmniVODs TV"
    >
      <div
        ref={modalRef}
        className="w-full max-w-2xl rounded-2xl bg-[#13161c] border border-zinc-700/80 shadow-2xl p-6 text-zinc-100"
      >
        <div className="flex items-center justify-between gap-4 mb-5">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-6 h-6 text-sky-400" />
            <h2 className="text-xl font-semibold">Sign in with your phone</h2>
          </div>
          <button
            type="button"
            data-tv-focusable
            onClick={onClose}
            className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {status === 'loading' && (
          <div className="py-12 flex flex-col items-center gap-3 text-zinc-400">
            <Loader2 className="w-8 h-8 animate-spin text-sky-400" />
            <span>Generating pairing code…</span>
          </div>
        )}

        {status === 'approved' && (
          <div className="py-12 flex flex-col items-center gap-3 text-emerald-400">
            <CheckCircle2 className="w-12 h-12" />
            <span className="text-lg font-medium">Signed in! Syncing your watch progress…</span>
          </div>
        )}

        {(status === 'expired' || status === 'error') && (
          <div className="py-10 flex flex-col items-center gap-4 text-center">
            <p className="text-zinc-300">
              {status === 'expired'
                ? 'That pairing code expired.'
                : errorMsg || 'Something went wrong starting TV login.'}
            </p>
            <button
              type="button"
              data-tv-focusable
              data-tv-autofocus
              onClick={() => void startPairing()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-medium cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Generate new code
            </button>
          </div>
        )}

        {status === 'pending' && session && (
          <div className="grid grid-cols-1 sm:grid-cols-[220px_1fr] gap-6 items-center">
            <div className="bg-white rounded-xl p-3 flex items-center justify-center mx-auto">
              {qrSvg ? (
                <svg
                  viewBox={qrSvg.viewBox}
                  className="w-48 h-48 block"
                  shapeRendering="crispEdges"
                  aria-label={`QR code for ${session.verificationUrl}`}
                >
                  <rect width="100%" height="100%" fill="#ffffff" />
                  <path d={qrSvg.path} fill="#000000" />
                </svg>
              ) : (
                <div className="w-48 h-48 flex items-center justify-center text-xs text-zinc-600 text-center">
                  Visit the URL on the right
                </div>
              )}
            </div>

            <div className="space-y-4">
              <ol className="space-y-2 text-sm text-zinc-300 list-decimal list-inside">
                <li>Scan the QR code with your phone camera</li>
                <li>Sign in with Destiny.gg, Discord, or Google if prompted</li>
                <li>
                  Tap <strong className="text-white">Approve TV Sign-In</strong>
                </li>
              </ol>

              <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-3.5">
                <div className="text-xs text-zinc-400 mb-1">Or open omnivods.com/tv-login and enter:</div>
                <div className="text-2xl font-mono font-bold tracking-widest text-sky-400">
                  {session.userCode}
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                  Waiting for approval…
                </span>
                <span>
                  Expires in {mins}:{secs}
                </span>
              </div>

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  data-tv-focusable
                  data-tv-autofocus
                  onClick={() => void startPairing()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  New code
                </button>
                <button
                  type="button"
                  data-tv-focusable
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm text-zinc-200 cursor-pointer"
                >
                  Continue as guest
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
