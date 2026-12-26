import { IS_GB_CONFIGURED } from './config';
import { getStatusBarStatus } from './ui/labels';
import { getServerSnapshot } from './ui/moduleState';
import { getAutoReplyState } from './autoReply';
import { getIsServerSilent } from './backend';
import { getServerNow } from './clock';
import { getIsOnline } from './lifecycle';
import { getIsScheduleOpen, SCHEDULE_TIMEZONE } from './schedule';

// Whether the answers go out of this tab at this very moment, as far as the client knows. For the tab the
// service runs in.
//
// It is read off the line of the bar, and not counted a second time: the line that says "the answers work
// while this tab is open" and the question of the browser before that tab is closed (`closeGuard.ts`) are
// for the same moments, and counted apart they would part ways with the next reason to hold the answers back.
// Answers that are switched on and held back, by a pause of Telegram, by the hours, by a lost connection or
// by a server that is silent, do not go out.
export function getIsAnswering() {
  const { config, settings, isBound } = getServerSnapshot();
  const { pausedUntil, pausedBy, waitUntil } = getAutoReplyState();

  return getStatusBarStatus({
    isConfigured: IS_GB_CONFIGURED,
    isBound,
    config,
    settings,
    serviceStatus: getIsOnline() ? 'active' : 'offline',
    isServerSilent: getIsServerSilent(),
    pausedUntil,
    pausedBy,
    waitUntil,
    isScheduleOpen: settings ? getIsScheduleOpen(settings.schedule, SCHEDULE_TIMEZONE, getServerNow()) : true,
  }).tone === 'working';
}
