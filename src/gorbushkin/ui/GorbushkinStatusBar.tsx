import { memo, useEffect } from '../../lib/teact/teact';

import type { GlobalState } from '../../global/types';

import { requestMutation } from '../../lib/fasterdom/fasterdom';

import useSelector from '../../hooks/data/useSelector';

import StatusBarContent from './StatusBarContent';

// With this class on the page the stylesheet of the bar moves the app down by the height of the bar
export const STATUS_BAR_PAGE_CLASS = 'gb-has-status-bar';

// The bar belongs to the page of the chats of an account. The stylesheet hides it wherever the app shows
// another screen in place of that page; the screen of the passcode is told apart here, because nothing
// about the account is to be read over it.
function selectIsBarShown(global: GlobalState) {
  // The state is empty until the app has loaded it
  if (!('byTabId' in global)) return false;

  return Boolean(
    global.currentUserId && global.auth.state === 'authorizationStateReady' && !global.passcode.isScreenLocked,
  );
}

// A bar across the top of the window, over the app: how the answers are doing, the button that holds
// them back, how many went out, the way into the window of the module and the way to the main site.
// It is rendered apart from the app (`statusBarRoot`) and moves the app down with a stylesheet of its
// own, so no file of the app knows about it.
const GorbushkinStatusBar = () => {
  const isShown = useSelector(selectIsBarShown);

  useEffect(() => {
    requestMutation(() => {
      document.documentElement.classList.toggle(STATUS_BAR_PAGE_CLASS, isShown);
    });
  }, [isShown]);

  return isShown ? <StatusBarContent /> : undefined;
};

export default memo(GorbushkinStatusBar);
