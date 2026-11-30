import { memo } from '../../lib/teact/teact';

import type { GbWeekday } from '../types';

import { type DayFields, type TimeRangeFields, WEEKDAY_LABELS } from './scheduleForm';

import useLastCallback from '../../hooks/useLastCallback';

import Checkbox from '../../components/ui/Checkbox';
import TimeRangeInputs from './TimeRangeInputs';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  weekday: GbWeekday;
  day: DayFields;
  onChange: (weekday: GbWeekday, patch: Partial<DayFields>) => void;
};

const ScheduleDayRow = ({ weekday, day, onChange }: OwnProps) => {
  const handleCheck = useLastCallback((isEnabled: boolean) => {
    onChange(weekday, { isEnabled });
  });

  const handleRangeChange = useLastCallback((patch: Partial<TimeRangeFields>) => {
    onChange(weekday, patch);
  });

  return (
    <div className={styles.dayRow}>
      <Checkbox
        className={styles.dayName}
        label={WEEKDAY_LABELS[weekday]}
        checked={day.isEnabled}
        onCheck={handleCheck}
      />
      <TimeRangeInputs from={day.from} to={day.to} isDisabled={!day.isEnabled} onChange={handleRangeChange} />
    </div>
  );
};

export default memo(ScheduleDayRow);
