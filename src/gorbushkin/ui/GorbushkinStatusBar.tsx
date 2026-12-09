import { memo, useEffect } from '../../lib/teact/teact';

import type { GlobalState } from '../../global/types';

import { requestMutation } from '../../lib/fasterdom/fasterdom';
import { IS_MOBILE } from '../../util/browser/windowEnvironment';
import { MOBILE_NOTICE } from './labels';

import useSelector from '../../hooks/data/useSelector';

import StatusBarContent from './StatusBarContent';

import styles from './GorbushkinStatusBar.module.scss';

// With this class on the page the stylesheet of the bar moves the app down by the height of the bar
export const STATUS_BAR_PAGE_CLASS = 'gb-has-status-bar';
// And with this one, by the height of the line a phone shows over the bar as well
export const MOBILE_NOTICE_PAGE_CLASS = 'gb-has-mobile-notice';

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
      document.documentElement.classList.toggle(MOBILE_NOTICE_PAGE_CLASS, isShown && IS_MOBILE);
    });
  }, [isShown]);

  if (!isShown) return undefined;

  // A phone stops a page it does not show: the browser left for another app, the screen locked. A
  // computer does not, so the line is for phones and tablets alone, whatever the width of the window.
  return (
    <>
      {IS_MOBILE && <div className={styles.mobileNotice} role="note">{MOBILE_NOTICE}</div>}
      <StatusBarContent />
    </>
  );
};

export default memo(GorbushkinStatusBar);
