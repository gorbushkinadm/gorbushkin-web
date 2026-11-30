import { memo, useMemo, useState } from '../../lib/teact/teact';
import { getGlobal } from '../../global';

import type { GbClientSettings } from '../types';

import { selectChat } from '../../global/selectors';
import { addIngestListener, getIngestState } from '../ingest';
import { formatDateTime, pluralize, type ServiceStatus } from './labels';
import useModuleValue from './useModuleValue';

import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import ConsentDialog from './ConsentDialog';
import SwitchRow from './SwitchRow';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  settings: GbClientSettings;
  serviceStatus: ServiceStatus;
  isSaving: boolean;
  onSave: (settings: GbClientSettings) => Promise<string | undefined>;
};

const CONSENT_TITLE = 'Включить пересылку чатов?';
const CONSENT_TEXT = 'Клиент будет отправлять на сервер Горбушкина новые сообщения из одобренных сервисом групп, '
  + 'в которых вы состоите: текст сообщения, его номер, а также имя, username и id автора. '
  + 'Личные диалоги и остальные чаты не отправляются. Выключить можно здесь в любой момент.';

const IngestSection = ({
  settings, serviceStatus, isSaving, onSave,
}: OwnProps) => {
  const [state] = useModuleValue(addIngestListener, getIngestState);
  const [isConsentOpen, openConsent, closeConsent] = useFlag();
  const [error, setError] = useState<string | undefined>();

  const save = useLastCallback(async (isEnabled: boolean) => {
    setError(undefined);
    setError(await onSave({ ...settings, ingest_enabled: isEnabled }));
  });

  const handleSwitch = useLastCallback(() => {
    if (settings.ingest_enabled) {
      void save(false);
    } else {
      // Asked every time: the seller lets messages of their chats leave the device
      openConsent();
    }
  });

  const handleConsent = useLastCallback(() => {
    closeConsent();
    void save(true);
  });

  const chatIdsKey = state.approvedChatIds.join();
  // The names are read when the list changes: a group renamed meanwhile is not worth following
  const chats = useMemo(() => {
    const global = getGlobal();
    const chatIds = chatIdsKey ? chatIdsKey.split(',') : [];

    return chatIds.map((id) => ({ id, title: selectChat(global, id)?.title || id }));
  }, [chatIdsKey]);

  const chatCount = chats.length;
  const groupsLabel = pluralize(chatCount, 'одобренная группа', 'одобренные группы', 'одобренных групп');
  const lastSentLabel = state.lastSentAt ? formatDateTime(state.lastSentAt, undefined, true) : undefined;

  return (
    <div className={styles.section}>
      <h4 className={styles.title}>Пересылка чатов</h4>
      <SwitchRow
        label="Отправлять сообщения одобренных групп"
        isChecked={settings.ingest_enabled}
        isDisabled={isSaving}
        onClick={handleSwitch}
      />
      {Boolean(error) && <p className={styles.error}>{error}</p>}
      {settings.ingest_enabled && serviceStatus === 'otherTab' && (
        <p className={styles.status}>Включена, пересылает вкладка, в которой работает служба</p>
      )}
      {settings.ingest_enabled && serviceStatus !== 'otherTab' && (
        <>
          <p className={styles.status}>
            {state.isEnabled ? `Работает: ${chatCount} ${groupsLabel}` : 'Включена, ждёт службу и ответ сервера'}
          </p>
          {Boolean(chatCount) && (
            <ul className={styles.chatList}>
              {chats.map(({ id, title }) => (
                <li key={id} className={styles.chatItem}>{title}</li>
              ))}
            </ul>
          )}
          <p className={styles.hint}>
            {`Принято сервером: ${state.acceptedCount} · уже были: ${state.duplicateCount}`
              + ` · отсеяно: ${state.filteredCount} · ждут отправки: ${state.bufferLength}`}
            {Boolean(lastSentLabel) && ` · последняя отправка: ${lastSentLabel}`}
          </p>
        </>
      )}
      <ConsentDialog
        isOpen={isConsentOpen}
        title={CONSENT_TITLE}
        text={CONSENT_TEXT}
        onConfirm={handleConsent}
        onClose={closeConsent}
      />
    </div>
  );
};

export default memo(IngestSection);
