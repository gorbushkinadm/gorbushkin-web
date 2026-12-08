import { memo, useEffect, useMemo, useState } from '../../lib/teact/teact';

import type { GbClientConfig, GbClientSettings } from '../types';

import { getServerTime } from '../../util/serverTime';
import { addAutoReplyListener, checkNow, getAutoReplyState } from '../autoReply';
import {
  FOLDER_CONSENT_HINT, FOLDER_CONSENT_LABEL, getAutoReplyStatusLabel, getCheckResultLabel, type ServiceStatus,
} from './labels';
import useModuleValue from './useModuleValue';

import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';
import ConsentDialog from './ConsentDialog';
import SwitchRow from './SwitchRow';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  settings: GbClientSettings;
  config?: GbClientConfig;
  serviceStatus: ServiceStatus;
  isSaving: boolean;
  onSave: (settings: GbClientSettings) => Promise<string | undefined>;
};

const SECOND_MS = 1000;
const CONSENT_TITLE = 'Включить автоответ?';
const CONSENT_TEXT = 'Клиент будет сам отправлять сообщения от вашего имени. Когда бот пришлёт уведомление '
  + 'о заявке, на которую у вас есть цены, клиент напишет её автору в личные сообщения текст с вашими ценами. '
  + 'Сообщения уходят с вашего аккаунта: если получатели пожалуются на спам, Telegram может ограничить аккаунт. '
  + 'Выключить автоответ можно здесь в любой момент, все отправки видны в журнале.';

const AutoReplySection = ({
  settings, config, serviceStatus, isSaving, onSave,
}: OwnProps) => {
  const [state, refreshState] = useModuleValue(addAutoReplyListener, getAutoReplyState);
  const [isConsentOpen, openConsent, closeConsent] = useFlag();
  const [isChecking, markChecking, unmarkChecking] = useFlag();
  const [checkLabel, setCheckLabel] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [isFolderWanted, setIsFolderWanted] = useState(true);

  const { pausedUntil } = state;
  // The folder is offered with the consent until the seller has said yes or no to it once. After that the
  // switch of the folder is the only place to change the answer, and this window does not touch it.
  const shouldAskAboutFolder = settings.folder_enabled === 'unasked';

  const folderOption = useMemo(() => (shouldAskAboutFolder ? {
    label: FOLDER_CONSENT_LABEL,
    hint: FOLDER_CONSENT_HINT,
    isChecked: isFolderWanted,
    onCheck: setIsFolderWanted,
  } : undefined), [shouldAskAboutFolder, isFolderWanted]);

  // The module tells nobody when a pause runs out, so the window looks again at that very moment
  useEffect(() => {
    if (!pausedUntil) return undefined;

    const delay = Math.max(pausedUntil - getServerTime() * SECOND_MS, 0) + SECOND_MS;
    const timeout = window.setTimeout(refreshState, delay);

    return () => {
      clearTimeout(timeout);
    };
  }, [pausedUntil, refreshState]);

  const save = useLastCallback(async (isEnabled: boolean) => {
    setError(undefined);
    setError(await onSave({
      ...settings,
      autoreply_enabled: isEnabled,
      // Declined here, the folder is not offered again: a "no" is kept as well as a "yes"
      folder_enabled: isEnabled && shouldAskAboutFolder ? isFolderWanted : settings.folder_enabled,
    }));
  });

  const handleSwitch = useLastCallback(() => {
    if (settings.autoreply_enabled) {
      void save(false);
    } else {
      // Asked every time: the seller lets the client write on their behalf
      openConsent();
    }
  });

  const handleConsent = useLastCallback(() => {
    closeConsent();
    void save(true);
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
      <ConsentDialog
        isOpen={isConsentOpen}
        title={CONSENT_TITLE}
        text={CONSENT_TEXT}
        option={folderOption}
        onConfirm={handleConsent}
        onClose={closeConsent}
      />
    </div>
  );
};

export default memo(AutoReplySection);
