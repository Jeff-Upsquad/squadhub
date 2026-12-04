import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import LatestRelease from './LatestRelease';

export const metadata: Metadata = {
  title: 'Download SquadNotes for Android',
  description: 'Install SquadNotes on Android and access your SquadHub notes on your phone.',
};

export default function SquadNotesDownloadPage() {
  return (
    <main className="min-h-screen bg-violet-50/60 px-5 py-12 text-slate-900 sm:py-20">
      <div className="mx-auto max-w-xl">
        <header className="mb-9 text-center">
          <Image src="/squadnotes/android-icon.png" width={64} height={64} alt="" className="mx-auto mb-5" />
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">SquadNotes for Android</h1>
          <p className="mt-3 text-slate-600">Open and edit your SquadHub notes from your phone.</p>
        </header>
        <section aria-labelledby="release-heading" className="rounded-2xl border border-violet-100 bg-white p-6 shadow-sm">
          <h2 id="release-heading" className="text-lg font-semibold">
            Latest release
          </h2>
          <LatestRelease />
        </section>
        <section aria-labelledby="install-heading" className="mt-9">
          <h2 id="install-heading" className="text-lg font-semibold">Install on Android</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-700">
            <li>Tap <strong>Download APK</strong> on your Android phone.</li>
            <li>Open the downloaded file. If prompted, allow your browser or file manager to install apps.</li>
            <li>Tap <strong>Install</strong> and sign in with your SquadHub account.</li>
            <li>When a new version is available, SquadNotes will prompt you to update.</li>
          </ol>
        </section>
        <footer className="mt-10 border-t border-violet-100 pt-5 text-sm">
          <Link href="/squadnotes" className="font-medium text-violet-800 underline underline-offset-4">
            Open SquadNotes on the web
          </Link>
        </footer>
      </div>
    </main>
  );
}
