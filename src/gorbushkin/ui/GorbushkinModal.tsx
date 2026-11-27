import { memo, useEffect, useState } from '../../lib/teact/teact';

import type { GlobalState } from '../../global/types';

import { GB_BOT_USERNAMES, IS_GB_CONFIGURED } from '../config';
import { checkBackend } from '../backend';
import { type BindingError, type BindingResult, bindToBot } from '../binding';
import { addServiceListener, getIsServiceActive } from '../lifecycle';
import { getJwt } from '../storage';

import useSelector from '../../hooks/data/useSelector';
import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../../components/ui/Button';
import Modal from '../../components/ui/Modal';
import GorbushkinNotice from './GorbushkinNotice';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  isOpen: boolean;
  onClose: NoneToVoidFunction;
};

const MODAL_TITLE = 'Горбушкин';
const BINDING_ERROR_TEXTS: Record<BindingError, string> = {
  notConfigured: 'Клиент собран без адреса сервера или имени бота.',
  notReady: 'Клиент ещё подключается к Telegram или работает в другой вкладке.',
  botNotFound: 'Бот не найден в Telegram.',
  sendFailed: 'Не удалось отправить боту команду /login.',
  noLink: 'Бот не прислал ссылку для входа.',
  linkExpired: 'Ссылка для входа истекла или уже использована. Попробуйте ещё раз.',
  serverUnavailable: 'Сервер не ответил. Попробуйте позже.',
  accountMismatch: 'Бот выдал ссылку для другого аккаунта.',
  unexpected: 'Не удалось подключиться.',
};

function selectCurrentUserId(global: GlobalState) {
  return global.currentUserId;
}

const GorbushkinModal = ({ isOpen, onClose }: OwnProps) => {
  const currentUserId = useSelector(selectCurrentUserId);

  const [isBound, setIsBound] = useState(false);
  const [isServerAvailable, setIsServerAvailable] = useState<boolean | undefined>();
  const [isServiceActive, setIsServiceActive] = useState(getIsServiceActive);
  const [isBinding, markBinding, unmarkBinding] = useFlag();
  const [bindingResult, setBindingResult] = useState<BindingResult | undefined>();

  const refreshIsBound = useLastCallback(() => {
    setIsBound(Boolean(currentUserId && getJwt(currentUserId)));
  });

  useEffect(() => {
    if (!isOpen) return undefined;

    setIsServiceActive(getIsServiceActive());
    return addServiceListener(() => setIsServiceActive(getIsServiceActive()));
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;

    let isOutdated = false;
    refreshIsBound();
    setIsServerAvailable(undefined);
    void checkBackend().then((isAvailable) => {
      if (isOutdated) return;

      setIsServerAvailable(isAvailable);
      // The check goes with the stored token, which the server may have rejected or replaced
      refreshIsBound();
    });

    return () => {
      isOutdated = true;
    };
  }, [isOpen, currentUserId]);

  const handleBind = useLastCallback(async () => {
    markBinding();
    setBindingResult(undefined);

    const result = await bindToBot();

    unmarkBinding();
    setBindingResult(result);
    refreshIsBound();
  });

  const bindingError = bindingResult && !bindingResult.isBound ? bindingResult : undefined;
  const botUsername = GB_BOT_USERNAMES[0];

  return (
    <Modal
      isOpen={isOpen}
      title={MODAL_TITLE}
      isSlim
      hasCloseButton
      onClose={onClose}
    >
      <div className={styles.row}>
        <span className={styles.label}>Сервер</span>
        <span>{renderServerStatus(isServerAvailable)}</span>
      </div>
      <div className={styles.row}>
        <span className={styles.label}>Бот</span>
        <span>{isBound ? 'подключён' : 'не подключён'}</span>
      </div>
      {IS_GB_CONFIGURED ? (
        <>
          <p className={styles.hint}>
            {`Клиент отправит боту @${botUsername} команду /login и сам использует ссылку из ответа.`}
          </p>
          {!isServiceActive && (
            <p className={styles.hint}>{BINDING_ERROR_TEXTS.notReady}</p>
          )}
          <Button
            className={styles.button}
            isLoading={isBinding}
            disabled={!isServiceActive || isBinding}
            onClick={handleBind}
          >
            {isBound ? 'Подключить заново' : 'Подключить к боту'}
          </Button>
        </>
      ) : (
        <p className={styles.hint}>{BINDING_ERROR_TEXTS.notConfigured}</p>
      )}
      {bindingError && (
        <p className={styles.error}>
          {BINDING_ERROR_TEXTS[bindingError.error]}
          {Boolean(bindingError.detail) && ` (${bindingError.detail})`}
        </p>
      )}
      <div className={styles.notice}>
        <GorbushkinNotice />
      </div>
    </Modal>
  );
};

function renderServerStatus(isAvailable?: boolean) {
  if (!IS_GB_CONFIGURED) return 'не настроен';
  if (isAvailable === undefined) return 'проверяем…';

  return isAvailable ? 'доступен' : 'недоступен';
}

export default memo(GorbushkinModal);
