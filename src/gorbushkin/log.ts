import { DEBUG } from '../config';

export function logGb(...args: unknown[]) {
  if (!DEBUG) return;

  // eslint-disable-next-line no-console
  console.log('[gorbushkin]', ...args);
}
