import {
  memo, useEffect, useRef, useState,
} from '../../lib/teact/teact';

import { GB_BOT_USERNAMES, IS_GB_CONFIGURED } from '../config';
import { type BindingResult, bindToBot, CAN_BIND_SILENTLY } from '../binding';
import {
  BINDING_ERROR_LABELS, getServerStatusLabel, SERVICE_STATUS_LABELS, type ServiceStatus,
} from './labels';

import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  serviceStatus: ServiceStatus;
  isServerAvailable?: boolean;
  isBound: boolean;
  onBindingEnd: NoneToVoidFunction;
};

const BIND_HINT = 'Подключите бота, чтобы настроить автоответ.';

// `quiet` is the attempt the window makes by itself: it writes nothing to the bot and shows no button meanwhile
type BindingMode = 'quiet' | 'asked';

const StatusSection = ({
  serviceStatus, isServerAvailable, isBound, onBindingEnd,
}: OwnProps) => {
  const [bindingMode, setBindingMode] = useState<BindingMode | undefined>();
  const [bindingResult, setBindingResult] = useState<BindingResult | undefined>();
  const hasTriedQuietlyRef = useRef(false);

  const bind = useLastCallback(async (mode: BindingMode) => {
    setBindingMode(mode);
    setBindingResult(undefined);

    const result = await bindToBot({ canSendLogin: mode === 'asked' });

    setBindingMode(undefined);
    // What a quiet attempt ran into is not the seller's to read: the button stands there for that case
    if (mode === 'asked' || result.isBound) setBindingResult(result);
    onBindingEnd();
  });

  const handleBind = useLastCallback(() => {
    void bind('asked');
  });

  // The bot answers with an update, and updates reach the tab of the service while it is connected
  const canBind = serviceStatus === 'active';

  // An account that is not bound yet is bound as soon as the window opens, when that takes no message to the
  // bot. Once per window: a server that refuses must not be asked on every redraw.
  useEffect(() => {
    if (!CAN_BIND_SILENTLY || isBound || !canBind || hasTriedQuietlyRef.current) return;

    hasTriedQuietlyRef.current = true;
    void bind('quiet');
  }, [isBound, canBind, bind]);

  const bindingError = bindingResult && !bindingResult.isBound ? bindingResult : undefined;
  // The quiet attempt is running or still ahead, waiting for the service. Until it has had its try the
  // window does not offer `/login`: most sellers never need it.
  const isQuietPhase = bindingMode === 'quiet' || (CAN_BIND_SILENTLY && !isBound && !hasTriedQuietlyRef.current);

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
        <span>{getBotStatusLabel(isBound, isQuietPhase && canBind)}</span>
      </div>
      {!canBind && (
        <p className={styles.hint}>{BINDING_ERROR_LABELS.notReady}</p>
      )}
      {!isQuietPhase && (
        <>
          {!isBound && (
            <p className={styles.hint}>
              {`${BIND_HINT} Клиент отправит боту @${GB_BOT_USERNAMES[0]} команду /login `
                + 'и сам использует ссылку из ответа.'}
            </p>
          )}
          <Button
            className={styles.button}
            color={isBound ? 'translucent-primary' : 'primary'}
            isLoading={bindingMode === 'asked'}
            disabled={!canBind || bindingMode !== undefined}
            onClick={handleBind}
          >
            {isBound ? 'Подключить заново' : 'Подключить к боту'}
          </Button>
        </>
      )}
      {bindingError && (
        <p className={styles.error}>
          {BINDING_ERROR_LABELS[bindingError.error]}
          {Boolean(bindingError.detail) && ` (${bindingError.detail})`}
        </p>
      )}
    </div>
  );
};

function getBotStatusLabel(isBound: boolean, isBindingQuietly: boolean) {
  if (isBound) return 'подключён';

  return isBindingQuietly ? 'подключается…' : 'не подключён';
}

export default memo(StatusSection);
