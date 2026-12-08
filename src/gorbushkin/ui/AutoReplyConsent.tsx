import { memo } from '../../lib/teact/teact';

import { ANSWER_MARK_SIGN } from './labels';

import ConsentDialog, { type ConsentOption } from './ConsentDialog';

type OwnProps = {
  isOpen: boolean;
  // The folder of the answers, while the seller has not been asked about it
  option?: ConsentOption;
  onConfirm: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
};

const CONSENT_TITLE = 'Включить автоответ?';
const CONSENT_TEXT = 'Клиент будет сам отправлять сообщения от вашего имени. Когда бот пришлёт уведомление '
  + 'о заявке, на которую у вас есть цены, клиент напишет её автору в личные сообщения текст с вашими ценами. '
  + `На уведомление бота, по которому ушёл ответ, клиент поставит от вашего имени реакцию ${ANSWER_MARK_SIGN}: `
  + 'так во всех ваших приложениях Telegram видно, на какие заявки уже отвечено. '
  + 'Сообщения уходят с вашего аккаунта: если получатели пожалуются на спам, Telegram может ограничить аккаунт. '
  + 'Выключить автоответ можно здесь в любой момент, все отправки видны в журнале.';

// What the seller agrees to when the answers are turned on, the same wherever the switch is
const AutoReplyConsent = ({
  isOpen, option, onConfirm, onClose,
}: OwnProps) => {
  return (
    <ConsentDialog
      isOpen={isOpen}
      title={CONSENT_TITLE}
      text={CONSENT_TEXT}
      option={option}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
};

export default memo(AutoReplyConsent);
