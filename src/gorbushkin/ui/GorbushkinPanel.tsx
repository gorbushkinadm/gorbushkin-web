import { memo, useEffect, useState } from '../../lib/teact/teact';
import { getGlobal } from '../../global';

import type { GlobalState } from '../../global/types';
import type { GbClientSettings } from '../types';

import { IS_GB_CONFIGURED } from '../config';
import { selectTabState } from '../../global/selectors';
import { getCurrentTabId } from '../../util/establishMultitabRole';
import { checkBackend, GbApiError, saveClientSettings } from '../backend';
import { getErrorText } from '../errors';
import {
  addOnlineListener, addServiceListener, getIsOnline, getIsServiceActive,
} from '../lifecycle';
import {
  addServerStateListener, getServerConfig, getServerSettings, refreshServerState,
} from '../serverState';
import { getJwt } from '../storage';
import { BINDING_ERROR_LABELS, getSaveErrorLabel, getServiceStatus } from './labels';
import useModuleValue from './useModuleValue';

import useSelector from '../../hooks/data/useSelector';
import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import AutoReplySection from './AutoReplySection';
import FolderSection from './FolderSection';
import GorbushkinNotice from './GorbushkinNotice';
import IngestSection from './IngestSection';
import JournalSection from './JournalSection';
import ScheduleSection from './ScheduleSection';
import StatusSection from './StatusSection';

import styles from './GorbushkinModal.module.scss';

function selectCurrentUserId(global: GlobalState) {
  return global.currentUserId;
}

function selectIsMasterTab(global: GlobalState) {
  return Boolean(selectTabState(global, getCurrentTabId())?.isMasterTab);
}

// What the server has told, and whether there is a token to ask it with
function getServerSnapshot() {
  const { currentUserId } = getGlobal();

  return {
    config: getServerConfig(),
    settings: getServerSettings(),
    isBound: Boolean(currentUserId && getJwt(currentUserId)),
  };
}

// Mounted while the window is open, so nothing is listened to behind a closed one
const GorbushkinPanel = () => {
  const currentUserId = useSelector(selectCurrentUserId);
  const isMasterTab = useSelector(selectIsMasterTab);

  const [isServiceActive] = useModuleValue(addServiceListener, getIsServiceActive);
  const [isOnline] = useModuleValue(addOnlineListener, getIsOnline);
  const [{ config, settings, isBound }, refreshServerSnapshot] = useModuleValue(
    addServerStateListener, getServerSnapshot,
  );
  const [isServerAvailable, setIsServerAvailable] = useState<boolean | undefined>();
  const [isSaving, markSaving, unmarkSaving] = useFlag();

  useEffect(() => {
    let isOutdated = false;

    setIsServerAvailable(undefined);
    void checkBackend().then((isAvailable) => {
      if (isOutdated) return;

      setIsServerAvailable(isAvailable);
      // The check goes with the stored token, which the server may have rejected
      refreshServerSnapshot();
    });

    return () => {
      isOutdated = true;
    };
  }, [currentUserId, refreshServerSnapshot]);

  // The window opens in any tab, and only the tab of the service keeps the settings fresh by itself.
  // A service that stops forgets them, so they are read again for the window that stays open.
  useEffect(() => {
    void refreshServerState();
  }, [currentUserId, isServiceActive]);

  // Answers with what went wrong, in the seller's words, or with nothing
  const handleSave = useLastCallback(async (nextSettings: GbClientSettings) => {
    markSaving();
    try {
      await saveClientSettings(nextSettings);
      await refreshServerState();

      return undefined;
    } catch (err) {
      return getSaveErrorLabel(err instanceof GbApiError ? err.status : undefined, getErrorText(err));
    } finally {
      unmarkSaving();
      refreshServerSnapshot();
    }
  });

  if (!IS_GB_CONFIGURED) {
    return (
      <>
        <p className={styles.hint}>{BINDING_ERROR_LABELS.notConfigured}</p>
        <div className={styles.notice}>
          <GorbushkinNotice />
        </div>
      </>
    );
  }

  const serviceStatus = getServiceStatus({ isActive: isServiceActive, isOnline, isMasterTab });

  return (
    <>
      <StatusSection
        serviceStatus={serviceStatus}
        isServerAvailable={isServerAvailable}
        isBound={isBound}
        onBindingEnd={refreshServerSnapshot}
      />
      {isBound && !settings && (
        <p className={styles.hint}>Настройки ещё не получены с сервера.</p>
      )}
      {isBound && settings && (
        <>
          <AutoReplySection
            settings={settings}
            config={config}
            serviceStatus={serviceStatus}
            isSaving={isSaving}
            onSave={handleSave}
          />
          {/* A server that knows no folders says nothing about the switch, and there is nothing to offer */}
          {settings.folder_enabled !== undefined && (
            <FolderSection
              settings={settings}
              serviceStatus={serviceStatus}
              isSaving={isSaving}
              onSave={handleSave}
            />
          )}
          <ScheduleSection settings={settings} isSaving={isSaving} onSave={handleSave} />
          {Boolean(config?.ingest.allowed) && (
            <IngestSection
              settings={settings}
              serviceStatus={serviceStatus}
              isSaving={isSaving}
              onSave={handleSave}
            />
          )}
        </>
      )}
      <JournalSection currentUserId={currentUserId} />
      <div className={styles.notice}>
        <GorbushkinNotice />
      </div>
    </>
  );
};

export default memo(GorbushkinPanel);
