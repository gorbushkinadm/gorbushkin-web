import { memo } from '../../lib/teact/teact';

import { describeTimeRange, normalizeTimeInput, type TimeRangeFields } from './scheduleForm';

import useLastCallback from '../../hooks/useLastCallback';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  from: string;
  to: string;
  isDisabled?: boolean;
  // Only what has changed: the rest may have changed since this component was drawn
  onChange: (patch: Partial<TimeRangeFields>) => void;
};

const TimeRangeInputs = ({
  from, to, isDisabled, onChange,
}: OwnProps) => {
  const handleFromChange = useLastCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    onChange({ from: normalizeTimeInput(e.currentTarget.value) });
  });

  const handleToChange = useLastCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    onChange({ to: normalizeTimeInput(e.currentTarget.value) });
  });

  const description = describeTimeRange({ from, to });

  // Both parts are cells of the row they are put into: the note takes a line of its own under the hours
  return (
    <>
      <span className={styles.timeRange}>
        <label className={styles.timeLabel}>
          с
          <input
            className={styles.time}
            type="time"
            value={from}
            disabled={isDisabled}
            onChange={handleFromChange}
          />
        </label>
        <label className={styles.timeLabel}>
          по
          <input
            className={styles.time}
            type="time"
            value={to}
            disabled={isDisabled}
            onChange={handleToChange}
          />
        </label>
      </span>
      {Boolean(description) && <span className={styles.rangeNote}>{description}</span>}
    </>
  );
};

export default memo(TimeRangeInputs);
