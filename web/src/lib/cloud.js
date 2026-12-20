import { useEffect, useState } from 'react';

// The cloud feed (Vercel functions at /api/cloud/*): leaderboards, hot tokens, whale wallets and activity leaders
// that stay live when the Zero2Hero server is off. On the Vercel site it is same-origin; a page served by the
// Zero2Hero server itself reads it from the permanent site.
export const CLOUD_SITE = 'https://zero2hero-monad.vercel.app';
const onVercel = () => /\.vercel\.app$/i.test(location.hostname);
export const cloudUrl = (path) => (onVercel() ? path : CLOUD_SITE + path);

export async function getCloud(path) {
  const r = await fetch(cloudUrl(path), { cache: 'no-store', signal: AbortSignal.timeout(25_000) });
  if (!r.ok) throw new Error(`${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j;
}

/** Periodically fetched cloud data; null until the first answer. Paused while the tab is hidden. */
export function useCloud(path, everyMs) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let stop = false;
    let timer;
    const run = async () => {
      if (!document.hidden) {
        try {
          const j = await getCloud(path);
          if (!stop) setData(j);
        } catch {
          /* keep the last answer; try again later */
        }
      }
      if (!stop) timer = setTimeout(run, data ? everyMs : Math.min(everyMs, 20_000));
    };
    run();
    const wake = () => !document.hidden && (clearTimeout(timer), run());
    document.addEventListener('visibilitychange', wake);
    return () => {
      stop = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, everyMs]);
  return data;
}
