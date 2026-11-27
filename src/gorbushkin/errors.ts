// A worker method rejects with a plain `{ message }` object, and `fetch` with an `Error`
export function getErrorText(err: unknown) {
  if (typeof err === 'string') return err;

  const message = typeof err === 'object' && err && 'message' in err ? err.message : undefined;

  return typeof message === 'string' && message ? message : 'UNKNOWN_ERROR';
}
