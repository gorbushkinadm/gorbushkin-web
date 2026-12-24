import { memo, useState } from '../../lib/teact/teact';

import type { GbClientSettings, GbSettingsField } from '../types';

import buildClassName from '../../util/buildClassName';
import { addFolderListener, getFolderState } from '../folder';
import {
  FOLDER_HINT, FOLDER_SWITCH_LABEL, getFolderStatusLabel, getIsFolderFailure, type ServiceStatus,
} from './labels';
import useModuleValue from './useModuleValue';

import useLastCallback from '../../hooks/useLastCallback';

import SwitchRow from './SwitchRow';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  settings: GbClientSettings;
  serviceStatus: ServiceStatus;
  isSaving: boolean;
  onSave: (settings: GbClientSettings, fields: GbSettingsField[]) => Promise<string | undefined>;
};

// The seller's switch of the folder of the answers. Turned off, it stops new dialogs from being added and
// leaves the folder where it is: the seller removes it in Telegram like any other folder of theirs.
const FolderSection = ({
  settings, serviceStatus, isSaving, onSave,
}: OwnProps) => {
  const [state] = useModuleValue(addFolderListener, getFolderState);
  const [error, setError] = useState<string | undefined>();

  const isEnabled = settings.folder_enabled === true;

  const handleSwitch = useLastCallback(async () => {
    setError(undefined);
    setError(await onSave({ ...settings, folder_enabled: !isEnabled }, ['folder_enabled']));
  });

  return (
    <div className={styles.section}>
      <h4 className={styles.title}>Папка с диалогами</h4>
      <SwitchRow
        label={FOLDER_SWITCH_LABEL}
        isChecked={isEnabled}
        isDisabled={isSaving}
        onClick={handleSwitch}
      />
      {Boolean(error) && <p className={styles.error}>{error}</p>}
      {isEnabled && (
        <p className={buildClassName(styles.status, getIsFolderFailure(state, serviceStatus) && styles.failure)}>
          {getFolderStatusLabel(state, serviceStatus)}
        </p>
      )}
      <p className={styles.hint}>{FOLDER_HINT}</p>
    </div>
  );
};

export default memo(FolderSection);
