import { memo, useEffect } from '../../lib/teact/teact';

import { addAutoReplyStatsListener, getAutoReplyStats, watchAutoReplyStats } from '../stats';
import { getStatsLabel, getStatsShortLabel } from './labels';
import useModuleValue from './useModuleValue';

import styles from './GorbushkinStatusBar.module.scss';

type OwnProps = {
  // What the line of the bar has left out, said ahead of the numbers
  note?: string;
};

// The second line of the bar: how many answers went out, whatever the answers are doing now. The numbers
// are asked for while the bar is shown; an account that is not bound has none.
const StatusBarStats = ({ note }: OwnProps) => {
  const [stats] = useModuleValue(addAutoReplyStatsListener, getAutoReplyStats);

  useEffect(watchAutoReplyStats, []);

  // A server that is older than the numbers gives none, and the line is then left out
  if (!stats && !note) return undefined;

  const fullLabel = stats ? getStatsLabel(stats) : undefined;

  return (
    <div className={styles.stats} title={[note, fullLabel].filter(Boolean).join(' · ')}>
      {note}
      {Boolean(note && stats) && ' · '}
      {stats && (
        <>
          <span className={styles.statsFull}>{fullLabel}</span>
          <span className={styles.statsShort}>{getStatsShortLabel(stats)}</span>
        </>
      )}
    </div>
  );
};

export default memo(StatusBarStats);
