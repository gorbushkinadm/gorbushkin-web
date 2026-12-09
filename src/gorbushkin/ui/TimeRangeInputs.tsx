import { memo } from '../../lib/teact/teact';

import {
  describeTimeRange, joinTime, splitTime, TIME_PART_OPTIONS, type TimeRangeFields,
} from './scheduleForm';

import useLastCallback from '../../hooks/useLastCallback';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  from: string;
  to: string;
  isDisabled?: boolean;
  // Only what has changed: the rest may have changed since this component was drawn
  onChange: (patch: Partial<TimeRangeFields>) => void;
};

type TimeProps = {
  label: string;
  value: string;
  isDisabled?: boolean;
  onChange: (value: string) => void;
};

const HOURS_LABEL = 'часы';
const MINUTES_LABEL = 'минуты';
// What a list shows for a time that is not there yet
const NO_TIME_LABEL = '--';

// The renderer of the app gives a list its value before the list has its options, and a list takes no
// value it has no option for: it would open on its first line. So every option says itself whether it
// is the chosen one, the way the lists of the app do.
function renderOptions(values: string[], current: string) {
  return (
    <>
      {!current && <option value="" selected>{NO_TIME_LABEL}</option>}
      {values.map((value) => <option key={value} value={value} selected={value === current}>{value}</option>)}
    </>
  );
}

// The time input of a browser shows the hours the way the device is set up, in many of them as twelve
// hours with AM and PM. The server keeps 24 hours and so does the seller's schedule, so the time is
// picked from two lists that look the same everywhere.
const TimeInput = memo(({
  label, value, isDisabled, onChange,
}: TimeProps) => {
  const { hours, minutes } = splitTime(value);

  const handleHoursChange = useLastCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    onChange(joinTime(e.currentTarget.value, minutes));
  });

  const handleMinutesChange = useLastCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    onChange(joinTime(hours, e.currentTarget.value));
  });

  return (
    <span className={styles.timeLabel}>
      {label}
      <span className={styles.timeParts}>
        <select
          className={styles.time}
          aria-label={`${label}, ${HOURS_LABEL}`}
          value={hours}
          disabled={isDisabled}
          onChange={handleHoursChange}
        >
          {renderOptions(TIME_PART_OPTIONS.hours, hours)}
        </select>
        :
        <select
          className={styles.time}
          aria-label={`${label}, ${MINUTES_LABEL}`}
          value={minutes}
          disabled={isDisabled}
          onChange={handleMinutesChange}
        >
          {renderOptions(TIME_PART_OPTIONS.minutes, minutes)}
        </select>
      </span>
    </span>
  );
});

const TimeRangeInputs = ({
  from, to, isDisabled, onChange,
}: OwnProps) => {
  const handleFromChange = useLastCallback((value: string) => {
    onChange({ from: value });
  });

  const handleToChange = useLastCallback((value: string) => {
    onChange({ to: value });
  });

  const description = describeTimeRange({ from, to });

  // Both parts are cells of the row they are put into: the note takes a line of its own under the hours
  return (
    <>
      <span className={styles.timeRange}>
        <TimeInput label="с" value={from} isDisabled={isDisabled} onChange={handleFromChange} />
        <TimeInput label="по" value={to} isDisabled={isDisabled} onChange={handleToChange} />
      </span>
      {Boolean(description) && <span className={styles.rangeNote}>{description}</span>}
    </>
  );
};

export default memo(TimeRangeInputs);
