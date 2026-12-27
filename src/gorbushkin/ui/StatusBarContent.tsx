import { memo, useEffect, useState } from '../../lib/teact/teact';

import type { GbClientSettings, GbSettingsField } from '../types';

import { GB_SITE_URL, IS_GB_CONFIGURED } from '../config';
import { IS_MOBILE } from '../../util/browser/windowEnvironment';
import buildClassName from '../../util/buildClassName';
import { addAutoBindingListener, getIsAutoBindingAhead } from '../autoBinding';
import {
  addAutoReplyListener, answerMissed, checkSpamNow, declineMissed, getAutoReplyState,
} from '../autoReply';
import { addServerSilenceListener, getIsServerSilent } from '../backend';
import { CAN_BIND_SILENTLY } from '../binding';
import { getServerNow } from '../clock';
import {
  addOnlineListener, addServiceListener, getIsOnline, getIsServiceActive,
} from '../lifecycle';
import { getIsScheduleOpen, SCHEDULE_TIMEZONE } from '../schedule';
import { addServerStateListener, refreshServerState, watchServerState } from '../serverState';
import { getAnswerMode } from './answerModeForm';
import {
  getServiceStatus,
  getSiteLabel,
  getSpamCheckLabel,
  getStatusBarStatus,
  MODULE_VIEW_LABELS,
  type ModuleView,
  SITE_SHORT_LABEL,
  STATUS_BAR_ACTION_LABELS,
  STATUS_BAR_CHECK_LABEL,
  STATUS_BAR_CHECKING_LABEL,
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
import useForceUpdate from '../../hooks/useForceUpdate';
import useLastCallback from '../../hooks/useLastCallback';

import AutoReplyConsent from './AutoReplyConsent';
import GorbushkinModal from './GorbushkinModal';
import MissedDialog from './MissedDialog';
import SpamCheckDialog from './SpamCheckDialog';
import StatusBarStats from './StatusBarStats';

import styles from './GorbushkinStatusBar.module.scss';

// The letters of the line are as large as a line of this length lets them be. A longer line gets smaller
// letters and takes the same room; a shorter one, as "Автоответы на паузе" is, is not made larger. That
// line was this long when the size was picked, and its letters have kept the size since it reads shorter.
const LINE_LENGTH = 30;

// The hours of the answers open and close on a minute
const CLOCK_INTERVAL_MS = 10000;

// How long the line says what a failed press came to before it says the state of the answers again. The
// line is the only place the bar has for either, and an error that stayed until the next press hid for
// hours whether the answers were working.
const ERROR_SHOWN_MS = 8000;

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
    config, settings, keptConfig, keptSettings, isBound, isAutoBindingAhead,
  }, refreshServerSnapshot] = useModuleValue(addBindingListener, getBindingSnapshot);
  const [{
    pausedUntil, pausedBy, waitUntil, missed, isCheckingSpam,
  }, refreshAutoReplyState] = useModuleValue(addAutoReplyListener, getAutoReplyState);
  // Counted by the requests of this tab, whether or not the service runs in it
  const [isServerSilent] = useModuleValue(addServerSilenceListener, getIsServerSilent);
  // The clock is read whenever the bar is drawn, and the bar is drawn again as time passes. The clock of
  // the server comes with its config, and what is drawn then already goes by it.
  const forceUpdate = useForceUpdate();
  const now = getServerNow();
  // What the seller pressed while the line said what the server said last. It is done when the server
  // has answered, with the settings as they are and not as they were kept.
  const [wantedSwitch, setWantedSwitch] = useState<boolean | undefined>();
  // The window that was opened last. It is kept after the window is closed, which takes a moment to go.
  // While the window is open the bar stays over it (`raised` in the stylesheet), so a link of the bar
  // changes what the window shows without closing it.
  const [view, setView] = useState<ModuleView>('settings');
  const [isModalOpen, openModal, closeModal] = useFlag();
  const [isSaving, markSaving, unmarkSaving] = useFlag();
  // What "Check" came to, when the bar itself does not show it
  const [checkNotice, setCheckNotice] = useState<string | undefined>();

  useEffect(watchServerState, []);

  // The tab of the service reads the settings by itself when the service starts. Any other tab, and this
  // one until then, reads them for the bar.
  useEffect(() => {
    if (!isServiceActive) void refreshServerState();
  }, [currentUserId, isServiceActive]);

  useInterval(forceUpdate, CLOCK_INTERVAL_MS, true);

  useRefreshAt(pausedUntil, refreshAutoReplyState);
  useRefreshAt(waitUntil, refreshAutoReplyState);

  const handleSave = useLastCallback(async (nextSettings: GbClientSettings, fields: GbSettingsField[]) => {
    markSaving();
    const saveError = await saveSettings(nextSettings, fields);
    unmarkSaving();
    refreshServerSnapshot();

    return saveError;
  });

  const {
    error, clearError, switchAutoReply, isConsentOpen, folderOption, handleConsent, closeConsent,
  } = useAutoReplySwitch(settings, handleSave);

  useEffect(() => {
    if (!error) return undefined;

    const timeout = window.setTimeout(clearError, ERROR_SHOWN_MS);

    return () => {
      clearTimeout(timeout);
    };
  }, [error, clearError]);

  // Until the server has answered, the line says what it said last: after a reload the settings would
  // otherwise be "not received yet" for a moment, every time. The two are taken together or not at all.
  const isKept = (!config || !settings) && Boolean(keptConfig && keptSettings);
  const shownConfig = isKept ? keptConfig : config;
  const shownSettings = isKept ? keptSettings : settings;
  const isAdmin = Boolean(shownConfig?.is_admin);

  // The press is kept for as long as the answer takes. It used to be dropped when the server had not
  // answered within a few seconds, and the seller, who had pressed the button, saw nothing come of it.
  useEffect(() => {
    if (wantedSwitch === undefined || !settings) return;

    setWantedSwitch(undefined);
    switchAutoReply(wantedSwitch);
  }, [wantedSwitch, settings, switchAutoReply]);

  const serviceStatus = getServiceStatus({ isActive: isServiceActive, isOnline, isMasterTab });
  const {
    tone, text, note, link, isOneRow, action, extraAction,
  } = getStatusBarStatus({
    isConfigured: IS_GB_CONFIGURED,
    isBound,
    // The service binds the account as soon as it starts, so a tab that is starting it has the attempt
    // ahead as well
    isBindingAhead: isAutoBindingAhead || (CAN_BIND_SILENTLY && serviceStatus === 'starting'),
    config: shownConfig,
    settings: shownSettings,
    serviceStatus,
    isServerSilent,
    pausedUntil,
    pausedBy,
    waitUntil,
    isScheduleOpen: shownSettings
      ? getIsScheduleOpen(shownSettings.schedule, SCHEDULE_TIMEZONE, now) : true,
    now,
    isMobile: IS_MOBILE,
  });

  // The bar is as tall whatever it says, so the app under it never moves. Only the letters of the line
  // give way: the stylesheet counts their size from how long the line is.
  const lineLength = Math.max((error || text).length, LINE_LENGTH);

  const openView = useLastCallback((nextView: ModuleView) => {
    setView(nextView);
    openModal();
  });

  const handleScheduleClick = useLastCallback(() => openView('schedule'));
  const handleJournalClick = useLastCallback(() => openView('journal'));
  const handleSettingsClick = useLastCallback(() => openView('settings'));
  const handleUsersClick = useLastCallback(() => openView('users'));

  const handleTextLinkClick = useLastCallback(() => {
    if (link) openView(link.view);
  });

  const handleCheck = useLastCallback(async () => {
    setCheckNotice(getSpamCheckLabel(await checkSpamNow()));
    refreshAutoReplyState();
  });

  const closeCheckNotice = useLastCallback(() => setCheckNotice(undefined));

  const handleAction = useLastCallback(() => {
    if (action === 'connect') {
      // The bot is connected in the settings, which tell what that takes on the way
      openView('settings');
    } else if (!settings) {
      setWantedSwitch(action === 'enable');
    } else {
      switchAutoReply(action === 'enable');
    }
  });

  function renderText() {
    if (error) return error;

    const linkStart = link ? text.indexOf(link.words) : -1;
    if (!link || linkStart < 0) return text;

    return (
      <>
        {text.slice(0, linkStart)}
        <button
          type="button"
          className={buildClassName(styles.link, styles.textLink)}
          onClick={handleTextLinkClick}
        >
          {link.words}
        </button>
        {text.slice(linkStart + link.words.length)}
      </>
    );
  }

  function renderViewLink(linkView: ModuleView, onClick: NoneToVoidFunction) {
    const isCurrent = isModalOpen && view === linkView;
    const label = MODULE_VIEW_LABELS[linkView];
    const hasSign = linkView === 'users';

    return (
      <button
        type="button"
        className={buildClassName(styles.link, isCurrent && styles.currentLink, hasSign && styles.usersLink)}
        aria-current={isCurrent ? 'true' : undefined}
        aria-label={hasSign ? label : undefined}
        title={hasSign ? label : undefined}
        onClick={onClick}
      >
        {/* The words are the longest of the row, and a narrow bar has a sign in their place: two people */}
        {hasSign && (
          <svg className={styles.usersIcon} viewBox="0 0 16 16" aria-hidden>
            <circle cx="6" cy="5.25" r="2.5" />
            <path d="M1.5 13c.2-2.6 2-4 4.5-4s4.3 1.4 4.5 4M10.5 2.95a2.5 2.5 0 0 1 0 4.6M12 9.35c1.5.5 2.35 1.75 2.5 3.65" />
          </svg>
        )}
        <span className={hasSign ? styles.usersFull : undefined}>{label}</span>
      </button>
    );
  }

  return (
    <div
      className={buildClassName(
        styles.root,
        isModalOpen && styles.raised,
        // What a failed press came to stands in place of the line, and is as long as it is
        isOneRow && !error && styles.oneRow,
        extraAction && styles.twoActions,
        isAdmin && styles.withUsers,
      )}
      style={`--gb-status-chars: ${lineLength}`}
      role="region"
      aria-label={STATUS_BAR_LABEL}
    >
      <div className={styles.state}>
        <span className={buildClassName(styles.dot, styles[tone])} aria-hidden />
        <span className={buildClassName(styles.text, error && styles.failure)} title={error || text}>
          {renderText()}
        </span>
        {(action || extraAction) && (
          <div className={styles.actions}>
            {extraAction === 'check' && (
              <button
                type="button"
                className={styles.action}
                disabled={isCheckingSpam}
                onClick={handleCheck}
              >
                {isCheckingSpam ? STATUS_BAR_CHECKING_LABEL : STATUS_BAR_CHECK_LABEL}
              </button>
            )}
            {action && (
              <button
                type="button"
                className={styles.action}
                disabled={isSaving || wantedSwitch !== undefined}
                onClick={handleAction}
              >
                {STATUS_BAR_ACTION_LABELS[action]}
              </button>
            )}
          </div>
        )}
      </div>
      <StatusBarStats note={note} />
      <div className={styles.links}>
        {renderViewLink('schedule', handleScheduleClick)}
        {renderViewLink('journal', handleJournalClick)}
        {renderViewLink('settings', handleSettingsClick)}
        {/* The word of the server decides only what is offered: it checks the account at every reading */}
        {isAdmin && renderViewLink('users', handleUsersClick)}
        {/* A new browser tab on purpose: the client answers only while its page stays open */}
        {Boolean(GB_SITE_URL) && (
          <a
            className={buildClassName(styles.link, styles.siteLink)}
            href={GB_SITE_URL}
            target="_blank"
            rel="noopener"
            title={SITE_LABEL}
          >
            {/* The sign of a link that opens elsewhere: a box with an arrow that leaves it */}
            <svg className={styles.externalIcon} viewBox="0 0 16 16" aria-hidden>
              <path d="M6.5 3.5h-3v9h9v-3M9.5 2.5h4v4M13.5 2.5l-6 6" />
            </svg>
            <span className={styles.siteFull}>{SITE_LABEL}</span>
            <span className={styles.siteShort}>{SITE_SHORT_LABEL}</span>
          </a>
        )}
      </div>
      <GorbushkinModal isOpen={isModalOpen} view={view} onClose={closeModal} />
      <AutoReplyConsent
        isOpen={isConsentOpen}
        mode={getAnswerMode(config, settings)}
        option={folderOption}
        onConfirm={handleConsent}
        onClose={closeConsent}
      />
      {/* Asked only in the tab of the service: no other tab is told what was missed */}
      <MissedDialog missed={missed} onAnswer={answerMissed} onDecline={declineMissed} />
      <SpamCheckDialog text={checkNotice} onClose={closeCheckNotice} />
    </div>
  );
};

export default memo(StatusBarContent);
