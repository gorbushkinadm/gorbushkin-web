import type { GbClientSettings } from '../types';

import { GbApiError, saveClientSettings } from '../backend';
import { getErrorText } from '../errors';
import { refreshServerState } from '../serverState';
import { getSaveErrorLabel } from './labels';

// Saves what the seller has changed and reads the settings back, so that every place that shows them
// shows what the server has kept. Answers with what went wrong, in the seller's words, or with nothing.
export default async function saveSettings(settings: GbClientSettings) {
  try {
    await saveClientSettings(settings);
    await refreshServerState();

    return undefined;
  } catch (err) {
    return getSaveErrorLabel(err instanceof GbApiError ? err.status : undefined, getErrorText(err));
  }
}
