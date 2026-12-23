import type { GbClientSettings } from '../types';

import { GbApiError, saveClientSettings } from '../backend';
import { getErrorText } from '../errors';
import { noteSavedSettings, refreshServerState } from '../serverState';
import { getSaveErrorLabel } from './labels';

// Saves what the seller has changed and reads the settings back, so that every place that shows them
// shows what the server has kept. Answers with what went wrong, in the seller's words, or with nothing.
export default async function saveSettings(settings: GbClientSettings) {
  try {
    // The answer to the save is what the server keeps. It is shown at once: the read that follows brings
    // the rest (what the server allows the account), and may fail without undoing the save on the screen.
    noteSavedSettings(await saveClientSettings(settings));
    await refreshServerState();

    return undefined;
  } catch (err) {
    return getSaveErrorLabel(err instanceof GbApiError ? err.status : undefined, getErrorText(err));
  }
}
