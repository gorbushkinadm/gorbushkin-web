import { memo, useState } from '../../lib/teact/teact';

import { GB_BOT_USERNAMES, IS_GB_CONFIGURED } from '../config';
import { type BindingResult, bindToBot } from '../binding';
import {
  BINDING_ERROR_LABELS, getServerStatusLabel, SERVICE_STATUS_LABELS, type ServiceStatus,
} from './labels';

import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  serviceStatus: ServiceStatus;
  isServerAvailable?: boolean;
  isBound: boolean;
  onBindingEnd: NoneToVoidFunction;
};

const StatusSection = ({
  serviceStatus, isServerAvailable, isBound, onBindingEnd,
}: OwnProps) => {
  const [isBinding, markBinding, unmarkBinding] = useFlag();
  const [bindingResult, setBindingResult] = useState<BindingResult | undefined>();

  const handleBind = useLastCallback(async () => {
    markBinding();
    setBindingResult(undefined);

    const result = await bindToBot();

    unmarkBinding();
    setBindingResult(result);
    onBindingEnd();
  });

  const bindingError = bindingResult && !bindingResult.isBound ? bindingResult : undefined;
  // The bot answers with an update, and updates reach the tab of the service while it is connected
  const canBind = serviceStatus === 'active';

  return (
    <div className={styles.section}>
      <div className={styles.row}>
        <span className={styles.label}>Служба</span>
        <span>{SERVICE_STATUS_LABELS[serviceStatus]}</span>
      </div>
      <div className={styles.row}>
        <span className={styles.label}>Сервер</span>
        <span>{getServerStatusLabel(IS_GB_CONFIGURED, isServerAvailable)}</span>
      </div>
      <div className={styles.row}>
        <span className={styles.label}>Бот</span>
        <span>{isBound ? 'подключён' : 'не подключён'}</span>
      </div>
      {!isBound && (
        <p className={styles.hint}>
          {`Клиент отправит боту @${GB_BOT_USERNAMES[0]} команду /login и сам использует ссылку из ответа.`}
        </p>
      )}
      {!canBind && (
        <p className={styles.hint}>{BINDING_ERROR_LABELS.notReady}</p>
      )}
      <Button
        className={styles.button}
        color={isBound ? 'translucent-primary' : 'primary'}
        isLoading={isBinding}
        disabled={!canBind || isBinding}
        onClick={handleBind}
      >
        {isBound ? 'Подключить заново' : 'Подключить к боту'}
      </Button>
      {bindingError && (
        <p className={styles.error}>
          {BINDING_ERROR_LABELS[bindingError.error]}
          {Boolean(bindingError.detail) && ` (${bindingError.detail})`}
        </p>
      )}
    </div>
  );
};

export default memo(StatusSection);
