import { memo } from '../../lib/teact/teact';

import { IS_GB_CONFIGURED } from '../config';
import { BINDING_ERROR_LABELS, NO_SETTINGS_HINT, SCHEDULE_NOT_BOUND_HINT } from './labels';
import useServerSettings from './useServerSettings';

import ScheduleSection from './ScheduleSection';

import styles from './GorbushkinModal.module.scss';

// The hours of the answers, in a window of their own
const SchedulePanel = () => {
  const {
    settings, isBound, isSaving, save,
  } = useServerSettings();

  if (!IS_GB_CONFIGURED) return <p className={styles.hint}>{BINDING_ERROR_LABELS.notConfigured}</p>;
  if (!isBound) return <p className={styles.hint}>{SCHEDULE_NOT_BOUND_HINT}</p>;
  if (!settings) return <p className={styles.hint}>{NO_SETTINGS_HINT}</p>;

  return <ScheduleSection settings={settings} isSaving={isSaving} onSave={save} />;
};

export default memo(SchedulePanel);
