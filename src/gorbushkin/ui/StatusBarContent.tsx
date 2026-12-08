import { memo, useEffect, useState } from '../../lib/teact/teact';

import type { GbClientSettings } from '../types';

import { GB_SITE_URL, IS_GB_CONFIGURED } from '../config';
import buildClassName from '../../util/buildClassName';
import { getServerTime } from '../../util/serverTime';
import { addAutoBindingListener, getIsAutoBindingAhead } from '../autoBinding';
import { addAutoReplyListener, getAutoReplyState } from '../autoReply';
import { CAN_BIND_SILENTLY } from '../binding';
import {
  addOnlineListener, addServiceListener, getIsOnline, getIsServiceActive,
} from '../lifecycle';
import { getIsScheduleOpen } from '../schedule';
import { addServerStateListener, refreshServerState, watchServerState } from '../serverState';
import { addAutoReplyStatsListener, getAutoReplyStats, watchAutoReplyStats } from '../stats';
import {
  getServiceStatus,
  getSiteLabel,
  getStatsLabel,
  getStatsShortLabel,
  getStatusBarStatus,
  SETTINGS_LABEL,
  SITE_SHORT_LABEL,
  STATUS_BAR_ACTION_LABELS,
  STATUS_BAR_LABEL,
} from './labels';
import { getServerSnapshot, selectCurrentUserId, selectIsMasterTab } from './moduleState';
import saveSettings from './saveSettings';
import useAutoReplySwitch from './useAutoReplySwitch';
import useModuleValue from './useModuleValue';
import useRefreshAt from './useRefreshAt';

import useSelector from '../../hooks/data/useSelector';
import useInterval from '../../hooks/schedulers/useInterval';
import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import AutoReplyConsent from './AutoReplyConsent';
import GorbushkinModal from './GorbushkinModal';

import styles from './GorbushkinStatusBar.module.scss';

const SECOND_MS = 1000;
// The hours of the answers open and close on a minute
const CLOCK_INTERVAL_MS = 30000;

function getNow() {
  return getServerTime() * SECOND_MS;
}

const SITE_LABEL = GB_SITE_URL ? getSiteLabel(GB_SITE_URL) : '';

// The end of the client's own attempt to bind the account and the token it gave reach the bar in one
// reading. Read apart, they would show an account that is not bound for a moment in between.
function addBindingListener(listener: NoneToVoidFunction) {
  const removeServerStateListener = addServerStateListener(listener);
  const removeAutoBindingListener = addAutoBindingListener(listener);

  return () => {
    removeServerStateListener();
    removeAutoBindingListener();
  };
}

function getBindingSnapshot() {
  return { ...getServerSnapshot(), isAutoBindingAhead: getIsAutoBindingAhead() };
}

// What the bar shows. Mounted while the bar is on the page, so nothing is asked or listened to without it.
const StatusBarContent = () => {
  const currentUserId = useSelector(selectCurrentUserId);
  const isMasterTab = useSelector(selectIsMasterTab);

  const [isServiceActive] = useModuleValue(addServiceListener, getIsServiceActive);
  const [isOnline] = useModuleValue(addOnlineListener, getIsOnline);
  const [{
    config, settings, isBound, isAutoBindingAhead,
  }, refreshServerSnapshot] = useModuleValue(addBindingListener, getBindingSnapshot);
  const [{ pausedUntil }, refreshAutoReplyState] = useModuleValue(addAutoReplyListener, getAutoReplyState);
  const [stats] = useModuleValue(addAutoReplyStatsListener, getAutoReplyStats);
  const [now, setNow] = useState(getNow);
  const [isModalOpen, openModal, closeModal] = useFlag();
  const [isSaving, markSaving, unmarkSaving] = useFlag();

  useEffect(watchServerState, []);
  useEffect(watchAutoReplyStats, []);

  // The tab of the service reads the settings by itself when the service starts. Any other tab, and this
  // one until then, reads them for the bar.
  useEffect(() => {
    if (!isServiceActive) void refreshServerState();
  }, [currentUserId, isServiceActive]);

  useInterval(() => {
    setNow(getNow());
  }, CLOCK_INTERVAL_MS, true);

  useRefreshAt(pausedUntil, refreshAutoReplyState);

  const handleSave = useLastCallback(async (nextSettings: GbClientSettings) => {
    markSaving();
    const saveError = await saveSettings(nextSettings);
    unmarkSaving();
    refreshServerSnapshot();

    return saveError;
  });

  const {
    error, switchAutoReply, isConsentOpen, folderOption, handleConsent, closeConsent,
  } = useAutoReplySwitch(settings, handleSave);

  const serviceStatus = getServiceStatus({ isActive: isServiceActive, isOnline, isMasterTab });
  const { tone, text, action } = getStatusBarStatus({
    isConfigured: IS_GB_CONFIGURED,
    isBound,
    // The service binds the account as soon as it starts, so a tab that is starting it has the attempt
    // ahead as well
    isBindingAhead: isAutoBindingAhead || (CAN_BIND_SILENTLY && serviceStatus === 'starting'),
    config,
    settings,
    serviceStatus,
    pausedUntil,
    isScheduleOpen: settings ? getIsScheduleOpen(settings.schedule, settings.timezone, now) : true,
  });

  const handleAction = useLastCallback(() => {
    if (action === 'connect') {
      // The bot is connected in the window of the module, which tells what it does on the way
      openModal();
    } else {
      switchAutoReply(action === 'enable');
    }
  });

  return (
    <div className={styles.root} role="region" aria-label={STATUS_BAR_LABEL}>
      <div className={styles.state}>
        <span className={buildClassName(styles.dot, styles[tone])} aria-hidden />
        <span className={buildClassName(styles.text, error && styles.failure)} title={error || text}>
          {error || text}
        </span>
        {action && (
          <button type="button" className={styles.action} disabled={isSaving} onClick={handleAction}>
            {STATUS_BAR_ACTION_LABELS[action]}
          </button>
        )}
      </div>
      <div className={styles.stats}>
        {stats && (
          <>
            <span className={styles.statsFull}>{getStatsLabel(stats)}</span>
            <span className={styles.statsShort}>{getStatsShortLabel(stats)}</span>
          </>
        )}
      </div>
      <div className={styles.links}>
        <button type="button" className={styles.link} onClick={openModal}>
          {SETTINGS_LABEL}
        </button>
        {/* A new browser tab on purpose: the client answers only while its page stays open */}
        {Boolean(GB_SITE_URL) && (
          <a className={styles.link} href={GB_SITE_URL} target="_blank" rel="noopener" title={SITE_LABEL}>
            <span className={styles.siteFull}>{SITE_LABEL}</span>
            <span className={styles.siteShort}>{SITE_SHORT_LABEL}</span>
          </a>
        )}
      </div>
      <GorbushkinModal isOpen={isModalOpen} onClose={closeModal} />
      <AutoReplyConsent
        isOpen={isConsentOpen}
        option={folderOption}
        onConfirm={handleConsent}
        onClose={closeConsent}
      />
    </div>
  );
};

export default memo(StatusBarContent);
