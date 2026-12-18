import { getGlobal } from '../../global';

import type { GlobalState } from '../../global/types';

import { selectTabState } from '../../global/selectors';
import { getCurrentTabId } from '../../util/establishMultitabRole';
import { getIsServerStateAwaited, getServerConfig, getServerSettings } from '../serverState';
import { getCachedConfig, getCachedSettings, getJwt } from '../storage';

// What both the window of the module and the bar over the page read about the tab and the server

export function selectCurrentUserId(global: GlobalState) {
  return global.currentUserId;
}

export function selectIsMasterTab(global: GlobalState) {
  return Boolean(selectTabState(global, getCurrentTabId())?.isMasterTab);
}

// What the server has told, and whether there is a token to ask it with.
//
// `keptConfig` and `keptSettings` are what it told when it was asked last, there only while its first
// answer is on the way. The line of the bar says them meanwhile: read anew after every reload, the
// settings would be "not received yet" for a moment each time. Nothing acts on them, and nothing is
// saved from them: they may be as old as the last visit.
export function getServerSnapshot() {
  const { currentUserId } = getGlobal();
  const config = getServerConfig();
  const settings = getServerSettings();
  const isBound = Boolean(currentUserId && getJwt(currentUserId));
  const keptOf = isBound && currentUserId && (!config || !settings) && getIsServerStateAwaited()
    ? currentUserId : undefined;

  return {
    config,
    settings,
    isBound,
    keptConfig: keptOf ? getCachedConfig(keptOf) : undefined,
    keptSettings: keptOf ? getCachedSettings(keptOf) : undefined,
  };
}
