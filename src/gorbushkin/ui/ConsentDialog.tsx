import { memo } from '../../lib/teact/teact';

import Button from '../../components/ui/Button';
import Checkbox from '../../components/ui/Checkbox';
import Modal from '../../components/ui/Modal';

import styles from './GorbushkinModal.module.scss';

// One more thing the seller may agree to in the same window
export type ConsentOption = {
  label: string;
  hint: string;
  isChecked: boolean;
  onCheck: (isChecked: boolean) => void;
};

type OwnProps = {
  isOpen: boolean;
  title: string;
  text: string;
  option?: ConsentOption;
  // What the button that agrees says. Most of what is asked here turns something on.
  confirmLabel?: string;
  // The button takes something away that cannot be put back
  isDestructive?: boolean;
  onConfirm: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
};

// The regular confirm dialog takes the caption of its second button from the language pack of Telegram.
// What the seller agrees to is written in Russian, and so are both buttons.
const ConsentDialog = ({
  isOpen, title, text, option, confirmLabel = 'Включить', isDestructive, onConfirm, onClose,
}: OwnProps) => {
  return (
    <Modal
      className="confirm"
      title={title}
      isOpen={isOpen}
      isNativeDialog
      noTitleAutoFocus
      onClose={onClose}
    >
      <p>{text}</p>
      {option && (
        <Checkbox
          className={styles.consentOption}
          label={option.label}
          subLabel={option.hint}
          checked={option.isChecked}
          onCheck={option.onCheck}
        />
      )}
      <div className="dialog-buttons mt-2">
        <Button
          className="confirm-dialog-button"
          color={isDestructive ? 'danger' : undefined}
          isText
          inline
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
        <Button className="confirm-dialog-button" isText onClick={onClose}>
          Отмена
        </Button>
      </div>
    </Modal>
  );
};

export default memo(ConsentDialog);
