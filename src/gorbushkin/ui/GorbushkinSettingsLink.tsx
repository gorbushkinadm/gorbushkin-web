import { memo } from '../../lib/teact/teact';

import useFlag from '../../hooks/useFlag';

import GorbushkinModal from './GorbushkinModal';

type OwnProps = {
  className?: string;
};

export const SETTINGS_LABEL = 'Настройки автоответов';

// The way into the window of the module. It reads as a link and is a button: it opens a window over the page
// and leads nowhere.
const GorbushkinSettingsLink = ({ className }: OwnProps) => {
  const [isModalOpen, openModal, closeModal] = useFlag();

  return (
    <>
      <button type="button" className={className} onClick={openModal}>
        {SETTINGS_LABEL}
      </button>
      <GorbushkinModal isOpen={isModalOpen} onClose={closeModal} />
    </>
  );
};

export default memo(GorbushkinSettingsLink);
