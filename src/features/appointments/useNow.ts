import { useEffect, useState } from 'react';

/** The time now on the server's clock; renders again when the next of `moments` passes, so an open screen does not go stale. */
export function useNow(moments: (string | null | undefined)[], skew = 0): number {
  const [device, setDevice] = useState(() => Date.now());
  const now = device + skew;
  const next = Math.min(...moments.map((m) => Date.parse(m ?? '')).filter((t) => t > now));
  useEffect(() => {
    if (next === Infinity) return;
    // A longer delay than 2^31 - 1 overflows and fires at once.
    const timer = setTimeout(() => setDevice(Date.now()), Math.min(Math.max(next - Date.now() - skew, 0) + 1, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [next, skew, device]);
  return now;
}
