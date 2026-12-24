import { useEffect } from '../../lib/teact/teact';

import { getServerNow } from '../clock';

const SECOND_MS = 1000;
// A browser keeps the delay of a timer in 32 bits, and one of more than 24.8 days fires at once. A moment
// further away than this is waited for in steps.
const MAX_DELAY_MS = 24 * 60 * 60 * SECOND_MS;

// The module tells nobody when a pause runs out, so what shows the pause looks again at that very moment.
// `date` is the time of the server in milliseconds.
export default function useRefreshAt(date: number | undefined, refresh: NoneToVoidFunction) {
  useEffect(() => {
    if (!date) return undefined;

    let timeout: number | undefined;
    const plan = () => {
      const delay = Math.max(date - getServerNow(), 0) + SECOND_MS;
      timeout = window.setTimeout(() => {
        // The step was shorter than the way to the moment
        if (getServerNow() < date) {
          plan();
        } else {
          refresh();
        }
      }, Math.min(delay, MAX_DELAY_MS));
    };
    plan();

    return () => {
      clearTimeout(timeout);
    };
  }, [date, refresh]);
}
