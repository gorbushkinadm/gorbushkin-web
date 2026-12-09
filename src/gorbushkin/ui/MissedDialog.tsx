import { memo } from '../../lib/teact/teact';

import type { GbMissedRequests } from '../types';

import { getMissedLabels, MISSED_DECLINE_LABEL, MISSED_TITLE } from './labels';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';

import Button from '../../components/ui/Button';
import Modal from '../../components/ui/Modal';

type OwnProps = {
  // What the seller is asked about, while they have not answered
  missed?: GbMissedRequests;
  onAnswer: NoneToVoidFunction;
  onDecline: NoneToVoidFunction;
};

// The requests that came while nobody was answering are minutes old: the client was closed, the browser
// had put the tab to sleep, the phone was in the pocket. They are answered only when the seller says so
// here. A window closed any other way is a "no": nothing goes out that the seller has not agreed to.
const MissedDialog = ({ missed, onAnswer, onDecline }: OwnProps) => {
  // The window keeps its words while it closes
  const shown = useCurrentOrPrev(missed, true);
  const labels = shown && getMissedLabels(shown);

  return (
    <Modal
      className="confirm"
      title={MISSED_TITLE}
      isOpen={Boolean(missed)}
      isNativeDialog
      noTitleAutoFocus
      onClose={onDecline}
    >
      <p>{labels?.text}</p>
      <div className="dialog-buttons-column mt-2">
        <Button className="confirm-dialog-button" isText onClick={onAnswer}>
          {labels?.button}
        </Button>
        <Button className="confirm-dialog-button" isText onClick={onDecline}>
          {MISSED_DECLINE_LABEL}
        </Button>
      </div>
    </Modal>
  );
};

export default memo(MissedDialog);
