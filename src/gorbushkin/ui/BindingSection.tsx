import {
  memo, useEffect, useRef, useState,
} from '../../lib/teact/teact';

import { GB_BOT_USERNAMES } from '../config';
import { type BindingResult, bindToBot, CAN_BIND_SILENTLY } from '../binding';
import { BINDING_ERROR_LABELS, type ServiceStatus } from './labels';

import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  serviceStatus: ServiceStatus;
  onBindingEnd: NoneToVoidFunction;
};

const TITLE = 'Подключение к боту';
const BIND_HINT = 'Подключите бота, чтобы настроить автоответ.';
const QUIET_LABEL = 'Бот подключается…';

// `quiet` is the attempt the window makes by itself: it writes nothing to the bot and shows no button meanwhile
type BindingMode = 'quiet' | 'asked';

// How an account that is not bound to the bot gets bound. The settings show this only for such an account:
// the client binds it by itself where it can, so most sellers never see it.
const BindingSection = ({ serviceStatus, onBindingEnd }: OwnProps) => {
  const [bindingMode, setBindingMode] = useState<BindingMode | undefined>();
  const [bindingResult, setBindingResult] = useState<BindingResult | undefined>();
  const hasTriedQuietlyRef = useRef(false);

  const bind = useLastCallback(async (mode: BindingMode) => {
    setBindingMode(mode);
    setBindingResult(undefined);

    const result = await bindToBot({ canSendLogin: mode === 'asked' });

    setBindingMode(undefined);
    // What a quiet attempt ran into is not the seller's to read: the button stands there for that case.
    // But for an account that was deleted on the site: the seller is told why the bot is not connected
    // any more, and that the button brings the account back.
    const isDeleted = !result.isBound && result.error === 'accountDeleted';
    if (mode === 'asked' || result.isBound || isDeleted) setBindingResult(result);
    onBindingEnd();
  });

  const handleBind = useLastCallback(() => {
    void bind('asked');
  });

  // The bot answers with an update, and updates reach the tab of the service while it is connected
  const canBind = serviceStatus === 'active';

  // The account is bound as soon as the window opens, when that takes no message to the bot. The service
  // has tried the same at its start, and the window gives it one more try. Once per window: a server that
  // refuses must not be asked on every redraw.
  useEffect(() => {
    if (!CAN_BIND_SILENTLY || !canBind || hasTriedQuietlyRef.current) return;

    hasTriedQuietlyRef.current = true;
    void bind('quiet');
  }, [canBind, bind]);

  const bindingError = bindingResult && !bindingResult.isBound ? bindingResult : undefined;
  // The quiet attempt is running or still ahead, waiting for the service. Until it has had its try the
  // window does not offer `/login`: most sellers never need it.
  const isQuietPhase = bindingMode === 'quiet' || (CAN_BIND_SILENTLY && !hasTriedQuietlyRef.current);

  return (
    <div className={styles.section}>
      <h4 className={styles.title}>{TITLE}</h4>
      {!canBind && (
        <p className={styles.hint}>{BINDING_ERROR_LABELS.notReady}</p>
      )}
      {isQuietPhase && canBind && (
        <p className={styles.status}>{QUIET_LABEL}</p>
      )}
      {!isQuietPhase && (
        <>
          <p className={styles.hint}>
            {`${BIND_HINT} Клиент отправит боту @${GB_BOT_USERNAMES[0]} команду /login `
              + 'и сам использует ссылку из ответа.'}
          </p>
          <Button
            className={styles.button}
            isLoading={bindingMode === 'asked'}
            disabled={!canBind || bindingMode !== undefined}
            onClick={handleBind}
          >
            Подключить к боту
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

export default memo(BindingSection);
