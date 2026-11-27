import { memo } from '../../lib/teact/teact';

import useFlag from '../../hooks/useFlag';

import MenuItem from '../../components/ui/MenuItem';
import GorbushkinModal from './GorbushkinModal';

const MENU_ITEM_TITLE = 'Горбушкин';

const GorbushkinMenuItem = () => {
  const [isModalOpen, openModal, closeModal] = useFlag();

  return (
    <>
      <MenuItem icon="bots" onClick={openModal}>
        {MENU_ITEM_TITLE}
      </MenuItem>
      <GorbushkinModal isOpen={isModalOpen} onClose={closeModal} />
    </>
  );
};

export default memo(GorbushkinMenuItem);
