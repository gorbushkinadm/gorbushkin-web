import { useEffect } from '../../lib/teact/teact';

import type { GbClientSettings, GbSettingsField } from '../types';

import { addServiceListener, getIsServiceActive } from '../lifecycle';
import { addServerStateListener, refreshServerState } from '../serverState';
import { getServerSnapshot, selectCurrentUserId } from './moduleState';
import saveSettings from './saveSettings';
import useModuleValue from './useModuleValue';

import useSelector from '../../hooks/data/useSelector';
import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

// What a window of the module reads of the seller's settings, and how it saves them
export default function useServerSettings() {
  const currentUserId = useSelector(selectCurrentUserId);
  const [isServiceActive] = useModuleValue(addServiceListener, getIsServiceActive);
  const [{ config, settings, isBound }, refreshServerSnapshot] = useModuleValue(
    addServerStateListener, getServerSnapshot,
  );
  const [isSaving, markSaving, unmarkSaving] = useFlag();

  // A window opens in any tab, and only the tab of the service keeps the settings fresh by itself.
  // A service that stops forgets them, so they are read again for the window that stays open.
  useEffect(() => {
    void refreshServerState();
  }, [currentUserId, isServiceActive]);

  // Answers with what went wrong, in the seller's words, or with nothing
  const save = useLastCallback(async (nextSettings: GbClientSettings, fields: GbSettingsField[]) => {
    markSaving();
    const error = await saveSettings(nextSettings, fields);
    unmarkSaving();
    refreshServerSnapshot();

    return error;
  });

  return {
    config, settings, isBound, isSaving, save, refreshServerSnapshot,
  };
}
