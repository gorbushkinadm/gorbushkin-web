import { memo, useEffect, useState } from '../../lib/teact/teact';

import { checkNow } from '../autoReply';
import { getServerConfig, getServerSettings } from '../serverState';
import { addAutoReplyStatsListener, getAutoReplyStats, watchAutoReplyStats } from '../stats';
import { getAnswerMode } from './answerModeForm';
import { getCheckResultLabel, getStatsLabel } from './labels';
import { selectCurrentUserId } from './moduleState';
import useModuleValue from './useModuleValue';
import useServiceStatus from './useServiceStatus';

import useSelector from '../../hooks/data/useSelector';
import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';
import JournalSection from './JournalSection';

import styles from './GorbushkinModal.module.scss';

// What the module has done: how many answers went out, and the record of each. The numbers are asked for
// only while this window is open.
const JournalPanel = () => {
  const currentUserId = useSelector(selectCurrentUserId);
  const serviceStatus = useServiceStatus();
  const [stats] = useModuleValue(addAutoReplyStatsListener, getAutoReplyStats);
  const [isChecking, markChecking, unmarkChecking] = useFlag();
  const [checkLabel, setCheckLabel] = useState<string | undefined>();

  useEffect(watchAutoReplyStats, []);

  const handleCheck = useLastCallback(async () => {
    markChecking();
    setCheckLabel(undefined);

    const result = await checkNow();

    unmarkChecking();
    setCheckLabel(getCheckResultLabel(result, getAnswerMode(getServerConfig(), getServerSettings())));
  });

  return (
    <>
      <div className={styles.section}>
        {stats && <p className={styles.stats}>{getStatsLabel(stats)}</p>}
        <Button
          className={styles.button}
          color="translucent-primary"
          isLoading={isChecking}
          disabled={serviceStatus !== 'active' || isChecking}
          onClick={handleCheck}
        >
          Проверить сейчас
        </Button>
        {Boolean(checkLabel) && <p className={styles.hint}>{checkLabel}</p>}
      </div>
      <JournalSection currentUserId={currentUserId} />
    </>
  );
};

export default memo(JournalPanel);
