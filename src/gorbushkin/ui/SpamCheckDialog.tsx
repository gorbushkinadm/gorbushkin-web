import { memo } from '../../lib/teact/teact';

import { SPAM_CHECK_CLOSE_LABEL, SPAM_CHECK_TITLE } from './labels';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';

import Button from '../../components/ui/Button';
import Modal from '../../components/ui/Modal';

type OwnProps = {
  // What "Check" of the bar came to, while the seller has not read it
  text?: string;
  onClose: NoneToVoidFunction;
};

// The seller had @SpamBot asked whether the limit of Telegram still holds. A limit that is gone shows
// in the bar, whose line changes. One that holds, or a bot that could not be asked, changes nothing
// the seller would notice, so it is said here.
const SpamCheckDialog = ({ text, onClose }: OwnProps) => {
  // The window keeps its words while it closes
  const shown = useCurrentOrPrev(text, true);

  return (
    <Modal
      className="confirm"
      title={SPAM_CHECK_TITLE}
      isOpen={Boolean(text)}
      isNativeDialog
      noTitleAutoFocus
      onClose={onClose}
    >
      <p>{shown}</p>
      <div className="dialog-buttons mt-2">
        <Button className="confirm-dialog-button" isText onClick={onClose}>
          {SPAM_CHECK_CLOSE_LABEL}
        </Button>
      </div>
    </Modal>
  );
};

export default memo(SpamCheckDialog);
