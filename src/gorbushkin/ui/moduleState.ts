import { getGlobal } from '../../global';

import type { GlobalState } from '../../global/types';

import { selectTabState } from '../../global/selectors';
import { getCurrentTabId } from '../../util/establishMultitabRole';
import { getServerConfig, getServerSettings } from '../serverState';
import { getJwt } from '../storage';

// What both the window of the module and the bar over the page read about the tab and the server

export function selectCurrentUserId(global: GlobalState) {
  return global.currentUserId;
}

export function selectIsMasterTab(global: GlobalState) {
  return Boolean(selectTabState(global, getCurrentTabId())?.isMasterTab);
}

// What the server has told, and whether there is a token to ask it with
export function getServerSnapshot() {
  const { currentUserId } = getGlobal();

  return {
    config: getServerConfig(),
    settings: getServerSettings(),
    isBound: Boolean(currentUserId && getJwt(currentUserId)),
  };
}
