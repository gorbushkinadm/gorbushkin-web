import { memo } from '../../lib/teact/teact';

import Modal from '../../components/ui/Modal';
import GorbushkinPanel from './GorbushkinPanel';

type OwnProps = {
  isOpen: boolean;
  onClose: NoneToVoidFunction;
};

// The link that opens it says "Настройки" in a bar that is all about the answers; a window says of what
const MODAL_TITLE = 'Настройки автоответов';

const GorbushkinModal = ({ isOpen, onClose }: OwnProps) => {
  return (
    <Modal
      isOpen={isOpen}
      title={MODAL_TITLE}
      hasCloseButton
      onClose={onClose}
    >
      <GorbushkinPanel />
    </Modal>
  );
};

export default memo(GorbushkinModal);
