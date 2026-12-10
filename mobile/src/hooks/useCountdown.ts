import { useEffect, useState } from 'react';

/** Counts down from `seconds` after `restart()`; used for "Resend code in 42s". */
export function useCountdown(initialSeconds = 0) {
  const [left, setLeft] = useState(initialSeconds);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return { left, restart: (seconds: number) => setLeft(seconds) };
}
