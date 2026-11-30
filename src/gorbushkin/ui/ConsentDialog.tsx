import { memo } from '../../lib/teact/teact';

import Button from '../../components/ui/Button';
import Modal from '../../components/ui/Modal';

type OwnProps = {
  isOpen: boolean;
  title: string;
  text: string;
  onConfirm: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
};

// The regular confirm dialog takes the caption of its second button from the language pack of Telegram.
// What the seller agrees to is written in Russian, and so are both buttons.
const ConsentDialog = ({
  isOpen, title, text, onConfirm, onClose,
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
      <div className="dialog-buttons mt-2">
        <Button className="confirm-dialog-button" isText inline onClick={onConfirm}>
          Включить
        </Button>
        <Button className="confirm-dialog-button" isText onClick={onClose}>
          Отмена
        </Button>
      </div>
    </Modal>
  );
};

export default memo(ConsentDialog);
