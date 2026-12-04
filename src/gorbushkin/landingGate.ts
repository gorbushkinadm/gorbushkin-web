// A visitor who is not signed in first meets a page that says what this site is and whose it is, and only
// then the login screens of Telegram. A page that opens straight on a Telegram login, on a domain that is
// not Telegram's, is what a phishing page looks like — to a person and to the lists browsers check alike.
//
// The step is remembered for the browser tab only: a reload in the middle of the login does not send the
// seller back, and every new visit starts from the page that introduces the client.
const ENTERED_KEY = 'gb:entered';

export function hasEnteredClient() {
  try {
    return window.sessionStorage.getItem(ENTERED_KEY) === '1';
  } catch {
    // Storage can be closed to the page; the login then starts from the introduction every time
    return false;
  }
}

export function markClientEntered() {
  try {
    window.sessionStorage.setItem(ENTERED_KEY, '1');
  } catch {
    // Nothing to remember it in: the step still happens for the page that is open
  }
}
