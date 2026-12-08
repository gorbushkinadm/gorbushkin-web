import { useEffect } from '../../lib/teact/teact';

import { getServerTime } from '../../util/serverTime';

const SECOND_MS = 1000;

// The module tells nobody when a pause runs out, so what shows the pause looks again at that very moment.
// `date` is server time in milliseconds.
export default function useRefreshAt(date: number | undefined, refresh: NoneToVoidFunction) {
  useEffect(() => {
    if (!date) return undefined;

    const delay = Math.max(date - getServerTime() * SECOND_MS, 0) + SECOND_MS;
    const timeout = window.setTimeout(refresh, delay);

    return () => {
      clearTimeout(timeout);
    };
  }, [date, refresh]);
}
