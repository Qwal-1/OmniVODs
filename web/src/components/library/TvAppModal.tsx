import { ExternalLink } from 'lucide-react';
import { GitHubLogo } from '../BrandLogos';
import { dialogBody, dialogButton, dialogIntro, dialogNote, dialogSoftButton, dialogTitle } from './dialogStyles';
import { LibraryDialog } from './LibraryDialog';

const FEATURES: [title: string, text: string][] = [
  ['Live DGG and all embeds', 'Watch any embed next to live chat, for movie nights and watch-alongs.'],
  ['Everything from OmniVODs', 'Chat replay, chapters, your watch progress and sign-in with a QR code.'],
  ['Made for the remote', 'Large controls for the arrow keys, and a chat overlay you can adjust.'],
];

export function TvAppModal({
  closeTvAppModal,
  tvAppUrl,
  tvRepoUrl,
}: {
  closeTvAppModal: () => void;
  tvAppUrl: string;
  tvRepoUrl: string;
}) {
  return (
    <LibraryDialog
      label="OmniVODs for Android TV"
      closeLabel="Close"
      width="max-w-xl"
      onClose={closeTvAppModal}
      heading={
        <>
          <h2 className={dialogTitle}>OmniVODs for Android TV</h2>
          <p className={dialogIntro}>For Nvidia Shield, Google TV, Chromecast and Fire TV.</p>
        </>
      }
    >
      <div className={`${dialogBody} space-y-6`}>
        <section>
          <h3 className="mb-2 font-bold">Install it on your TV</h3>
          <ol className="list-decimal pl-5 space-y-1 leading-snug">
            <li>
              Get the free <strong>Downloader</strong> app by AFTVnews from the app store on your TV.
            </li>
            <li>Open it and enter this address:</li>
          </ol>
          <div className="my-3 py-3 rounded-xl bg-white/80 dark:bg-black/25 text-2xl max-sm:text-xl font-bold text-center text-go select-all">
            omnivods.com/tv.apk
          </div>
          <p className={dialogNote}>The installer then opens by itself. Later updates take one click in the app.</p>
        </section>

        <dl className="space-y-2.5 leading-snug">
          {FEATURES.map(([title, text]) => (
            <div key={title}>
              <dt className="font-bold">{title}</dt>
              <dd className="text-zinc-600 dark:text-zinc-200">{text}</dd>
            </div>
          ))}
        </dl>

        <section>
          <h3 className="mb-2 font-bold">Or install the file yourself</h3>
          <div className="flex flex-wrap items-center gap-2">
            <a href="/tv.apk" title="For ADB, Send Files to TV or a USB stick" className={dialogButton}>
              Download the APK
            </a>
            <a href={tvAppUrl} target="_blank" rel="noreferrer" className={dialogSoftButton}>
              <ExternalLink className="w-4 h-4" />
              All versions
            </a>
            <a href={tvRepoUrl} target="_blank" rel="noreferrer" className={dialogSoftButton}>
              <GitHubLogo className="w-4 h-4" />
              GitHub
            </a>
          </div>
        </section>
      </div>
    </LibraryDialog>
  );
}
