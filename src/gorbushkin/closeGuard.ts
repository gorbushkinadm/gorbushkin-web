import { getActions } from '../global';

import { CLOSE_NOTICE } from './ui/labels';
import { getIsAnswering } from './answering';
import { getServerConfig } from './serverState';

// The answers go out of this tab and stop when it is closed. A seller who closes it, or the whole browser,
// while they go out is asked by the browser first.
//
// Nothing is asked while they do not: switched off by the seller, or held back by a pause of Telegram, by
// the hours or by a lost connection. They would go on by themselves in an open tab, and the question was
// asked then at first; the owner wants it only where closing the tab stops answers there and then.
//
// The owner can also take the question from every seller at once, on the server and without a new build of
// the client (`getIsWanted`).
//
// The words of that question are the browser's own: no browser shows those of a page there. What closing the
// tab comes to is said by the line of the bar, and by the page itself once the seller has stayed.
//
// The browser asks nothing about a page that has not been touched since it was loaded, and a phone closes
// pages without telling them.
//
// A seller who stays keeps the connection with Telegram, and the answers with it: the app gives the tab up
// for gone when its page goes, and not when the browser announces that it may. Nothing here may say so to
// the app any earlier (`closeGuardTabs.test.ts`).

// A page that is still here so long after the question was answered has stayed
const STAY_CHECK_MS = 500;
// How long what was just done explains why the browser is about to leave the page: it does so at once
const HARMLESS_MS = 1000;
const NOTICE_DURATION_MS = 8000;
const PAGE_ADDRESS_RE = /^https?:/;

// `performance.now()` of the last thing that takes no answers away and that the browser announces all the same
let harmlessAt: number | undefined;
let stayTimeout: number | undefined;

export function startCloseGuard() {
  window.addEventListener('beforeunload', handleBeforeUnload);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('keydown', handleKeyDown, true);
  window.navigation?.addEventListener('navigate', handleNavigate);
}

export function stopCloseGuard() {
  window.removeEventListener('beforeunload', handleBeforeUnload);
  window.removeEventListener('pagehide', handlePageHide);
  window.removeEventListener('keydown', handleKeyDown, true);
  window.navigation?.removeEventListener('navigate', handleNavigate);
  clearTimeout(stayTimeout);
}

function handleBeforeUnload(e: BeforeUnloadEvent) {
  const isHarmless = harmlessAt !== undefined && performance.now() - harmlessAt < HARMLESS_MS;
  const shouldAsk = !isHarmless && getIsWanted() && getIsAnswering();
  harmlessAt = undefined;

  if (shouldAsk) {
    e.preventDefault();
    // What Chrome before 119 goes by, and the words for a browser that would still show them
    e.returnValue = CLOSE_NOTICE;
  }

  // The page stands still while the question is open, so the first timer fires once it is answered
  const isAsked = shouldAsk && navigator.userActivation?.hasBeenActive !== false;
  clearTimeout(stayTimeout);
  stayTimeout = window.setTimeout(() => {
    stayTimeout = window.setTimeout(() => handleStay(isAsked), STAY_CHECK_MS);
  });
}

// The seller has stayed, or the browser was not going to leave at all. Or the page is still on its way out:
// it lives until the next one has begun to come, and on a bad connection that takes a while. So nothing here
// may count on the page to stay.
function handleStay(isAsked: boolean) {
  // The app holds a page the browser is about to leave for one nobody looks at, in which nothing is marked
  // as read, and does not take that back when the page stays
  if (document.hasFocus()) getActions().onTabFocusChange({ isBlurred: false });

  if (isAsked) getActions().showNotification({ message: CLOSE_NOTICE, duration: NOTICE_DURATION_MS });
}

// `CLIENT_CLOSE_WARNING_ENABLED` of the server, which the config carries. Only its "no" counts: a server from
// before the switch says nothing of the question, and the question was there before the switch was.
function getIsWanted() {
  return getServerConfig()?.autoreply.close_warning !== false;
}

function handlePageHide() {
  clearTimeout(stayTimeout);
}

function handleNavigate(e: NavigateEvent) {
  // The app reloads itself, for a new version of the client, say: the answers come back with the page, and a
  // question in a tab nobody looks at would hold them for as long as it is open. A link to a phone number or
  // to an address of mail leaves the page where it is, and the browser announces it like any other.
  if (e.navigationType === 'reload' || !PAGE_ADDRESS_RE.test(e.destination.url)) noteHarmless();
}

function handleKeyDown(e: KeyboardEvent) {
  // The answers come back after a reload by the seller too. One by the button of the browser looks to the page
  // like the closing of the tab, and is asked about.
  if (e.code === 'F5' || (e.code === 'KeyR' && (e.ctrlKey || e.metaKey))) noteHarmless();
}

function noteHarmless() {
  harmlessAt = performance.now();
}
