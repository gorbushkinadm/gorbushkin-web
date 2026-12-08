import { memo, useState } from '../../lib/teact/teact';

import type { GbClientConfig, GbClientSettings } from '../types';

import { addAutoReplyListener, checkNow, getAutoReplyState } from '../autoReply';
import { getAutoReplyStatusLabel, getCheckResultLabel, type ServiceStatus } from './labels';
import useAutoReplySwitch from './useAutoReplySwitch';
import useModuleValue from './useModuleValue';
import useRefreshAt from './useRefreshAt';

import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';
import AutoReplyConsent from './AutoReplyConsent';
import SwitchRow from './SwitchRow';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  settings: GbClientSettings;
  config?: GbClientConfig;
  serviceStatus: ServiceStatus;
  isSaving: boolean;
  onSave: (settings: GbClientSettings) => Promise<string | undefined>;
};

const AutoReplySection = ({
  settings, config, serviceStatus, isSaving, onSave,
}: OwnProps) => {
  const [state, refreshState] = useModuleValue(addAutoReplyListener, getAutoReplyState);
  const [isChecking, markChecking, unmarkChecking] = useFlag();
  const [checkLabel, setCheckLabel] = useState<string | undefined>();
  const {
    error, switchAutoReply, isConsentOpen, folderOption, handleConsent, closeConsent,
  } = useAutoReplySwitch(settings, onSave);

  useRefreshAt(state.pausedUntil, refreshState);

  const handleSwitch = useLastCallback(() => {
    switchAutoReply(!settings.autoreply_enabled);
  });

  const handleCheck = useLastCallback(async () => {
    markChecking();
    setCheckLabel(undefined);

    const result = await checkNow();

    unmarkChecking();
    setCheckLabel(getCheckResultLabel(result));
  });

  return (
    <div className={styles.section}>
      <h4 className={styles.title}>Автоответ</h4>
      <SwitchRow
        label="Отвечать на заявки с моими ценами"
        isChecked={settings.autoreply_enabled}
        isDisabled={isSaving}
        onClick={handleSwitch}
      />
      {Boolean(error) && <p className={styles.error}>{error}</p>}
      <p className={styles.status}>
        {getAutoReplyStatusLabel({
          state, config, settings, serviceStatus,
        })}
      </p>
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
      <AutoReplyConsent
        isOpen={isConsentOpen}
        option={folderOption}
        onConfirm={handleConsent}
        onClose={closeConsent}
      />
    </div>
  );
};

export default memo(AutoReplySection);
