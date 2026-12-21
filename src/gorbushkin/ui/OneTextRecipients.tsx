import { memo, useEffect, useState } from '../../lib/teact/teact';

import { clearRecipients, fetchRecipientCount } from '../backend';
import { logGb } from '../log';
import {
  getRecipientsLabel,
  RECIPIENTS_CLEAR_CONFIRM,
  RECIPIENTS_CLEAR_FAILED,
  RECIPIENTS_CLEAR_LABEL,
  RECIPIENTS_CLEAR_TEXT,
  RECIPIENTS_CLEAR_TITLE,
  RECIPIENTS_CLEARED_LABEL,
} from './labels';

import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';
import ConsentDialog from './ConsentDialog';

import styles from './GorbushkinModal.module.scss';

// The list of the buyers the one text of the seller has gone to, which the server checks the limit
// against: how long it is, and the button that empties it, so that everybody gets the text again. The
// button asks first. What it takes away is not on this device and cannot be put back.
const OneTextRecipients = () => {
  // Unknown until the server has answered. One that keeps no such list never does, and nothing is shown.
  const [count, setCount] = useState<number | undefined>();
  const [isAsking, startAsking, stopAsking] = useFlag();
  const [isClearing, markClearing, unmarkClearing] = useFlag();
  const [isCleared, markCleared, unmarkCleared] = useFlag();
  const [isFailed, markFailed, unmarkFailed] = useFlag();

  useEffect(() => {
    fetchRecipientCount().then(setCount, (err) => logGb('Recipients read failed', err));
  }, []);

  const handleClear = useLastCallback(async () => {
    stopAsking();
    unmarkCleared();
    unmarkFailed();
    markClearing();

    try {
      await clearRecipients();
      setCount(0);
      markCleared();
    } catch (err) {
      logGb('Recipients clear failed', err);
      markFailed();
    }

    unmarkClearing();
  });

  if (count === undefined) return undefined;

  return (
    <>
      <p className={styles.hint}>{isCleared ? RECIPIENTS_CLEARED_LABEL : getRecipientsLabel(count)}</p>
      {isFailed && <p className={styles.error}>{RECIPIENTS_CLEAR_FAILED}</p>}
      <Button
        className={styles.button}
        color="translucent"
        isLoading={isClearing}
        disabled={!count || isClearing}
        onClick={startAsking}
      >
        {RECIPIENTS_CLEAR_LABEL}
      </Button>
      <ConsentDialog
        isOpen={isAsking}
        title={RECIPIENTS_CLEAR_TITLE}
        text={RECIPIENTS_CLEAR_TEXT}
        confirmLabel={RECIPIENTS_CLEAR_CONFIRM}
        isDestructive
        onConfirm={handleClear}
        onClose={stopAsking}
      />
    </>
  );
};

export default memo(OneTextRecipients);
