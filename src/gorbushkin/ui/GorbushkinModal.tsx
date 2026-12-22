import { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';
import { MODULE_VIEW_TITLES, type ModuleView } from './labels';

import Modal from '../../components/ui/Modal';
import GorbushkinPanel from './GorbushkinPanel';
import JournalPanel from './JournalPanel';
import SchedulePanel from './SchedulePanel';

import styles from './GorbushkinModal.module.scss';

type OwnProps = {
  isOpen: boolean;
  // Which window of the module this is. It is kept while the window closes, so that the window does not
  // change what it shows on its way out.
  view: ModuleView;
  onClose: NoneToVoidFunction;
};

// One window for each link of the bar: the hours of the answers, the journal, the settings. The bar
// stays over it, and a link of the bar changes `view` while the window is open.
const GorbushkinModal = ({ isOpen, view, onClose }: OwnProps) => {
  return (
    <Modal
      className={buildClassName(styles.window, view === 'journal' && styles.wide)}
      isOpen={isOpen}
      title={MODULE_VIEW_TITLES[view]}
      hasCloseButton
      onClose={onClose}
    >
      {view === 'schedule' && <SchedulePanel />}
      {view === 'journal' && <JournalPanel />}
      {view === 'settings' && <GorbushkinPanel />}
    </Modal>
  );
};

export default memo(GorbushkinModal);
