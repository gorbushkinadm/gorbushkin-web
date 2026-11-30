import { memo } from '../../lib/teact/teact';

import Modal from '../../components/ui/Modal';
import GorbushkinPanel from './GorbushkinPanel';

type OwnProps = {
  isOpen: boolean;
  onClose: NoneToVoidFunction;
};

const MODAL_TITLE = 'Горбушкин';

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
