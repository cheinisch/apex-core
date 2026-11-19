import { useEffect, useState } from 'react';

/** Lädt Daten sofort und danach in festem Intervall neu. */
export function usePoll<T>(load: () => Promise<T>, intervalMs = 10000): T | null {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    let alive = true;
    const run = () => load().then((d) => alive && setData(d));
    run();
    const id = setInterval(run, intervalMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [load, intervalMs]);
  return data;
}
