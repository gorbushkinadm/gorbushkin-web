import { memo } from '../../lib/teact/teact';
import { getGlobal } from '../../global';

import { getPasscodeNotice, PASSCODE_TITLE } from './labels';

import styles from './GorbushkinModal.module.scss';

// What a seller who keeps a passcode in the app is told about it. A locked page has no connection with
// Telegram: it sees no message of the bot and writes to nobody, and the bar of the module is behind the
// lock screen, so nothing on the page says that the answers have stopped. The module cannot answer under
// a lock, the lock is the app's own; it can only say so before the seller leaves the page to answer alone.
//
// The passcode is read once, when the window opens: it is changed in the settings of the app, which
// cannot be reached while this window is open.
const PasscodeSection = () => {
  const { hasPasscode, autolockDuration } = getGlobal().passcode;
  if (!hasPasscode) return undefined;

  const { text, isWarning } = getPasscodeNotice(autolockDuration);

  return (
    <div className={styles.section}>
      <h4 className={styles.title}>{PASSCODE_TITLE}</h4>
      <p className={isWarning ? styles.warning : styles.hint}>{text}</p>
    </div>
  );
};

export default memo(PasscodeSection);
