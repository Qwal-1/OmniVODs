import { useEffect, useState, type ReactNode } from 'react';
import { SearchingEye, SleepyEye } from '../Eye';
import { MoodEye } from '../MoodEye';
import './chat-notice.css';

/** Why chat couldn't be loaded, and when it may be asked for again. */
export interface ChatProblem {
  /** The server got too many requests. */
  busy: boolean;
  retryAt: number;
}

/** Fills the chat panel when there is no chat to show. */
export function ChatNotice({ title, children, action, failed = false }: { title: string; failed?: boolean; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="chat-notice" role="status">
      {failed ? <MoodEye mood="dizzy" className="w-[74px] h-[53px]" /> : <SleepyEye className="w-[74px] h-[53px]" />}
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function ChatTooOld() {
  return (
    <ChatNotice title="No chat for this VOD">
      DGG chat is only kept for about a year, and this VOD is older than that.
    </ChatNotice>
  );
}

/** `slim` leaves the messages that are there in sight. */
export function ChatProblemNotice({ problem, slim = false, onRetry }: { problem: ChatProblem; slim?: boolean; onRetry: () => void }) {
  const waitSec = () => (problem.busy ? Math.max(0, Math.ceil((problem.retryAt - Date.now()) / 1000)) : 0);
  const [left, setLeft] = useState(waitSec);
  useEffect(() => {
    setLeft(waitSec());
    if (!problem.busy) return;
    const timer = window.setInterval(() => setLeft(waitSec()), 500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- waitSec only reads `problem`
  }, [problem]);

  // The server only gets busier from asking again too soon.
  const button = (
    <button type="button" className="chat-notice-button" disabled={left > 0} onClick={onRetry}>
      {left > 0 ? `Try again in ${left} s` : 'Try again'}
    </button>
  );
  const title = problem.busy ? 'Too many requests' : "Chat couldn't be loaded";
  if (slim) return <div className="chat-notice-slim" role="status"><span>{title}</span>{button}</div>;
  return (
    <ChatNotice failed title={title} action={button}>
      {problem.busy ? 'Chat needs a short break and then loads by itself.' : 'Check your connection, or try again in a moment.'}
    </ChatNotice>
  );
}

/** Stays away while the player shows its own loading eye. */
export function ChatLoadingEye() {
  return <SearchingEye className="chat-loading-eye late-eye w-[28px] h-5" />;
}
