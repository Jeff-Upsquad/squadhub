'use client';

import { useEffect, useState } from 'react';

const feed = '/downloads/squadnotes/';

interface Release {
  version_name: string;
  version_code: number;
  apk_url: string;
  size_bytes: number;
  sha256: string;
}

function isRelease(value: unknown): value is Release {
  if (!value || typeof value !== 'object') return false;
  const release = value as Partial<Release>;
  return typeof release.version_code === 'number' &&
    Number.isSafeInteger(release.version_code) && release.version_code > 0 &&
    typeof release.version_name === 'string' && /^\d+(\.\d+){1,3}$/.test(release.version_name) &&
    release.apk_url === `https://squadhub.in${feed}squadnotes-${release.version_code}.apk` &&
    typeof release.size_bytes === 'number' && Number.isSafeInteger(release.size_bytes) && release.size_bytes > 0 &&
    typeof release.sha256 === 'string' && /^[a-f0-9]{64}$/.test(release.sha256);
}

export default function LatestRelease() {
  const [release, setRelease] = useState<Release | null | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${feed}version.json`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Release unavailable');
        const manifest: unknown = await response.json();
        if (!isRelease(manifest)) throw new Error('Invalid release');
        setRelease(manifest);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRelease(null);
      });
    return () => controller.abort();
  }, []);

  if (!release) {
    return (
      <p role="status" className="mt-3 text-sm text-slate-600">
        {release === undefined ? 'Checking for the latest release…' : 'The download is temporarily unavailable. Try refreshing this page.'}
      </p>
    );
  }

  return (
    <div className="mt-3">
      <p className="text-sm text-slate-600">
        Version {release.version_name} · {(release.size_bytes / (1024 * 1024)).toFixed(1)} MB · Android 8.0+
      </p>
      <a
        href={release.apk_url}
        download
        className="mt-5 block rounded-xl bg-violet-700 px-5 py-3 text-center font-semibold text-white hover:bg-violet-800"
      >
        Download APK
      </a>
      <details className="mt-4 text-xs text-slate-600">
        <summary className="cursor-pointer">SHA-256 checksum</summary>
        <code className="mt-2 block break-all">{release.sha256}</code>
      </details>
    </div>
  );
}
